import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createApp, SECURITY_HEADERS, type App } from './app.ts';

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
				database: async () => true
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
			database: 'ok'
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

	it('delegates non-healthz routes to SvelteKit handler with security headers', async () => {
		const url = await start({
			handler: (_req, res) => {
				res.writeHead(200, { 'content-type': 'text/plain' });
				res.end('hello');
			}
		});

		const response = await fetch(`${url}/`);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe('hello');
		expect(response.headers.get('permissions-policy')).toBe(
			'camera=(), microphone=(), geolocation=()'
		);
		expect(response.headers.get('x-frame-options')).toBe('DENY');
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
	});
});
