import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, noOverflow, test } from './fixtures.ts';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const THEMES = ['dark', 'light'] as const;

async function assertCleanA11y(page: Page, contextLabel: string): Promise<void> {
	await noOverflow(page);
	const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
	expect(results.violations, `WCAG 2.2 AA violations on ${contextLabel}`).toEqual([]);
}

async function applyViewportAndTheme(
	page: Page,
	isPhone: boolean,
	theme: 'dark' | 'light'
): Promise<void> {
	await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1280, height: 800 });
	await page.addInitScript((selected) => {
		localStorage.setItem('ff-theme', selected);
	}, theme);
}

test.describe('WCAG 2.2 AA accessibility across Dark & Light themes', () => {
	for (const theme of THEMES) {
		test(`static routes (/, /style, /offline, /d/missing) pass axe and zero overflow in ${theme} theme`, async ({
			page,
			cspViolations
		}, testInfo) => {
			const isPhone = testInfo.project.name.endsWith('-phone');
			await applyViewportAndTheme(page, isPhone, theme);

			for (const route of ['/', '/style', '/offline', '/d/missing-key-a11y-check']) {
				const res = await page.goto(route, { waitUntil: 'networkidle' });
				expect(res?.status(), `status for ${route}`).toBe(200);
				expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
				await assertCleanA11y(page, `${route} (${theme}, ${isPhone ? 'phone' : 'desktop'})`);
			}

			expect(cspViolations).toEqual([]);
		});

		test(`staged Cargo Bay, Share Card, and /d/[id] modals + burned state pass axe in ${theme} theme`, async ({
			page,
			cspViolations
		}, testInfo) => {
			test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');
			const isPhone = testInfo.project.name.endsWith('-phone');
			await applyViewportAndTheme(page, isPhone, theme);

			await page.goto('/', { waitUntil: 'networkidle' });

			// Stage a file and open the passphrase panel.
			await page.locator('input[aria-label="Choose files to encrypt"]').setInputFiles({
				name: 'audit-note.txt',
				mimeType: 'text/plain',
				buffer: Buffer.from('FileFerry accessibility and preview audit text.\n')
			});
			await page.getByLabel(/Require an extra passphrase/i).check();
			await page.getByLabel('Transfer passphrase').fill('harbor-lantern-compass-anchor');
			await assertCleanA11y(page, `/ staged+passphrase (${theme})`);

			// Disable passphrase and pick 3 downloads so both Preview and Decrypt & Download can run.
			await page.getByLabel(/Require an extra passphrase/i).uncheck();
			await page
				.getByRole('group', { name: 'Download limit' })
				.getByRole('button', { name: '3' })
				.click();
			await page.getByRole('button', { name: /Encrypt & Upload/i }).click();

			const shareUrlEl = page.getByTestId('completed-share-url');
			await expect(shareUrlEl).toBeVisible();
			const shareUrl = (await shareUrlEl.textContent())!.trim();

			// Open Recent Transfers drawer and check Share Card + drawer in this theme.
			await page.getByRole('button', { name: /Recent transfers/i }).click();
			await assertCleanA11y(page, `/ share-card + drawer (${theme})`);

			// Toggle Split-channel view and re-verify axe.
			await page.getByRole('button', { name: /Split-channel copy/i }).click();
			await assertCleanA11y(page, `/ share-card split-channel (${theme})`);

			// Visit recipient pickup page and check ready state, Telemetry modal, and Preview modal.
			await page.goto(shareUrl, { waitUntil: 'networkidle' });
			await expect(page.getByRole('heading', { level: 1 })).toContainText('audit-note.txt');
			await assertCleanA11y(page, `/d/[id] ready (${theme})`);

			// Open Verification & Telemetry dialog.
			await page.getByRole('button', { name: /Encrypted · AES-256-GCM/i }).click();
			await expect(page.getByTestId('recipient-verify-code')).toBeVisible();
			await assertCleanA11y(page, `/d/[id] telemetry dialog (${theme})`);
			await page.keyboard.press('Escape');

			// Open Safe Preview dialog (uses download 1 of 3).
			await page.getByRole('button', { name: /Preview safely/i }).click();
			await expect(page.getByTestId('safe-preview-text')).toBeVisible();
			await assertCleanA11y(page, `/d/[id] preview dialog (${theme})`);
			await page.keyboard.press('Escape');

			// Complete downloads 2 & 3 so the final download burns the transfer.
			const dl2 = page.waitForEvent('download').catch(() => null);
			await page.getByRole('button', { name: /Decrypt & Download/i }).click();
			await expect(page.getByTestId('burns-after-this-badge')).toBeVisible();
			await dl2;

			const dl3 = page.waitForEvent('download').catch(() => null);
			await page.getByRole('button', { name: /Decrypt & Download/i }).click();
			await expect(page.getByTestId('burned-after-download-badge')).toBeVisible();
			await dl3;
			await assertCleanA11y(page, `/d/[id] downloaded+burned (${theme})`);

			// Reload the burned transfer URL and verify the Already Burned screen.
			await page.reload({ waitUntil: 'networkidle' });
			await expect(page.getByTestId('state-burned')).toBeVisible();
			await assertCleanA11y(page, `/d/[id] state-burned (${theme})`);

			expect(cspViolations).toEqual([]);
		});
	}
});

