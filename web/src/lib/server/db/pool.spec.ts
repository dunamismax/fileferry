import { describe, expect, it } from 'vitest';
import { createPool, databaseUrl, lostConnection } from './pool.ts';

describe('pool helpers', () => {
	it('logs only error codes on lost connections, never URLs or raw messages', () => {
		const secret = 'postgresql://user:supersecret@db.internal:5432/fileferry';
		const err = Object.assign(new Error(`fatal on ${secret}`), { code: '57P01' });
		const line = lostConnection(err);
		expect(line).toContain('57P01');
		expect(line).not.toContain('supersecret');
		expect(line).not.toContain('db.internal');

		expect(lostConnection(new Error(secret))).toContain('no code');
		expect(lostConnection(new Error(secret))).not.toContain('supersecret');
		expect(lostConnection({ code: 'bad code with spaces' })).toContain('no code');
	});

	it('attaches an error listener to pools created by createPool', async () => {
		const logged: string[] = [];
		const pool = createPool('postgresql://127.0.0.1:1/fileferry', {
			log: (msg) => logged.push(msg)
		});
		try {
			pool.emit('error', Object.assign(new Error('secret'), { code: 'ECONNRESET' }), {} as never);
			expect(logged).toHaveLength(1);
			expect(logged[0]).toContain('ECONNRESET');
			expect(logged[0]).not.toContain('secret');
		} finally {
			await pool.end();
		}
	});

	it('requires DATABASE_URL in databaseUrl()', () => {
		expect(() => databaseUrl({})).toThrow('DATABASE_URL');
		expect(databaseUrl({ DATABASE_URL: 'postgresql://localhost/fileferry' })).toBe(
			'postgresql://localhost/fileferry'
		);
	});
});
