import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, noOverflow, test } from '../fixtures.ts';

const VISUAL_OUT = resolve(
	import.meta.dirname,
	'..',
	'..',
	process.env.VISUAL_OUT ?? 'artifacts/visual'
);

const SCENES = [
	{ name: 'home', path: '/' },
	{ name: 'style', path: '/style' }
] as const;

const VIEWPORTS = [
	{ name: 'desktop', width: 1440, height: 900 },
	{ name: 'phone', width: 375, height: 812 }
] as const;

const THEMES = ['dark', 'light'] as const;

for (const scene of SCENES) {
	for (const theme of THEMES) {
		for (const viewport of VIEWPORTS) {
			test(`capture ${scene.name} (${theme}, ${viewport.name})`, async ({
				page,
				cspViolations
			}, testInfo) => {
				await page.setViewportSize({ width: viewport.width, height: viewport.height });
				await page.addInitScript((selectedTheme) => {
					localStorage.setItem('ff-theme', selectedTheme);
				}, theme);

				const response = await page.goto(scene.path, { waitUntil: 'networkidle' });
				expect(response).not.toBeNull();
				expect(response!.status()).toBe(200);

				if (scene.path === '/style') {
					expect(response!.headers()['x-robots-tag']).toContain('noindex');
				}

				const applied = await page.evaluate(() => document.documentElement.dataset.theme);
				expect(applied).toBe(theme);

				// Finish any entrance transitions before screenshotting (AGENTS.md §9).
				await page.evaluate(async () => {
					await document.fonts?.ready;
					for (const anim of document.getAnimations()) {
						anim.finish();
					}
				});

				await noOverflow(page);

				const axe = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
					.analyze();
				expect(axe.violations).toEqual([]);
				expect(cspViolations).toEqual([]);

				const outPath = resolve(
					VISUAL_OUT,
					testInfo.project.name,
					`${scene.name}-${theme}-${viewport.name}.png`
				);
				mkdirSync(dirname(outPath), { recursive: true });
				await page.screenshot({ path: outPath, fullPage: true });
			});
		}
	}
}
