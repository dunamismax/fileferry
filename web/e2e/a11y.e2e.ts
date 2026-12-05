import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, noOverflow, test } from './fixtures.ts';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const THEMES = ['dark', 'light'] as const;
const PUBLIC_SSR_ROUTES = [
	{ path: '/how-it-works', heading: /How zero-knowledge transfers work/i },
	{ path: '/security', heading: /Security, threat model, and bundle integrity/i },
	{ path: '/pricing', heading: /Free without sign-up/i },
	{ path: '/self-host', heading: /Self-host FileFerry in 60 seconds/i },
	{ path: '/privacy', heading: /Plain-English privacy policy/i },
	{ path: '/terms', heading: /Terms of service and MIT license/i },
	{ path: '/support', heading: /Support, issue trackers, and security reporting/i }
] as const;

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

			for (const route of [
				'/',
				'/style',
				'/offline',
				'/d/missing-key-a11y-check',
				...PUBLIC_SSR_ROUTES.map((r) => r.path)
			]) {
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
	browserName,
	cspViolations
}, testInfo) => {
	test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');
	const isPhone = testInfo.project.name.endsWith('-phone');
	await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1280, height: 800 });

	await page.goto('/', { waitUntil: 'networkidle' });

	// Skip link receives focus on first Tab (Alt+Tab on macOS WebKit where plain Tab skips links).
	const skipLink = page.getByRole('link', { name: 'Skip to main content' });
	await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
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
	await previewTrigger.press('Enter');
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
	browser,
	browserName,
	baseURL
}, testInfo) => {
	test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');
	const isPhone = testInfo.project.name.endsWith('-phone');
	// Isolate WebKit with serviceWorkers: 'block' so page.route deterministically gates chunk 1
	// (AGENTS.md §9: WebKit page.route skips active SW requests); keep SW allowed on Chromium/Firefox.
	const ctx = await browser.newContext({
		baseURL,
		serviceWorkers: browserName === 'webkit' ? 'block' : 'allow',
		viewport: isPhone ? { width: 390, height: 844 } : { width: 1280, height: 800 }
	});
	const page = await ctx.newPage();
	const cspViolations: string[] = [];
	await page.exposeFunction('__reportClsCsp', (text: string) => cspViolations.push(text));
	await page.addInitScript(() => {
		document.addEventListener('securitypolicyviolation', (e) => {
			(window as unknown as { __reportClsCsp: (t: string) => void }).__reportClsCsp(
				`${e.violatedDirective} ${e.blockedURI}`
			);
		});
	});

	try {
		// Hold chunk 1 PUT and chunk 1 GET behind deterministic gates so chunk 0 completes and
		// live progress ticks render while we measure bounding-box stability and CLS.
		let releaseUploadChunk1: (() => void) | null = null;
		const uploadChunk1Gate = new Promise<void>((resolve) => {
			releaseUploadChunk1 = resolve;
		});
		let releaseDownloadChunk1: (() => void) | null = null;
		const downloadChunk1Gate = new Promise<void>((resolve) => {
			releaseDownloadChunk1 = resolve;
		});
		await page.route('**/api/transfers/*/chunks/*', async (route) => {
			const method = route.request().method();
			const pathname = new URL(route.request().url()).pathname;
			if (method === 'PUT' && pathname.endsWith('/chunks/1')) {
				await uploadChunk1Gate;
			} else if (method === 'GET' && pathname.endsWith('/chunks/1')) {
				await downloadChunk1Gate;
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

		// Flush pending animation frames from the form -> progress transition before resetting CLS,
		// so we measure strictly layout shifts caused by live progress updates.
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					requestAnimationFrame(() =>
						requestAnimationFrame(() => {
							(window as unknown as { __ffCls?: number }).__ffCls = 0;
							resolve();
						})
					);
				})
		);

		await expect(page.getByTestId('upload-chunks')).toContainText('Chunk 1 / 2');
		const midBox = await progressSection.boundingBox();
		if (midBox && initialBox) {
			expect(Math.abs(midBox.height - initialBox.height)).toBeLessThanOrEqual(2);
		}

		const uploadCls = await page.evaluate(() => {
			const w = window as unknown as { __ffCls?: number; __ffClsSupported?: boolean };
			return w.__ffClsSupported ? (w.__ffCls ?? 0) : 0;
		});
		expect(uploadCls).toBeLessThanOrEqual(0.001);

		releaseUploadChunk1!();
		await expect(page.getByTestId('completed-share-url')).toBeVisible({ timeout: 30_000 });
		const shareUrl = (await page.getByTestId('completed-share-url').textContent())!.trim();

		// Now verify download progress renders cleanly with zero layout shift during active ticks.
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

		const dlProgress = page.locator('progress[aria-label="Decryption and download progress"]');
		await expect(dlProgress).toBeVisible();
		const dlInitialBox = await dlProgress.boundingBox();
		expect(dlInitialBox).not.toBeNull();

		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					requestAnimationFrame(() =>
						requestAnimationFrame(() => {
							(window as unknown as { __ffCls?: number }).__ffCls = 0;
							resolve();
						})
					);
				})
		);

		await expect(page.getByText('1 / 2')).toBeVisible();
		const dlMidBox = await dlProgress.boundingBox();
		if (dlMidBox && dlInitialBox) {
			expect(Math.abs(dlMidBox.y - dlInitialBox.y)).toBeLessThanOrEqual(2);
		}
		const downloadCls = await page.evaluate(() => {
			const w = window as unknown as { __ffCls?: number; __ffClsSupported?: boolean };
			return w.__ffClsSupported ? (w.__ffCls ?? 0) : 0;
		});
		expect(downloadCls).toBeLessThanOrEqual(0.001);

		releaseDownloadChunk1!();
		await expect(page.getByTestId('download-complete-banner')).toBeVisible({ timeout: 30_000 });
		await downloadPromise;
		expect(cspViolations).toEqual([]);
	} finally {
		await ctx.close();
	}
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

