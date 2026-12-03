/**
 * Server runtime composition: wires site config, pluggable BlobStore, optional
 * PostgreSQL pool, TransferService, cached 2-second `/healthz` probes, rate
 * limiters, and the `/api/*` router.
 *
 * In `candidate` mode (`FILEFERRY_CANDIDATE=1`), the runtime starts strictly
 * read-only: no reaper, no secret creation, no state mutations.
 */
import type { Readable } from 'node:stream';
import type pg from 'pg';
import type { ApiError } from '../../protocol-v1.ts';
import { checkDatabase, createPool } from '../db/pool.ts';
import { createBlobStore, type BlobStore } from '../storage/index.ts';
import { TransferReaper } from '../transfers/reaper.ts';
import { TransferService, type ServiceResult } from '../transfers/service.ts';
import { createLayeredRateLimiters, RateLimiter, type LayeredRateLimiters } from './limits.ts';
import {
	CompleteTransferRequestSchema,
	ConfirmChunkRequestSchema,
	CreateTransferRequestSchema
} from './protocol.ts';
import { Site } from './site.ts';
import { validate } from './validate.ts';

export type HealthCheck = () => Promise<boolean>;

export interface ApiRequest {
	method: string;
	path: string;
	query: URLSearchParams;
	headers: Record<string, string | string[] | undefined>;
	peer: string | undefined;
	rawBody: Buffer;
}

export interface ApiJsonResponse {
	kind?: 'json';
	status: number;
	headers?: Record<string, string>;
	body: unknown;
}

export interface ApiStreamResponse {
	kind: 'stream';
	status: number;
	headers?: Record<string, string>;
	stream: Readable;
	contentLength: number;
}

export type ApiResponse = ApiJsonResponse | ApiStreamResponse;

export type ApiRouter = (req: ApiRequest) => Promise<ApiResponse>;

/**
 * Cache a readiness check result for `ttlMs` (default 2 seconds) and coalesce
 * concurrent callers onto one in-flight probe so `/healthz` polls cannot load PostgreSQL.
 */
export function cachedCheck(
	check: HealthCheck,
	ttlMs = 2_000,
	now: () => number = () => Date.now()
): HealthCheck {
	let cachedAt = -Infinity;
	let cachedValue = false;
	let inflight: Promise<boolean> | null = null;

	return async () => {
		const ts = now();
		if (ts - cachedAt < ttlMs) {
			return cachedValue;
		}
		if (inflight) return inflight;
		inflight = (async () => {
			try {
				const ok = await check();
				cachedValue = ok;
				cachedAt = now();
				return ok;
			} catch {
				cachedValue = false;
				cachedAt = now();
				return false;
			} finally {
				inflight = null;
			}
		})();
		return inflight;
	};
}

export interface RuntimeOptions {
	candidate?: boolean;
	healthCacheMs?: number;
	now?: () => number;
	blobStore?: BlobStore;
}

export interface Runtime {
	readonly site: Site;
	readonly blobStore: BlobStore;
	readonly transfers: TransferService | null;
	readonly reaper: TransferReaper | null;
	readonly candidate: boolean;
	readonly ephemeralSecret: boolean;
	readonly checks: Record<string, HealthCheck>;
	readonly api: ApiRouter;
	readonly rateLimiter: RateLimiter;
	readonly layeredLimiters: LayeredRateLimiters;
	start(): Promise<void>;
	close(): Promise<void>;
}

function headerValue(
	headers: Record<string, string | string[] | undefined>,
	name: string
): string | undefined {
	const raw = headers[name] ?? headers[name.toLowerCase()];
	return Array.isArray(raw) ? raw[0] : raw;
}

