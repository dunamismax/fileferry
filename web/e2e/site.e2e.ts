import AxeBuilder from '@axe-core/playwright';
import { expect, noOverflow, test } from './fixtures.ts';

test('serves /healthz with ok status, no-store, and security headers', async ({ request }) => {
	const response = await request.get('/healthz');
	expect(response.status()).toBe(200);
	expect(response.headers()['cache-control']).toBe('no-store');
	expect(response.headers()['x-content-type-options']).toBe('nosniff');
	expect(response.headers()['x-frame-options']).toBe('DENY');
	expect(response.headers()['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
	expect(await response.json()).toEqual({ status: 'ok', revision: null });
});

test('serves / with strict CSP, security headers, immutable assets, zero overflow, and WCAG 2.2 AA', async ({
	page,
	request,
	cspViolations
}) => {
	const pageErrors: string[] = [];
	const consoleErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	page.on('console', (msg) => {
		if (msg.type() === 'error') consoleErrors.push(msg.text());
	});

	const immutableAssets: string[] = [];
	page.on('response', (res) => {
		if (res.url().includes('/_app/immutable/')) {
			immutableAssets.push(res.headers()['cache-control'] ?? '');
		}
	});

	const response = await page.goto('/');
	expect(response).not.toBeNull();
	expect(response!.status()).toBe(200);

	const headers = response!.headers();
	expect(headers['x-content-type-options']).toBe('nosniff');
	expect(headers['x-frame-options']).toBe('DENY');
	expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
	expect(headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');

	const csp = headers['content-security-policy'] ?? '';
	expect(csp).toContain("default-src 'self'");
	expect(csp).toContain("script-src 'self'");
	expect(csp).toContain("style-src 'self'");
	expect(csp).not.toContain('wasm-unsafe-eval');
	expect(csp).not.toContain('unsafe-inline');

	await expect(page.getByRole('heading', { level: 1 })).toContainText(
		'Zero-knowledge encrypted file transfer'
	);

	expect(immutableAssets.length).toBeGreaterThan(0);
	for (const cacheControl of immutableAssets) {
		expect(cacheControl).toContain('immutable');
	}

	// Verify /d/* sets noindex and no-referrer even on 404/dynamic paths.
	const dlRes = await request.get('/d/example');
	expect(dlRes.headers()['x-robots-tag']).toBe('noindex, nofollow');
	expect(dlRes.headers()['referrer-policy']).toBe('no-referrer');

	await noOverflow(page);

	const axe = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
		.analyze();
	expect(axe.violations).toEqual([]);

	expect(cspViolations).toEqual([]);
	expect(pageErrors).toEqual([]);
	expect(consoleErrors).toEqual([]);
});