test('keyboard navigation, persistent theme toggle, Escape focus restoration, and polite ARIA live milestones', async ({
	page,
	cspViolations
}, testInfo) => {
	test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');
	const isPhone = testInfo.project.name.endsWith('-phone');
	await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1280, height: 800 });

	await page.goto('/', { waitUntil: 'networkidle' });

	// Skip link receives focus on first Tab and jumps to #main-content.
	await page.keyboard.press('Tab');
	const skipLink = page.getByRole('link', { name: 'Skip to main content' });
	await expect(skipLink).toBeFocused();

	// Theme toggle switches dark -> light and persists across full reload.
	const themeToggle = page.getByTestId('theme-toggle');
	await themeToggle.focus();
	await page.keyboard.press('Enter');
	expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
	await page.reload({ waitUntil: 'networkidle' });
	expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
	await page.getByTestId('theme-toggle').click();
	expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');

	// Upload a file (3 downloads so Preview leaves the button mounted for focus restoration,
	// and subsequent downloads burn the transfer) and check live-region milestones.
	await page.locator('input[aria-label="Choose files to encrypt"]').setInputFiles({
		name: 'keyboard-focus.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from('Keyboard focus restoration test payload.\n')
	});
	await page
		.getByRole('group', { name: 'Download limit' })
		.getByRole('button', { name: '3' })
		.click();
	await page.getByRole('button', { name: /Encrypt & Upload/i }).click();

	await expect(page.getByTestId('completed-share-url')).toBeVisible();
	await expect(page.getByTestId('upload-live-region')).toContainText(/Ready/i);
	const shareUrl = (await page.getByTestId('completed-share-url').textContent())!.trim();

	// Burn now -> Escape cancels confirmation and restores focus to Burn now button.
	const burnBtn = page.getByRole('button', { name: /^Burn now$/i });
	await burnBtn.focus();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('button', { name: /Confirm permanent burn/i })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(burnBtn).toBeFocused();

	// Visit /d/[id]: verify Telemetry dialog & Preview dialog both restore focus on Escape.
	await page.goto(shareUrl, { waitUntil: 'networkidle' });
	await expect(page.getByTestId('download-live-region')).toContainText(/Ready/i);

	const telemetryTrigger = page.getByRole('button', { name: /Encrypted · AES-256-GCM/i });
	await telemetryTrigger.focus();
	await page.keyboard.press('Enter');
	await expect(page.getByTestId('recipient-verify-code')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('recipient-verify-code')).toBeHidden();
	await expect(telemetryTrigger).toBeFocused();

	const previewTrigger = page.getByRole('button', { name: /Preview safely/i });
	await previewTrigger.focus();
	await page.keyboard.press('Enter');
	await expect(page.getByTestId('safe-preview-text')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('safe-preview-text')).toBeHidden();
	await expect(previewTrigger).toBeFocused();

	// Trigger remaining downloads (2 and 3 of 3) and verify Download complete + Burned live announcement.
	const dl2 = page.waitForEvent('download').catch(() => null);
	await page.getByRole('button', { name: /Decrypt & Download/i }).click();
	await expect(page.getByTestId('burns-after-this-badge')).toBeVisible();
	await dl2;

	const dl3 = page.waitForEvent('download').catch(() => null);
	await page.getByRole('button', { name: /Decrypt & Download/i }).click();
	await expect(page.getByTestId('burned-after-download-badge')).toBeVisible();
	await dl3;
	await expect(page.getByTestId('download-live-region')).toContainText(/Download complete/i);
	await expect(page.getByTestId('download-live-region')).toContainText(/Burned/i);

	expect(cspViolations).toEqual([]);
});

