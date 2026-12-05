import AxeBuilder from '@axe-core/playwright';
import { expect, noOverflow, withCsp as test } from './fixtures.ts';

// Runs against a deployed site (`pnpm e2e:live`, playwright.live.config.ts).
// Every request goes through Caddy as a real visitor's does.

test.afterEach(({ cspViolations }) => {
	expect(cspViolations).toEqual([]);
});

test('serves the app with strict CSP, security headers, 304 CSP preservation, and /healthz', async ({
	request,
	baseURL
}) => {
	const html = await request.get('/');
	expect(html.status()).toBe(200);
	const headers = html.headers();
	expect(headers['x-frame-options']).toBe('DENY');
	expect(headers['x-content-type-options']).toBe('nosniff');
	expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
	expect(headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
	if (baseURL?.startsWith('https:')) {
		expect(headers['strict-transport-security']).toMatch(/^max-age=\d+/);
	}

	const policy = headers['content-security-policy'];
	expect(policy).toContain("default-src 'self'");
	expect(policy).toMatch(/script-src 'self'(?: 'sha256-[^']+')+;/);
	expect(policy).toContain("style-src 'self'");
	expect(policy).not.toContain('wasm-unsafe-eval');
	expect(policy).not.toContain('unsafe-inline');

	// Verify 304 Not Modified never brings a conflicting CSP from Caddy.
	if (headers['etag']) {
		const again = await request.get('/', { headers: { 'if-none-match': headers['etag'] } });
		expect(again.status()).toBe(304);
		expect(again.headers()['content-security-policy'] ?? policy).toBe(policy);
	}

	// Verify /d/* privacy headers survive Caddy unmodified.
	const dlRes = await request.get('/d/live-smoke-id');
	expect(dlRes.headers()['x-robots-tag']).toContain('noindex');
	expect(dlRes.headers()['referrer-policy']).toBe('no-referrer');

	// Public SSR routes, /sitemap.xml, /robots.txt, and PWA manifest.
	for (const route of [
		'/how-it-works',
		'/security',
		'/pricing',
		'/self-host',
		'/privacy',
		'/terms',
		'/support'
	]) {
		const res = await request.get(route);
		expect(res.status(), `live status for ${route}`).toBe(200);
	}
	const sitemap = await request.get('/sitemap.xml');
	expect(sitemap.status()).toBe(200);
	expect(await sitemap.text()).toContain('https://fileferry.app/security');
	const robots = await request.get('/robots.txt');
	expect(robots.status()).toBe(200);
	expect(await robots.text()).toContain('Disallow: /d/');
	const manifest = await request.get('/manifest.webmanifest');
	expect(manifest.status()).toBe(200);

	// Unknown route & missing asset return 404.
	expect((await request.get('/no-such-route-live')).status()).toBe(404);
	const asset = (await html.text()).match(/_app\/immutable\/[^"']+\.js/)?.[0];
	expect(asset).toBeTruthy();
	const script = await request.get(`/${asset}`);
	expect(script.status()).toBe(200);
	expect(script.headers()['cache-control']).toMatch(/^public, ?max-age=31536000, ?immutable$/);
	expect((await request.get('/_app/immutable/missing.js')).status()).toBe(404);

	// /healthz reports database and storage readiness.
	const health = await request.get('/healthz');
	expect(health.status()).toBe(200);
	expect(health.headers()['cache-control']).toContain('no-store');
	const healthBody = (await health.json()) as Record<string, unknown>;
	expect(healthBody).toMatchObject({ status: 'ok', database: 'ok', storage: 'ok' });
	expect(String(healthBody.revision ?? '')).toMatch(/^[0-9a-f]{40}$/);

	// /api/config + API CSP + cross-origin refusal.
	const config = await request.get('/api/config');
	expect(config.status()).toBe(200);
	expect(config.headers()['cache-control']).toContain('no-store');
	expect((await config.json()) as { protocolVersion: number }).toMatchObject({
		protocolVersion: 1
	});
	if (baseURL?.startsWith('https:')) {
		expect(config.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
	}
	const crossOrigin = await request.post('/api/transfers', {
		headers: { origin: 'https://elsewhere.invalid', 'content-type': 'application/json' },
		data: {}
	});
	expect(crossOrigin.status()).toBe(403);
});

test('www redirects permanently to apex', async ({ request, baseURL }) => {
	test.skip(!baseURL?.startsWith('https://fileferry.app'), 'only the public site has www');
	const response = await request.get('https://www.fileferry.app/some/path?x=1', {
		maxRedirects: 0
	});
	expect(response.status()).toBe(301);
	expect(response.headers()['location']).toBe('https://fileferry.app/some/path?x=1');
});

test('renders / cleanly with zero overflow, zero CSP errors, and WCAG 2.2 AA', async ({ page }) => {
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));

	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await noOverflow(page);

	const axe = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
		.analyze();
	expect(axe.violations).toEqual([]);
	expect(pageErrors).toEqual([]);
});
