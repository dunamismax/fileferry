// Node HTTP adapter for `/api/*` mounted ahead of SvelteKit in `server/app.ts`.
// Enforces the 64 KiB JSON body cap, strict Origin checks on unsafe methods,
// per-network rate limiting, and uniform JSON error envelopes.

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ApiError } from '../src/lib/protocol-v1.ts';
import type { RateLimiter } from '../src/lib/server/api/limits.ts';
import { originAllowed } from '../src/lib/server/api/origin.ts';
import type { ApiRouter } from '../src/lib/server/api/runtime.ts';
import type { Site } from '../src/lib/server/api/site.ts';

/** Default JSON body size limit for `/api/*` endpoints (AGENTS.md §11). */
export const MAX_JSON_BODY_BYTES = 64 * 1024;

export interface ApiHandlerOptions {
	router: ApiRouter;
	site: Site;
	rateLimiter?: RateLimiter;
	maxBodyBytes?: number;
}

export type ApiHttpHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

function sendJson(
	req: IncomingMessage,
	res: ServerResponse,
	status: number,
	body: unknown,
	extraHeaders: Record<string, string> = {}
): void {
	const text = JSON.stringify(body) + '\n';
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'cache-control': 'no-store',
		'content-length': String(Buffer.byteLength(text)),
		...extraHeaders
	});
	res.end(req.method === 'HEAD' ? undefined : text);
}

class PayloadTooLargeError extends Error {
	constructor() {
		super('Payload too large');
		this.name = 'PayloadTooLargeError';
	}
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
	const declared = req.headers['content-length'];
	if (declared) {
		const len = Number(declared);
		if (Number.isFinite(len) && len > maxBytes) {
			throw new PayloadTooLargeError();
		}
	}

	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.byteLength;
		if (total > maxBytes) {
			throw new PayloadTooLargeError();
		}
		chunks.push(buf);
	}
	return chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks, total);
}

function headerString(value: string | string[] | undefined): string | undefined {
	if (Array.isArray(value)) return value[0];
	return value;
}

export function createApiHttpHandler({
	router,
	site,
	rateLimiter,
	maxBodyBytes = MAX_JSON_BODY_BYTES
}: ApiHandlerOptions): ApiHttpHandler {
	return async (req, res) => {
		const method = (req.method ?? 'GET').toUpperCase();
		const url = new URL(req.url ?? '/api', 'http://localhost');
		const peer = req.socket.remoteAddress;

		// Enforce strict Origin/CSRF checks on unsafe browser methods.
		const allowed = originAllowed({
			method,
			originHeader: headerString(req.headers.origin),
			hostHeader: headerString(req.headers.host),
			secFetchSite: headerString(req.headers['sec-fetch-site']),
			hasCookie: Boolean(req.headers.cookie),
			publicOrigin: site.publicOrigin,
			allowedOrigins: site.allowedOrigins
		});
		if (!allowed) {
			sendJson(req, res, 403, {
				code: 'forbidden',
				message: 'Cross-origin request rejected.'
			} satisfies ApiError);
			return;
		}

		// Per-network rate limiting keyed by hashed IPv4 or IPv6 /64 prefix.
		if (rateLimiter) {
			const netHash = site.network(peer, req.headers['x-forwarded-for']);
			const limit = rateLimiter.take(netHash);
			if (!limit.allowed) {
				sendJson(
					req,
					res,
					429,
					{
						code: 'rate_limited',
						message: 'Too many requests; please retry shortly.'
					} satisfies ApiError,
					{ 'retry-after': String(limit.retryAfterSeconds) }
				);
				return;
			}
		}

		let rawBody: Buffer = Buffer.alloc(0);
		if (method !== 'GET' && method !== 'HEAD') {
			try {
				rawBody = await readBody(req, maxBodyBytes);
			} catch (error) {
				if (error instanceof PayloadTooLargeError) {
					sendJson(req, res, 413, {
						code: 'payload_too_large',
						message: `Request body exceeds ${maxBodyBytes} bytes.`
					} satisfies ApiError);
					return;
				}
				sendJson(req, res, 400, {
					code: 'bad_request',
					message: 'Failed to read request body.'
				} satisfies ApiError);
				return;
			}
		}

		try {
			const result = await router({
				method,
				path: url.pathname,
				query: url.searchParams,
				headers: req.headers,
				peer,
				rawBody
			});
			sendJson(req, res, result.status, result.body, result.headers);
		} catch (error) {
			const name = error instanceof Error ? error.name : 'Error';
			console.error(`API handler error (${name})`);
			sendJson(req, res, 500, {
				code: 'internal_error',
				message: 'Internal server error.'
			} satisfies ApiError);
		}
	};
}
