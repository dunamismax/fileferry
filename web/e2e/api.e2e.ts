import { expect, sparePort, test } from './fixtures.ts';
import { SiteServer } from './server.ts';

test('serves GET /api/config and rejects cross-origin unsafe requests and oversized JSON bodies', async ({
	request,
	server
}) => {
	const cfgRes = await request.get('/api/config');
	expect(cfgRes.status()).toBe(200);
	expect(cfgRes.headers()['cache-control']).toBe('no-store');
	const cfg = await cfgRes.json();
	expect(cfg).toMatchObject({
		protocolVersion: 1,
		mode: 'selfhost',
		storageMode: 'proxy',
		chunkSizeBytes: 5_242_880,
		features: {
			accounts: false,
			billing: false,
			directUpload: false
		}
	});

	// Cross-origin POST must be refused with 403 before routing.
	const crossOrigin = await request.post('/api/config', {
		headers: { origin: 'https://evil.example' },
		data: {}
	});
	expect(crossOrigin.status()).toBe(403);
	expect(await crossOrigin.json()).toEqual({
		code: 'forbidden',
		message: 'Cross-origin request rejected.'
	});

	// Oversized JSON body (> 64 KiB) must be refused with 413.
	const oversized = await request.post('/api/nope', {
		headers: {
			origin: server.url,
			'content-type': 'application/json'
		},
		data: 'a'.repeat(65 * 1024)
	});
	expect(oversized.status()).toBe(413);
	expect((await oversized.json()).code).toBe('payload_too_large');

	// Unknown /api/* routes return JSON 404 rather than SvelteKit HTML.
	const notFound = await request.get('/api/does-not-exist');
	expect(notFound.status()).toBe(404);
	expect(await notFound.json()).toEqual({
		code: 'not_found',
		message: 'Unknown API route: /api/does-not-exist'
	});
});

// eslint-disable-next-line no-empty-pattern
test('rate limits per IPv6 /64 prefix and enforces candidate read-only mode', async ({}, testInfo) => {
	const port = sparePort(testInfo.parallelIndex) + 20;
	const limited = new SiteServer(port, {
		candidate: true,
		env: {
			FILEFERRY_RATE_LIMIT_MAX: '2',
			FILEFERRY_RATE_LIMIT_WINDOW_MS: '60000'
		}
	});
	await limited.start();
	try {
		// Candidate mode healthz answers 200.
		const health = await fetch(`${limited.url}/healthz`);
		expect(health.status).toBe(200);

		// Two hosts in the same IPv6 /64 share one rate-limit bucket (loopback XFF trusted).
		const r1 = await fetch(`${limited.url}/api/config`, {
			headers: { 'x-forwarded-for': '2001:db8:cafe:1::1' }
		});
		expect(r1.status).toBe(200);

		const r2 = await fetch(`${limited.url}/api/config`, {
			headers: { 'x-forwarded-for': '2001:db8:cafe:1::beef' }
		});
		expect(r2.status).toBe(200);

		const r3 = await fetch(`${limited.url}/api/config`, {
			headers: { 'x-forwarded-for': '2001:db8:cafe:1::9999' }
		});
		expect(r3.status).toBe(429);
		expect(Number(r3.headers.get('retry-after'))).toBeGreaterThan(0);

		// Different IPv6 /64 gets its own bucket; candidate rejects unsafe POST with 503.
		const mutate = await fetch(`${limited.url}/api/transfers`, {
			method: 'POST',
			headers: {
				origin: limited.url,
				'x-forwarded-for': '2001:db8:cafe:2::1'
			},
			body: '{}'
		});
		expect(mutate.status).toBe(503);
		expect(await mutate.json()).toEqual({
			code: 'candidate_readonly',
			message: 'Release candidate server does not accept mutations.'
		});
	} finally {
		await limited.stop();
	}
});