function parseJsonBody(
	rawBody: Buffer
): { ok: true; value: unknown } | { ok: false; res: ApiJsonResponse } {
	if (rawBody.byteLength === 0) {
		return {
			ok: false,
			res: {
				status: 400,
				body: { code: 'bad_request', message: 'Expected JSON request body.' } satisfies ApiError
			}
		};
	}
	try {
		return { ok: true, value: JSON.parse(rawBody.toString('utf8')) };
	} catch {
		return {
			ok: false,
			res: {
				status: 400,
				body: { code: 'bad_request', message: 'Malformed JSON request body.' } satisfies ApiError
			}
		};
	}
}

function fromServiceResult<T>(result: ServiceResult<T>): ApiJsonResponse {
	if (result.ok) {
		return { status: result.status, headers: result.headers, body: result.body };
	}
	return { status: result.status, headers: result.headers, body: result.error };
}

function methodNotAllowed(allow: string, path: string): ApiJsonResponse {
	return {
		status: 405,
		headers: { allow },
		body: {
			code: 'method_not_allowed',
			message: `Method not allowed on ${path}.`
		} satisfies ApiError
	};
}

const TRANSFER_ID_SEGMENT = /^\/api\/transfers\/([A-Za-z0-9_-]{1,128})$/;
const TRANSFER_ACTION_SEGMENT =
	/^\/api\/transfers\/([A-Za-z0-9_-]{1,128})\/(status|complete|meta|claim|ack)$/;
const TRANSFER_CHUNK_SEGMENT = /^\/api\/transfers\/([A-Za-z0-9_-]{1,128})\/chunks\/(\d+)$/;
const TRANSFER_CHUNK_ACTION_SEGMENT =
	/^\/api\/transfers\/([A-Za-z0-9_-]{1,128})\/chunks\/(\d+)\/(confirm|presign|download-url)$/;

