import { describe, expect, it } from 'vitest';
import { RateLimiter } from './limits.ts';

describe('RateLimiter', () => {
	it('enforces window caps and resets after the window expires', () => {
		let clock = 1_000;
		const limiter = new RateLimiter({ max: 2, windowMs: 10_000, now: () => clock });

		const first = limiter.take('net-a');
		expect(first.allowed).toBe(true);
		expect(first.remaining).toBe(1);

		const second = limiter.take('net-a');
		expect(second.allowed).toBe(true);
		expect(second.remaining).toBe(0);

		const blocked = limiter.take('net-a');
		expect(blocked.allowed).toBe(false);
		expect(blocked.remaining).toBe(0);
		expect(blocked.retryAfterSeconds).toBe(10);

		clock += 10_000;
		const afterReset = limiter.take('net-a');
		expect(afterReset.allowed).toBe(true);
		expect(afterReset.remaining).toBe(1);
	});

	it('bounds memory via delete-before-set LRU eviction', () => {
		let clock = 0;
		const limiter = new RateLimiter({ max: 2, windowMs: 60_000, maxKeys: 3, now: () => clock });

		limiter.take('k1');
		limiter.take('k2');
		limiter.take('k3');
		expect(limiter.size).toBe(3);

		// Touch k1 so delete-before-set moves it to newest; k2 becomes oldest.
		limiter.take('k1');
		expect(limiter.take('k1').allowed).toBe(false);

		// Inserting k4 must evict k2 (oldest), keeping k1's exhausted state intact.
		limiter.take('k4');
		expect(limiter.size).toBe(3);
		expect(limiter.take('k1').allowed).toBe(false);

		// k2 was evicted, so it starts fresh with full quota.
		const k2Fresh = limiter.take('k2');
		expect(k2Fresh.allowed).toBe(true);
		expect(k2Fresh.remaining).toBe(1);

		clock += 60_001;
		limiter.take('k5');
		expect(limiter.size).toBe(1);
	});
});
