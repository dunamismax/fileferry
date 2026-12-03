/**
 * Per-worker setup for Vitest's `db` project: points `FILEFERRY_TEST_DATABASE_URL`
 * at this worker's own clone of the migrated template database.
 */
import { inject } from 'vitest';
import { TEST_DATABASE_ENV, workerDatabase } from './testing.ts';

const run = inject('fileferryRun');
if (run) {
	const worker = process.env.VITEST_POOL_ID ?? '1';
	process.env[TEST_DATABASE_ENV] = await workerDatabase(run, worker);
}