export function createRuntime(
	env: Record<string, string | undefined> = process.env,
	options: RuntimeOptions = {}
): Runtime {
	const candidate = options.candidate ?? env.FILEFERRY_CANDIDATE === '1';
	const healthCacheMs = options.healthCacheMs ?? 2_000;
	const now = options.now ?? (() => Date.now());

	const site = new Site(env, { candidate });
	const pool: pg.Pool | null = env.DATABASE_URL ? createPool(env.DATABASE_URL) : null;
	const blobStore = options.blobStore ?? createBlobStore(env);
	const transferService = pool
		? new TransferService({ pool, blobStore, site, now: () => new Date(now()) })
		: null;
	const reaper =
		pool && !candidate
			? new TransferReaper({ pool, blobStore, candidate, now: () => new Date(now()) })
			: null;

	const checks: Record<string, HealthCheck> = {
		storage: cachedCheck(() => blobStore.healthCheck({ readonly: candidate }), healthCacheMs, now)
	};
	if (pool) {
		checks.database = cachedCheck(() => checkDatabase(pool), healthCacheMs, now);
	}

	const rateLimitMax = Number(env.FILEFERRY_RATE_LIMIT_MAX ?? 120);
	const rateLimitWindowMs = Number(env.FILEFERRY_RATE_LIMIT_WINDOW_MS ?? 60_000);
	const rateLimiter = new RateLimiter({
		max: Number.isFinite(rateLimitMax) && rateLimitMax > 0 ? rateLimitMax : 120,
		windowMs:
			Number.isFinite(rateLimitWindowMs) && rateLimitWindowMs > 0 ? rateLimitWindowMs : 60_000,
		now
	});
	const layeredLimiters = createLayeredRateLimiters(env, now);

	function checkLayerLimit(limiter: RateLimiter, networkHash: string): ApiJsonResponse | null {
		const res = limiter.take(networkHash);
		if (res.allowed) return null;
		return {
			status: 429,
			headers: { 'retry-after': String(res.retryAfterSeconds) },
			body: {
				code: 'rate_limited',
				message: 'Too many requests for this action; please retry shortly.'
			} satisfies ApiError
		};
	}

	const api: ApiRouter = async (req): Promise<ApiResponse> => {
		const method = req.method.toUpperCase();
		if (candidate && method !== 'GET' && method !== 'HEAD') {
			return {
				status: 503,
				body: {
					code: 'candidate_readonly',
					message: 'Release candidate server does not accept mutations.'
				} satisfies ApiError
			};
		}

		if (req.path === '/api/config') {
			if (method === 'GET' || method === 'HEAD') {
				return {
					status: 200,
					headers: { 'cache-control': 'no-store' },
					body: site.config()
				};
			}
			return methodNotAllowed('GET, HEAD', '/api/config');
		}

		if (req.path === '/api/transfers' || req.path.startsWith('/api/transfers/')) {
			if (!transferService) {
				return {
					status: 503,
					body: {
						code: 'internal_error',
						message: 'Transfer storage database is not configured.'
					} satisfies ApiError
				};
			}

			// POST /api/transfers
			if (req.path === '/api/transfers') {
				if (method !== 'POST') {
					return methodNotAllowed('POST', '/api/transfers');
				}
				const networkHash = site.network(req.peer, req.headers['x-forwarded-for']);
				const limited = checkLayerLimit(layeredLimiters.create, networkHash);
				if (limited) return limited;
				const json = parseJsonBody(req.rawBody);
				if (!json.ok) return json.res;
				const parsed = validate(CreateTransferRequestSchema, json.value);
				if (!parsed.ok) return { status: parsed.status, body: parsed.error };
				return fromServiceResult(
					await transferService.createTransfer(parsed.data, { networkHash })
				);
			}

			// DELETE /api/transfers/:id
			const idMatch = TRANSFER_ID_SEGMENT.exec(req.path);
			if (idMatch) {
				const transferId = idMatch[1]!;
				if (method !== 'DELETE') {
					return methodNotAllowed('DELETE', req.path);
				}
				const ownerToken = headerValue(req.headers, 'x-fileferry-owner');
				return fromServiceResult(await transferService.burnTransfer(transferId, ownerToken));
			}

			// GET /status, POST /complete, GET /meta
			const actionMatch = TRANSFER_ACTION_SEGMENT.exec(req.path);
			if (actionMatch) {
				const transferId = actionMatch[1]!;
				const action = actionMatch[2]!;
				if (action === 'status') {
					if (method !== 'GET' && method !== 'HEAD') {
						return methodNotAllowed('GET, HEAD', req.path);
					}
					const ownerToken = headerValue(req.headers, 'x-fileferry-owner');
					return fromServiceResult(await transferService.getStatus(transferId, ownerToken));
				}
				if (action === 'complete') {
					if (method !== 'POST') {
						return methodNotAllowed('POST', req.path);
					}
					const json = parseJsonBody(req.rawBody);
					if (!json.ok) return json.res;
					const parsed = validate(CompleteTransferRequestSchema, json.value);
					if (!parsed.ok) return { status: parsed.status, body: parsed.error };
					const ownerToken = headerValue(req.headers, 'x-fileferry-owner');
					return fromServiceResult(
						await transferService.completeTransfer(transferId, ownerToken, parsed.data)
					);
				}
				if (action === 'meta') {
					if (method !== 'GET' && method !== 'HEAD') {
						return methodNotAllowed('GET, HEAD', req.path);
					}
					const networkHash = site.network(req.peer, req.headers['x-forwarded-for']);
					const limited = checkLayerLimit(layeredLimiters.auth, networkHash);
					if (limited) return limited;
					const authHeader = headerValue(req.headers, 'x-fileferry-auth');
					return fromServiceResult(await transferService.getMeta(transferId, authHeader));
				}
				if (action === 'claim') {
					if (method !== 'POST') {
						return methodNotAllowed('POST', req.path);
					}
					const networkHash = site.network(req.peer, req.headers['x-forwarded-for']);
					const limited = checkLayerLimit(layeredLimiters.claim, networkHash);
					if (limited) return limited;
					const authHeader = headerValue(req.headers, 'x-fileferry-auth');
					return fromServiceResult(await transferService.claimTransfer(transferId, authHeader));
				}
				if (action === 'ack') {
					if (method !== 'POST') {
						return methodNotAllowed('POST', req.path);
					}
					const leaseHeader = headerValue(req.headers, 'x-fileferry-lease');
					return fromServiceResult(await transferService.ackTransfer(transferId, leaseHeader));
				}
			}

			// PUT /api/transfers/:id/chunks/:index (upload) & GET/HEAD (stream download)
			const chunkMatch = TRANSFER_CHUNK_SEGMENT.exec(req.path);
			if (chunkMatch) {
				const transferId = chunkMatch[1]!;
				const chunkIndex = Number(chunkMatch[2]!);
				if (method === 'PUT') {
					const networkHash = site.network(req.peer, req.headers['x-forwarded-for']);
					const limited = checkLayerLimit(layeredLimiters.chunks, networkHash);
					if (limited) return limited;
					const ownerToken = headerValue(req.headers, 'x-fileferry-owner');
					return fromServiceResult(
						await transferService.uploadChunk(transferId, chunkIndex, ownerToken, req.rawBody)
					);
				}
				if (method === 'GET' || method === 'HEAD') {
					const networkHash = site.network(req.peer, req.headers['x-forwarded-for']);
					const limited = checkLayerLimit(layeredLimiters.chunks, networkHash);
					if (limited) return limited;
					const leaseHeader = headerValue(req.headers, 'x-fileferry-lease');
					const streamResult = await transferService.getChunkStream(
						transferId,
						chunkIndex,
						leaseHeader
					);
					if (!streamResult.ok) {
						return {
							status: streamResult.status,
							headers: streamResult.headers,
							body: streamResult.error
						};
					}
					return {
						kind: 'stream',
						status: streamResult.status,
						headers: streamResult.headers,
						stream: streamResult.stream,
						contentLength: streamResult.contentLength
					};
				}
				return methodNotAllowed('GET, HEAD, PUT', req.path);
			}

			// POST /api/transfers/:id/chunks/:index/(confirm|presign|download-url)
			const chunkActionMatch = TRANSFER_CHUNK_ACTION_SEGMENT.exec(req.path);
			if (chunkActionMatch) {
				const transferId = chunkActionMatch[1]!;
				const chunkIndex = Number(chunkActionMatch[2]!);
				const chunkAction = chunkActionMatch[3]!;
				if (method !== 'POST') {
					return methodNotAllowed('POST', req.path);
				}
				const networkHash = site.network(req.peer, req.headers['x-forwarded-for']);
				const limited = checkLayerLimit(layeredLimiters.chunks, networkHash);
				if (limited) return limited;
				if (chunkAction === 'download-url') {
					const leaseHeader = headerValue(req.headers, 'x-fileferry-lease');
					return fromServiceResult(
						await transferService.presignDownloadChunk(transferId, chunkIndex, leaseHeader)
					);
				}
				const ownerToken = headerValue(req.headers, 'x-fileferry-owner');
				if (chunkAction === 'presign') {
					return fromServiceResult(
						await transferService.presignUploadChunk(transferId, chunkIndex, ownerToken)
					);
				}
				const json = parseJsonBody(req.rawBody);
				if (!json.ok) return json.res;
				const parsed = validate(ConfirmChunkRequestSchema, json.value);
				if (!parsed.ok) return { status: parsed.status, body: parsed.error };
				return fromServiceResult(
					await transferService.confirmChunk(transferId, chunkIndex, ownerToken, parsed.data)
				);
			}
		}

		return {
			status: 404,
			body: {
				code: 'not_found',
				message: `Unknown API route: ${req.path}`
			} satisfies ApiError
		};
	};

	return {
		site,
		blobStore,
		transfers: transferService,
		reaper,
		candidate,
		ephemeralSecret: site.ephemeralSecret,
		checks,
		api,
		rateLimiter,
		layeredLimiters,
		async start(): Promise<void> {
			if (candidate) return;
			if (reaper) await reaper.start();
		},
		async close(): Promise<void> {
			if (reaper) reaper.stop();
			if (pool) await pool.end();
		}
	};
}
