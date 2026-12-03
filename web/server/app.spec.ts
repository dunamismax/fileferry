import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createRuntime } from '../src/lib/server/api/runtime.ts';
import { createApiHttpHandler } from './api.ts';
import {
	ANDROID_ASSET_LINKS_PATH,
	APPLE_SITE_ASSOCIATION_PATH,
	CRYPTO_FILES_PATH,
	createApp,
	SECURITY_HEADERS,
	type App
} from './app.ts';

let active: App | null = null;

afterEach(async () => {
	if (active) {
		await active.close();
		active = null;
	}
});

async function start(options: Parameters<typeof createApp>[0]): Promise<string> {
	active = createApp(options);
	await new Promise<void>((resolve) => active!.server.listen(0, '127.0.0.1', resolve));
	const { port } = active.server.address() as AddressInfo;
	return `http://127.0.0.1:${port}`;
}

describe('createApp', () => {
	it('answers /healthz with ok, revision, checks, no-store, and security headers', async () => {
		const rev = '0'.repeat(40);
		const url = await start({
			handler: (_req, res) => {
				res.writeHead(200);
				res.end('ok');
			},
			revision: rev,
			checks: {
				database: async () => true,
				storage: async () => true
			}
		});

		const response = await fetch(`${url}/healthz`);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
			expect(response.headers.get(header)).toBe(value);
		}
		expect(await response.json()).toEqual({
			status: 'ok',
			revision: rev,
			database: 'ok',
			storage: 'ok'
		});
	});

	it('answers 503 on /healthz when any check returns false or throws', async () => {
		const url = await start({
			handler: (_req, res) => {
				res.writeHead(200);
				res.end('ok');
			},
			checks: {
				database: async () => false,
				storage: async () => {
					throw new Error('disk unreachable');
				}
			}
		});

		const response = await fetch(`${url}/healthz`);
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({
			status: 'error',
			revision: null,
			database: 'error',
			storage: 'error'
		});
	});

	it('serves /crypto-files.json and /.well-known/* when configured', async () => {
		const fp = Array(32).fill('AA').join(':');
		const url = await start({
			handler: (_req, res) => {
				res.writeHead(404);
				res.end();
			},
			cryptoFiles: '{"files":{}}\n',
			appleAppIds: ['D9QMP3LP8H.com.fileferry.app'],
			androidApp: {
				packageName: 'app.fileferry.android',
				sha256CertFingerprints: [fp]
			}
		});

		const cryptoRes = await fetch(`${url}${CRYPTO_FILES_PATH}`);
		expect(cryptoRes.status).toBe(200);
		expect(cryptoRes.headers.get('cache-control')).toBe('no-store');
		expect(await cryptoRes.json()).toEqual({ files: {} });

		const appleRes = await fetch(`${url}${APPLE_SITE_ASSOCIATION_PATH}`);
		expect(appleRes.status).toBe(200);
		const appleBody = (await appleRes.json()) as {
			applinks: { details: Array<{ appIDs: string[]; components: Array<{ '/': string }> }> };
		};
		expect(appleBody.applinks.details[0].appIDs).toEqual(['D9QMP3LP8H.com.fileferry.app']);
		expect(appleBody.applinks.details[0].components[0]['/']).toBe('/d/*');

		const androidRes = await fetch(`${url}${ANDROID_ASSET_LINKS_PATH}`);
		expect(androidRes.status).toBe(200);
		const androidBody = (await androidRes.json()) as Array<{
			target: { package_name: string; sha256_cert_fingerprints: string[] };
		}>;
		expect(androidBody[0].target.package_name).toBe('app.fileferry.android');
		expect(androidBody[0].target.sha256_cert_fingerprints).toEqual([fp]);
	});

	it('mounts /api/* ahead of SvelteKit with origin check and 64 KiB body cap', async () => {
		const runtime = createRuntime({
			ORIGIN: 'https://fileferry.app',
			FILEFERRY_MODE: 'hosted'
		});
		try {
			const url = await start({
				handler: (_req, res) => {
					res.writeHead(200, { 'content-type': 'text/plain' });
					res.end('sveltekit');
				},
				api: createApiHttpHandler({
					router: runtime.api,
					site: runtime.site,
					rateLimiter: runtime.rateLimiter
				})
			});

			const cfg = await fetch(`${url}/api/config`);
			expect(cfg.status).toBe(200);
			const cfgJson = (await cfg.json()) as { protocolVersion: number; mode: string };
			expect(cfgJson.protocolVersion).toBe(1);
			expect(cfgJson.mode).toBe('hosted');

			const crossOrigin = await fetch(`${url}/api/config`, {
				method: 'POST',
				headers: { origin: 'https://evil.example' },
				body: '{}'
			});
			expect(crossOrigin.status).toBe(403);
			expect(await crossOrigin.json()).toEqual({
				code: 'forbidden',
				message: 'Cross-origin request rejected.'
			});

			const tooBig = await fetch(`${url}/api/nope`, {
				method: 'POST',
				headers: {
					origin: 'https://fileferry.app',
					'content-type': 'application/json'
				},
				body: 'x'.repeat(65 * 1024)
			});
			expect(tooBig.status).toBe(413);
			expect((await tooBig.json()).code).toBe('payload_too_large');
		} finally {
			await runtime.close();
		}
	});
});