test('zero layout shift during active upload and download progress updates', async ({
	page,
	cspViolations
}, testInfo) => {
	test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');
	const isPhone = testInfo.project.name.endsWith('-phone');
	await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1280, height: 800 });

	// Hold chunk 1 PUT behind a deterministic gate so chunk 0 completes and UI ticks to
	// "Chunk 1 / 2" while we measure bounding-box height and CLS with zero timing flake.
	let releaseChunk1: (() => void) | null = null;
	const chunk1Gate = new Promise<void>((resolve) => {
		releaseChunk1 = resolve;
	});
	await page.route('**/api/transfers/*/chunks/*', async (route) => {
		if (route.request().method() === 'PUT' && route.request().url().endsWith('/chunks/1')) {
			await chunk1Gate;
		}
		await route.continue();
	});

	await page.goto('/', { waitUntil: 'networkidle' });

	// Install CLS observer after initial page load.
	await page.evaluate(() => {
		const w = window as unknown as { __ffCls?: number; __ffClsSupported?: boolean };
		w.__ffCls = 0;
		w.__ffClsSupported = false;
		try {
			const obs = new PerformanceObserver((list) => {
				for (const entry of list.getEntries()) {
					const ls = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
					if (!ls.hadRecentInput && typeof ls.value === 'number') {
						w.__ffCls = (w.__ffCls ?? 0) + ls.value;
					}
				}
			});
			obs.observe({ type: 'layout-shift', buffered: false });
			w.__ffClsSupported = true;
		} catch {
			// Browser does not implement PerformanceObserver layout-shift (Firefox/WebKit).
		}
	});

	// Create a 6 MiB payload (2 chunks) so progress updates tick across multiple chunks.
	const payload = Buffer.alloc(6 * 1024 * 1024, 0x42);
	await page.locator('input[aria-label="Choose files to encrypt"]').setInputFiles({
		name: 'cls-stream-check.bin',
		mimeType: 'application/octet-stream',
		buffer: payload
	});
	await page.getByRole('button', { name: /Encrypt & Upload/i }).click();

	const progressSection = page.locator('section[aria-label="Active encrypted upload"]');
	await expect(progressSection).toBeVisible();
	const initialBox = await progressSection.boundingBox();
	expect(initialBox).not.toBeNull();

	// Reset CLS counter right after entering the active upload view so we measure ONLY progress ticks.
	await page.evaluate(() => {
		(window as unknown as { __ffCls?: number }).__ffCls = 0;
	});

	await expect(page.getByTestId('upload-chunks')).toContainText('Chunk 1 / 2');
	const midBox = await progressSection.boundingBox();
	if (midBox && initialBox) {
		expect(Math.abs(midBox.height - initialBox.height)).toBeLessThanOrEqual(2);
	}

	const uploadCls = await page.evaluate(() => {
		const w = window as unknown as { __ffCls?: number; __ffClsSupported?: boolean };
		return w.__ffClsSupported ? (w.__ffCls ?? 0) : 0;
	});
	expect(uploadCls).toBe(0);

	releaseChunk1!();
	await expect(page.getByTestId('completed-share-url')).toBeVisible({ timeout: 30_000 });
	const shareUrl = (await page.getByTestId('completed-share-url').textContent())!.trim();

	// Now verify download progress renders cleanly with zero layout shift.
	await page.goto(shareUrl, { waitUntil: 'networkidle' });
	await expect(page.getByRole('heading', { level: 1 })).toContainText('cls-stream-check.bin');
	await page.evaluate(() => {
		const w = window as unknown as { __ffCls?: number; __ffClsSupported?: boolean };
		w.__ffCls = 0;
		w.__ffClsSupported = false;
		try {
			const obs = new PerformanceObserver((list) => {
				for (const entry of list.getEntries()) {
					const ls = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
					if (!ls.hadRecentInput && typeof ls.value === 'number') {
						w.__ffCls = (w.__ffCls ?? 0) + ls.value;
					}
				}
			});
			obs.observe({ type: 'layout-shift', buffered: false });
			w.__ffClsSupported = true;
		} catch {
			// Ignore on engines without LayoutShift API.
		}
	});

	const downloadPromise = page.waitForEvent('download').catch(() => null);
	await page.getByRole('button', { name: /Decrypt & Download/i }).click();
	await expect(page.getByTestId('download-complete-banner')).toBeVisible({ timeout: 30_000 });
	await downloadPromise;

	const downloadCls = await page.evaluate(() => {
		const w = window as unknown as { __ffCls?: number; __ffClsSupported?: boolean };
		return w.__ffClsSupported ? (w.__ffCls ?? 0) : 0;
	});
	expect(downloadCls).toBeLessThanOrEqual(0.01);
	expect(cspViolations).toEqual([]);
});

