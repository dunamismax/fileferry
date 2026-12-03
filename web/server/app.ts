// Custom FileFerry Node HTTP server: wraps SvelteKit's adapter-node handler
// with /healthz and baseline security headers. Phase 0.3 mounts /api/* ahead
// of SvelteKit on this server.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export type Handler = (req: IncomingMessage, res: ServerResponse, next?: () => void) => void;

/** A /healthz check: resolves true when healthy; a rejection counts as unhealthy. */
export type HealthCheck = () => Promise<boolean>;

export interface Options {
	/** SvelteKit's request handler from build/handler.js. */
	handler: Handler;
	/** Milliseconds a shutdown waits for open requests before forcing close. */
	shutdownTimeoutMs?: number;
	/** Commit SHA from the release's REVISION file, or null outside a release. */
	revision?: string | null;
	/** Named readiness checks included in /healthz (`"ok"` or `"error"`). */
	checks?: Record<string, HealthCheck>;
}

/** Baseline security headers applied to every response. */
export const SECURITY_HEADERS: Record<string, string> = {
	'x-content-type-options': 'nosniff',
	'x-frame-options': 'DENY',
	'referrer-policy': 'strict-origin-when-cross-origin',
	'permissions-policy': 'camera=(), microphone=(), geolocation=()'
};

export interface App {
	server: Server;
	/** Stop taking new requests, drain active ones up to shutdownTimeoutMs, then close. */
	close(): Promise<void>;
}

function pathOf(req: IncomingMessage): string {
	const url = req.url ?? '/';
	const end = url.search(/[?#]/);
	return end === -1 ? url : url.slice(0, end);
}

export function createApp({
	handler,
	shutdownTimeoutMs = 10_000,
	revision = null,
	checks = {}
}: Options): App {
	let closing = false;

	async function health(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const body: Record<string, string | null> = { status: 'ok', revision };
		let healthy = !closing;
		const entries = Object.entries(checks);
		const results = await Promise.all(
			entries.map(async ([name, check]) => {
				try {
					return [name, await check()] as const;
				} catch {
					return [name, false] as const;
				}
			})
		);
		for (const [name, ok] of results) {
			body[name] = ok ? 'ok' : 'error';
			if (!ok) healthy = false;
		}
		if (!healthy) body.status = 'error';
		const json = JSON.stringify(body) + '\n';
		res.writeHead(healthy ? 200 : 503, {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': 'no-store',
			'content-length': Buffer.byteLength(json)
		});
		res.end(req.method === 'HEAD' ? undefined : json);
	}

	const server = createServer((req, res) => {
		for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
			res.setHeader(name, value);
		}
		const path = pathOf(req);
		if (path === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
			void health(req, res);
			return;
		}
		handler(req, res);
	});

	async function close(): Promise<void> {
		closing = true;
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				server.closeAllConnections();
			}, shutdownTimeoutMs);
			timer.unref();
			server.close((error) => {
				clearTimeout(timer);
				if (error) reject(error);
				else resolve();
			});
			server.closeIdleConnections();
		});
	}

	return { server, close };
}
