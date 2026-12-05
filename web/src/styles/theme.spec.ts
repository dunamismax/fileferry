import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, WCAG_AA_LARGE, WCAG_AA_TEXT } from './contrast.ts';

const STYLES_DIR = import.meta.dirname;
const themeCss = readFileSync(resolve(STYLES_DIR, 'theme.css'), 'utf8');
const kitCss = readFileSync(resolve(STYLES_DIR, 'kit.css'), 'utf8');
const spritesCss = readFileSync(resolve(STYLES_DIR, 'sprites.css'), 'utf8');
const appCss = readFileSync(resolve(STYLES_DIR, '..', 'app.css'), 'utf8');

function parseThemeVars(css: string, selector: string): Record<string, string> {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const match = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`, 'm').exec(css);
	if (!match) throw new Error(`Missing CSS block for ${selector}`);
	const vars: Record<string, string> = {};
	for (const [, name, value] of match[1].matchAll(/(--ff-[a-z0-9-]+)\s*:\s*(#[0-9a-f]{6})\s*;/gi)) {
		vars[name] = value.toLowerCase();
	}
	return vars;
}

const dark = parseThemeVars(themeCss, ":root,\n[data-theme='dark']");
const light = parseThemeVars(themeCss, "[data-theme='light']");

const TEXT_PAIRS: readonly [string, string, number][] = [
	['--ff-ink', '--ff-bg', WCAG_AA_TEXT],
	['--ff-ink', '--ff-surface', WCAG_AA_TEXT],
	['--ff-ink', '--ff-surface-raised', WCAG_AA_TEXT],
	['--ff-ink', '--ff-well', WCAG_AA_TEXT],
	['--ff-ink-secondary', '--ff-bg', WCAG_AA_TEXT],
	['--ff-ink-secondary', '--ff-surface', WCAG_AA_TEXT],
	['--ff-ink-secondary', '--ff-surface-raised', WCAG_AA_TEXT],
	['--ff-ink-secondary', '--ff-well', WCAG_AA_TEXT],
	['--ff-ink-muted', '--ff-bg', WCAG_AA_TEXT],
	['--ff-ink-muted', '--ff-surface', WCAG_AA_TEXT],
	['--ff-ink-muted', '--ff-surface-raised', WCAG_AA_TEXT],
	['--ff-ink-muted', '--ff-well', WCAG_AA_TEXT],
	['--ff-primary-on-solid', '--ff-primary-solid', WCAG_AA_TEXT],
	['--ff-primary-on-solid', '--ff-primary-solid-hover', WCAG_AA_TEXT],
	['--ff-teal', '--ff-bg', WCAG_AA_TEXT],
	['--ff-teal', '--ff-surface', WCAG_AA_TEXT],
	['--ff-teal', '--ff-surface-raised', WCAG_AA_TEXT],
	['--ff-teal-on-solid', '--ff-teal-solid', WCAG_AA_TEXT],
	['--ff-teal-on-solid', '--ff-teal-solid-hover', WCAG_AA_TEXT],
	['--ff-teal-soft-ink', '--ff-teal-soft', WCAG_AA_TEXT],
	['--ff-amber', '--ff-surface', WCAG_AA_TEXT],
	['--ff-amber-soft-ink', '--ff-amber-soft', WCAG_AA_TEXT],
	['--ff-crimson', '--ff-surface', WCAG_AA_TEXT],
	['--ff-crimson-on-solid', '--ff-crimson-solid', WCAG_AA_TEXT],
	['--ff-crimson-on-solid', '--ff-crimson-solid-hover', WCAG_AA_TEXT],
	['--ff-crimson-soft-ink', '--ff-crimson-soft', WCAG_AA_TEXT],
	['--ff-ok', '--ff-surface', WCAG_AA_TEXT],
	['--ff-ok-soft-ink', '--ff-ok-soft', WCAG_AA_TEXT],
	['--ff-teal', '--ff-well', WCAG_AA_LARGE]
];

describe('Tactile Vault theme tokens (P0.5)', () => {
	it('redeclares Tailwind v4 responsive breakpoints explicitly after --*: initial', () => {
		const resetIdx = themeCss.indexOf('--*: initial;');
		expect(resetIdx).toBeGreaterThan(-1);
		const afterReset = themeCss.slice(resetIdx);
		expect(afterReset).toMatch(/--breakpoint-sm:\s*40rem;/);
		expect(afterReset).toMatch(/--breakpoint-md:\s*48rem;/);
		expect(afterReset).toMatch(/--breakpoint-lg:\s*64rem;/);
	});

	it('meets WCAG 2.2 AA contrast for every foreground/background pair in Dark theme', () => {
		for (const [fg, bg, minRatio] of TEXT_PAIRS) {
			expect(dark[fg], `dark missing ${fg}`).toBeDefined();
			expect(dark[bg], `dark missing ${bg}`).toBeDefined();
			const ratio = contrastRatio(dark[fg], dark[bg]);
			expect(
				ratio,
				`dark ${fg} (${dark[fg]}) on ${bg} (${dark[bg]}) = ${ratio.toFixed(2)}:1 < ${minRatio}:1`
			).toBeGreaterThanOrEqual(minRatio);
		}
	});

	it('meets WCAG 2.2 AA contrast for every foreground/background pair in Light theme', () => {
		for (const [fg, bg, minRatio] of TEXT_PAIRS) {
			expect(light[fg], `light missing ${fg}`).toBeDefined();
			expect(light[bg], `light missing ${bg}`).toBeDefined();
			const ratio = contrastRatio(light[fg], light[bg]);
			expect(
				ratio,
				`light ${fg} (${light[fg]}) on ${bg} (${light[bg]}) = ${ratio.toFixed(2)}:1 < ${minRatio}:1`
			).toBeGreaterThanOrEqual(minRatio);
		}
	});

	it('forbids infinite transform animations in all stylesheets (AGENTS.md §8)', () => {
		const combined = [themeCss, kitCss, spritesCss, appCss].join('\n');
		expect(combined).not.toMatch(/animation[^;]*infinite/i);
		expect(combined).not.toMatch(/@keyframes[\s\S]*?transform\s*:/i);
	});
});
