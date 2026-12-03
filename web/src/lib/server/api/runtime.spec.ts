import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { ApiConfigSchema } from './protocol.ts';
import { cachedCheck, createRuntime } from './runtime.ts';
import { Site } from './site.ts';
import { validate } from './validate.ts';

describe('API protocol, validation, health caching, and candidate runtime', () => {
	it('produces ApiConfig matching ApiConfigSchema in both selfhost and hosted modes', () => {
		const selfhost = new Site({ FILEFERRY_MODE: 'selfhost' });
		const selfhostParsed = validate(ApiConfigSchema, selfhost.config());
		expect(selfhostParsed.ok).toBe(true);
		if (selfhostParsed.ok) {
			expect(selfhostParsed.data.mode).toBe('selfhost');
			expect(selfhostParsed.data.pro).toBeNull();
			expect(selfhostParsed.data.features).toEqual({
				accounts: false,
				billing: false,
				directUpload: false
			});
		}

		const hosted = new Site({ FILEFERRY_MODE: 'hosted' });
		const hostedParsed = validate(ApiConfigSchema, hosted.config());
		expect(hostedParsed.ok).toBe(true);
		if (hostedParsed.ok) {
			expect(hostedParsed.data.mode).toBe('hosted');
			expect(hostedParsed.data.free.maxTransferBytes).toBe(2 * 1024 * 1024 * 1024);
			expect(hostedParsed.data.free.maxDownloads).toBe(10);
			expect(hostedParsed.data.pro?.maxTransferBytes).toBe(50 * 1024 * 1024 * 1024);
			expect(hostedParsed.data.pro?.maxDownloads).toBeNull();
		}
	});

	it('returns uniform 400 ApiError from validate() on bad input', () => {
		const schema = v.strictObject({ count: v.pipe(v.number(), v.minValue(1)) });
		const bad = validate(schema, { count: 0 });
		expect(bad.ok).toBe(false);
		if (!bad.ok) {
			expect(bad.status).toBe(400);
			expect(bad.error.code).toBe('bad_request');
			expect(bad.error.message).toContain('count');
		}
	});

	it('caches /healthz checks for 2 seconds and coalesces concurrent callers', async () => {
		let clock = 10_000;
		let probes = 0;
		const check = cachedCheck(
			async () => {
				probes += 1;
				return true;
			},
			2_000,
			() => clock
		);

		const concurrent = await Promise.all([check(), check(), check()]);
		expect(concurrent).toEqual([true, true, true]);
		expect(probes).toBe(1);

		clock += 1_500;
		expect(await check()).toBe(true);
		expect(probes).toBe(1);

		clock += 600;
		expect(await check()).toBe(true);
		expect(probes).toBe(2);
	});

	it('enforces read-only behavior in candidate mode without creating secrets', async () => {
		const runtime = createRuntime(
			{
				FILEFERRY_CANDIDATE: '1',
				FILEFERRY_SECRET_FILE: '/nonexistent/fileferry/secret-file-for-test'
			},
			{ candidate: true }
		);
		try {
			expect(runtime.candidate).toBe(true);
			expect(runtime.ephemeralSecret).toBe(true);

			const getRes = await runtime.api({
				method: 'GET',
				path: '/api/config',
				query: new URLSearchParams(),
				headers: {},
				peer: '127.0.0.1',
				rawBody: Buffer.alloc(0)
			});
			expect(getRes.status).toBe(200);

			const postRes = await runtime.api({
				method: 'POST',
				path: '/api/transfers',
				query: new URLSearchParams(),
				headers: {},
				peer: '127.0.0.1',
				rawBody: Buffer.alloc(0)
			});
			expect(postRes.status).toBe(503);
			expect(postRes.kind).not.toBe('stream');
			if (postRes.kind !== 'stream') {
				expect(postRes.body).toEqual({
					code: 'candidate_readonly',
					message: 'Release candidate server does not accept mutations.'
				});
			}
		} finally {
			await runtime.close();
		}
	});
});
