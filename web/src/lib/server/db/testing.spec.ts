import { describe, expect, it } from 'vitest';
import {
	checkTestDatabaseUrl,
	databaseName,
	retryRefused,
	runDatabases,
	runOfDatabase,
	testDatabaseUrl,
	withDatabaseName,
	workerDatabaseName
} from './testing.ts';

describe('test database guards', () => {
	it('requires test in database name', () => {
		expect(checkTestDatabaseUrl('postgresql://localhost:5432/fileferry_test')).toBe(
			'postgresql://localhost:5432/fileferry_test'
		);
		expect(() => checkTestDatabaseUrl('postgresql://localhost:5432/fileferry')).toThrow(
			/must contain 'test'/
		);
	});

	it('skips locally when unset and throws in CI', () => {
		expect(testDatabaseUrl({})).toBeUndefined();
		expect(() => testDatabaseUrl({ CI: 'true' })).toThrow('FILEFERRY_TEST_DATABASE_URL');
		expect(
			testDatabaseUrl({
				CI: 'true',
				FILEFERRY_TEST_DATABASE_URL: 'postgresql://localhost:5432/fileferry_test'
			})
		).toBe('postgresql://localhost:5432/fileferry_test');
	});

	it('derives run and worker clone names deterministically', () => {
		const base = 'postgresql://localhost:5432/fileferry_test';
		const run = runDatabases(base, 4242);
		expect(databaseName(base)).toBe('fileferry_test');
		expect(run.template).toBe('fileferry_test_r4242_template');
		expect(workerDatabaseName(run, 2)).toBe('fileferry_test_r4242_w2');
		expect(runOfDatabase(base, 'fileferry_test_r4242_w2')).toBe(4242);
		expect(runOfDatabase(base, 'fileferry_test')).toBeNull();
		expect(withDatabaseName(base, 'other_test')).toBe('postgresql://localhost:5432/other_test');
	});

	it('retries SQLSTATE 42501 in retryRefused and gives up on other errors', async () => {
		let attempts = 0;
		const value = await retryRefused(
			async () => {
				attempts += 1;
				if (attempts < 3) {
					throw Object.assign(new Error('busy'), { code: '42501' });
				}
				return 'dropped';
			},
			5,
			1
		);
		expect(value).toBe('dropped');
		expect(attempts).toBe(3);

		let otherAttempts = 0;
		await expect(
			retryRefused(
				async () => {
					otherAttempts += 1;
					throw Object.assign(new Error('boom'), { code: '22000' });
				},
				5,
				1
			)
		).rejects.toThrow('boom');
		expect(otherAttempts).toBe(1);
	});
});
