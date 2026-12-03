import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, noOverflow, sparePort, test } from './fixtures.ts';

test('serves /healthz with ok status, no-store, and security headers', async ({ request }) => {
	const response = await request.get('/healthz');
	expect(response.status()).toBe(200);
	expect(response.headers()['cache-control']).toBe('no-store');
	expect(response.headers()['x-content-type-options']).toBe('nosniff');
	expect(response.headers()['x-frame-options']).toBe('DENY');
	expect(response.headers()['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
	const health = await response.json();
	expect(health.status).toBe('ok');
	expect(health.revision).toBeNull();
	expect(health.storage).toBe('ok');
	if (process.env.FILEFERRY_TEST_DATABASE_URL) {
		expect(health.database).toBe('ok');
	}
});

// eslint-disable-next-line no-empty-pattern
test('returns 503 on /healthz when DATABASE_URL is unreachable', async ({}, testInfo) => {
	const port = sparePort(testInfo.parallelIndex);
	const origin = `http://127.0.0.1:${port}`;
	const child = spawn(process.execPath, ['build/start.js'], {
		cwd: resolve(import.meta.dirname, '..'),
		stdio: ['ignore', 'pipe', 'pipe'],
		detached: true,
		env: {
			...process.env,
			HOST: '127.0.0.1',
			PORT: String(port),
			ORIGIN: origin,
			DATABASE_URL: 'postgresql://127.0.0.1:1/fileferry_test'
		}
	});
	try {
		let res: Response | null = null;
		const deadline = Date.now() + 15_000;
		while (Date.now() < deadline && child.exitCode === null) {
			try {
				res = await fetch(`${origin}/healthz`);
				break;
			} catch {
				await new Promise((r) => setTimeout(r, 150));
			}
		}
		expect(res).not.toBeNull();
		expect(res!.status).toBe(503);
		expect(await res!.json()).toEqual({
			status: 'error',
			revision: null,
			storage: 'ok',
			database: 'error'
		});
	} finally {
		if (child.pid && child.exitCode === null) {
			process.kill(-child.pid, 'SIGKILL');
		}
	}
});

test('serves / with strict CSP, security headers, immutable assets, zero overflow, and WCAG 2.2 AA', async ({
	page,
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

	await noOverflow(page);

	const axe = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
		.analyze();
	expect(axe.violations).toEqual([]);

	// Verify /d/* renders leak-free HTML with noindex, no-referrer, strict CSP, and zero axe violations.
	const dlRes = await page.goto('/d/example');
	expect(dlRes).not.toBeNull();
	expect(dlRes!.status()).toBe(200);
	expect(dlRes!.headers()['x-robots-tag']).toBe('noindex, nofollow');
	expect(dlRes!.headers()['referrer-policy']).toBe('no-referrer');
	const dlCsp = dlRes!.headers()['content-security-policy'] ?? '';
	expect(dlCsp).toContain("script-src 'self'");
	expect(dlCsp).not.toContain('unsafe-inline');
	await noOverflow(page);
	const dlAxe = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
		.analyze();
	expect(dlAxe.violations).toEqual([]);

	expect(cspViolations).toEqual([]);
	expect(pageErrors).toEqual([]);
	expect(consoleErrors).toEqual([]);
});