test('public SSR pages read cleanly with JavaScript disabled, plus /sitemap.xml and /robots.txt', async ({
	browser,
	baseURL,
	page,
	request
}, testInfo) => {
	const isPhone = testInfo.project.name.endsWith('-phone');
	const noJsContext = await browser.newContext({
		baseURL,
		javaScriptEnabled: false,
		viewport: isPhone ? { width: 390, height: 844 } : { width: 1280, height: 800 }
	});
	const noJsPage = await noJsContext.newPage();
	try {
		for (const route of PUBLIC_SSR_ROUTES) {
			const res = await noJsPage.goto(route.path, { waitUntil: 'domcontentloaded' });
			expect(res?.status(), `SSR no-JS status for ${route.path}`).toBe(200);
			await expect(noJsPage.getByRole('heading', { level: 1 })).toContainText(route.heading);
			await expect(noJsPage.locator('link[rel="canonical"]')).toHaveAttribute(
				'href',
				`https://fileferry.app${route.path}`
			);
		}

		// /security renders the SHA-256 /crypto-files.json table purely in SSR HTML (no JS).
		await noJsPage.goto('/security', { waitUntil: 'domcontentloaded' });
		await expect(noJsPage.getByTestId('crypto-files-section')).toContainText('/service-worker.js');

		// /pricing in selfhost mode hides any Stripe CTA and displays operator-configured notice.
		await noJsPage.goto('/pricing', { waitUntil: 'domcontentloaded' });
		await expect(noJsPage.getByTestId('selfhost-pricing-notice')).toBeVisible();
		await expect(noJsPage.getByTestId('pro-stripe-cta')).toHaveCount(0);
	} finally {
		await noJsContext.close();
	}

	// Interactive /crypto-files.json live verification button on /security works with JS enabled.
	await page.goto('/security', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: /Verify live \/crypto-files\.json/i }).click();
	await expect(page.getByRole('status')).toContainText(/Verified \d+ published asset hashes/i);

	// /sitemap.xml lists all public routes and excludes private paths.
	const sitemapRes = await request.get('/sitemap.xml');
	expect(sitemapRes.status()).toBe(200);
	expect(sitemapRes.headers()['content-type']).toContain('application/xml');
	const sitemapXml = await sitemapRes.text();
	expect(sitemapXml).toContain('<loc>https://fileferry.app/</loc>');
	for (const route of PUBLIC_SSR_ROUTES) {
		expect(sitemapXml).toContain(`<loc>https://fileferry.app${route.path}</loc>`);
	}
	expect(sitemapXml).not.toContain('/d/');
	expect(sitemapXml).not.toContain('/style');
	expect(sitemapXml).not.toContain('/offline');

	// /robots.txt disallows /d/, /api/, /dashboard, /style and points to /sitemap.xml.
	const robotsRes = await request.get('/robots.txt');
	expect(robotsRes.status()).toBe(200);
	expect(robotsRes.headers()['content-type']).toContain('text/plain');
	const robotsTxt = await robotsRes.text();
	expect(robotsTxt).toContain('Disallow: /d/');
	expect(robotsTxt).toContain('Disallow: /api/');
	expect(robotsTxt).toContain('Disallow: /dashboard');
	expect(robotsTxt).toContain('Disallow: /style');
	expect(robotsTxt).toContain('Sitemap: https://fileferry.app/sitemap.xml');
});
