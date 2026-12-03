/**
 * Server runtime composition: wires site config, optional PostgreSQL pool,
 * cached 2-second `/healthz` probes, rate limiters, and the `/api/*` router.
 *
 * In `candidate` mode (`FILEFERRY_CANDIDATE=1`), the runtime starts strictly
 * read-only: no reaper, no secret creation, no state mutations.
 */
import { access, constants } from 'node:fs/promises';
import type pg from 'pg';
import type { ApiError } from '../../protocol-v1.ts';
import { checkDatabase, createPool } from '../db/pool.ts';
import { RateLimiter } from './limits.ts';
import { Site } from './site.ts';

export type HealthCheck = () => Promise<boolean>;

export interface ApiRequest {
	method: string;
	path: string;
	query: URLSearchParams;
	headers: Record<string, string | string[] | undefined>;
	peer: string | undefined;
	rawBody: Buffer;
}

export interface ApiResponse {
	status: number;
	headers?: Record<string, string>;
	body: unknown;
}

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
}

export interface Runtime {
	readonly site: Site;
	readonly candidate: boolean;
	readonly ephemeralSecret: boolean;
	readonly checks: Record<string, HealthCheck>;
	readonly api: ApiRouter;
	readonly rateLimiter: RateLimiter;
	start(): Promise<void>;
	close(): Promise<void>;
}

async function checkStoragePath(dir: string | undefined, candidate: boolean): Promise<boolean> {
	if (!dir) return true;
	try {
		await access(dir, candidate ? constants.R_OK : constants.R_OK | constants.W_OK);
		return true;
	} catch {
		return false;
	}
}

export function createRuntime(
	env: Record<string, string | undefined> = process.env,
	options: RuntimeOptions = {}
): Runtime {
	const candidate = options.candidate ?? env.FILEFERRY_CANDIDATE === '1';
	const healthCacheMs = options.healthCacheMs ?? 2_000;
	const now = options.now ?? (() => Date.now());

	const site = new Site(env, { candidate });
	const pool: pg.Pool | null = env.DATABASE_URL ? createPool(env.DATABASE_URL) : null;
	const blobDir = env.FILEFERRY_BLOB_DIR || undefined;

	const checks: Record<string, HealthCheck> = {
		storage: cachedCheck(() => checkStoragePath(blobDir, candidate), healthCacheMs, now)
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
			return {
				status: 405,
				headers: { allow: 'GET, HEAD' },
				body: {
					code: 'method_not_allowed',
					message: 'Method not allowed on /api/config.'
				} satisfies ApiError
			};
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
		candidate,
		ephemeralSecret: site.ephemeralSecret,
		checks,
		api,
		rateLimiter,
		async start(): Promise<void> {
			if (candidate) return;
			// Phase 2 mounts the orphan/expiry reaper here (skipped in candidate mode).
		},
		async close(): Promise<void> {
			if (pool) await pool.end();
		}
	};
}
