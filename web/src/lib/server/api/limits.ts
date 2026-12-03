/**
 * Bounded in-memory fixed-window rate limiter with delete-before-set LRU/expiry pruning.
 *
 * Deleting before setting refreshes insertion order in JS Map so eviction drops
 * the oldest entry in O(1) time without unbounded memory growth under floods.
 */

export interface RateLimitOptions {
	/** Maximum requests permitted within `windowMs`. */
	max: number;
	/** Window duration in milliseconds. */
	windowMs: number;
	/** Hard upper bound on distinct tracked keys (default 10,000). */
	maxKeys?: number;
	/** Injectable clock for deterministic tests. */
	now?: () => number;
}

export interface RateLimitResult {
	allowed: boolean;
	remaining: number;
	resetAtMs: number;
	retryAfterSeconds: number;
}

interface Bucket {
	count: number;
	resetAtMs: number;
}

export class RateLimiter {
	readonly #max: number;
	readonly #windowMs: number;
	readonly #maxKeys: number;
	readonly #now: () => number;
	readonly #buckets = new Map<string, Bucket>();

	constructor({ max, windowMs, maxKeys = 10_000, now = () => Date.now() }: RateLimitOptions) {
		if (max <= 0 || windowMs <= 0 || maxKeys <= 0) {
			throw new RangeError('RateLimiter max, windowMs, and maxKeys must be positive');
		}
		this.#max = max;
		this.#windowMs = windowMs;
		this.#maxKeys = maxKeys;
		this.#now = now;
	}

	/** Current number of tracked buckets (useful for tests and diagnostics). */
	get size(): number {
		return this.#buckets.size;
	}

	/** Consume one unit for `key` and return whether the request is permitted. */
	take(key: string): RateLimitResult {
		const now = this.#now();
		this.#pruneExpired(now);

		const existing = this.#buckets.get(key);
		let bucket: Bucket;
		if (!existing || existing.resetAtMs <= now) {
			bucket = { count: 0, resetAtMs: now + this.#windowMs };
		} else {
			bucket = existing;
		}

		// Delete-before-set moves `key` to the newest position in Map iteration order.
		this.#buckets.delete(key);
		if (this.#buckets.size >= this.#maxKeys) {
			const oldest = this.#buckets.keys().next().value;
			if (oldest !== undefined) this.#buckets.delete(oldest);
		}

		if (bucket.count >= this.#max) {
			this.#buckets.set(key, bucket);
			return {
				allowed: false,
				remaining: 0,
				resetAtMs: bucket.resetAtMs,
				retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000))
			};
		}

		bucket.count += 1;
		this.#buckets.set(key, bucket);
		return {
			allowed: true,
			remaining: Math.max(0, this.#max - bucket.count),
			resetAtMs: bucket.resetAtMs,
			retryAfterSeconds: 0
		};
	}

	/** Remove a bounded batch of expired buckets from the front of the Map. */
	#pruneExpired(now: number): void {
		let checked = 0;
		for (const [key, bucket] of this.#buckets) {
			if (bucket.resetAtMs <= now) {
				this.#buckets.delete(key);
			} else if (checked >= 16) {
				break;
			}
			checked += 1;
		}
	}
}

export interface LayeredRateLimiters {
	/** Transfer creation (`POST /api/transfers`). */
	readonly create: RateLimiter;
	/** Chunk upload/confirm/presign/download (`PUT/GET /api/transfers/:id/chunks/:index`). */
	readonly chunks: RateLimiter;
	/** `K_auth` metadata checks (`GET /api/transfers/:id/meta`). */
	readonly auth: RateLimiter;
	/** Atomic download lease claims (`POST /api/transfers/:id/claim`). */
	readonly claim: RateLimiter;
}

function envPositiveInt(
	env: Record<string, string | undefined>,
	key: string,
	fallback: number
): number {
	const raw = env[key];
	if (!raw) return fallback;
	const n = Number(raw);
	return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export function createLayeredRateLimiters(
	env: Record<string, string | undefined> = process.env,
	now: () => number = () => Date.now()
): LayeredRateLimiters {
	return {
		create: new RateLimiter({
			max: envPositiveInt(env, 'FILEFERRY_RL_CREATE_MAX', 20),
			windowMs: envPositiveInt(env, 'FILEFERRY_RL_CREATE_WINDOW_MS', 3_600_000),
			now
		}),
		chunks: new RateLimiter({
			max: envPositiveInt(env, 'FILEFERRY_RL_CHUNK_MAX', 600),
			windowMs: envPositiveInt(env, 'FILEFERRY_RL_CHUNK_WINDOW_MS', 60_000),
			now
		}),
		auth: new RateLimiter({
			max: envPositiveInt(env, 'FILEFERRY_RL_AUTH_MAX', 30),
			windowMs: envPositiveInt(env, 'FILEFERRY_RL_AUTH_WINDOW_MS', 60_000),
			now
		}),
		claim: new RateLimiter({
			max: envPositiveInt(env, 'FILEFERRY_RL_CLAIM_MAX', 20),
			windowMs: envPositiveInt(env, 'FILEFERRY_RL_CLAIM_WINDOW_MS', 60_000),
			now
		})
	};
}