test('PWA manifest, generated icons, and zero-cache offline Service Worker fallback', async ({
	page,
	context,
	request,
	browserName
}) => {
	// 1. Validate manifest.webmanifest and every referenced icon.
	const manifestRes = await request.get('/manifest.webmanifest');
	expect(manifestRes.status()).toBe(200);
	const manifest = (await manifestRes.json()) as {
		name: string;
		short_name: string;
		display: string;
		start_url: string;
		icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
	};
	expect(manifest.name).toBe('FileFerry');
	expect(manifest.short_name).toBe('FileFerry');
	expect(manifest.display).toBe('standalone');
	expect(manifest.start_url).toBe('/');
	expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
	expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);

	for (const icon of manifest.icons) {
		const iconRes = await request.get(icon.src);
		expect(iconRes.status(), `icon ${icon.src}`).toBe(200);
		expect(iconRes.headers()['content-type']).toContain('image/png');
	}

	// 2. Verify <link rel="manifest"> on / and Service Worker activation + precached /offline.
	await page.goto('/', { waitUntil: 'networkidle' });
	await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
		'href',
		'/manifest.webmanifest'
	);

	const swState = await page.evaluate(async () => {
		if (!('serviceWorker' in navigator)) return { supported: false, cachedPaths: [] as string[] };
		const reg = await navigator.serviceWorker.ready;
		const keys = await caches.keys();
		const cachedPaths: string[] = [];
		for (const key of keys) {
			const cache = await caches.open(key);
			const reqs = await cache.keys();
			for (const req of reqs) {
				cachedPaths.push(new URL(req.url).pathname);
			}
		}
		return {
			supported: true,
			active: Boolean(reg.active),
			cachedPaths
		};
	});

	expect(swState.supported).toBe(true);
	expect(swState.active).toBe(true);
	expect(swState.cachedPaths).toContain('/offline');
	// Zero transfer or API paths may ever be cached.
	for (const p of swState.cachedPaths) {
		expect(p.startsWith('/d/')).toBe(false);
		expect(p.startsWith('/api/')).toBe(false);
	}

	// 3. In Chromium, toggle offline mode and verify navigating to / serves the /offline fallback.
	if (browserName === 'chromium') {
		await page.reload({ waitUntil: 'networkidle' });
		await context.setOffline(true);
		try {
			await page.goto('/', { waitUntil: 'domcontentloaded' });
			await expect(page.getByRole('heading', { level: 1 })).toContainText(
				'You are currently offline'
			);
		} finally {
			await context.setOffline(false);
		}
	}
});
