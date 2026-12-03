import { execSync } from 'node:child_process';
import { migrate } from '../src/lib/server/db/migrate.ts';
import {
	checkTestDatabaseUrl,
	resetDatabase,
	TEST_DATABASE_ENV
} from '../src/lib/server/db/testing.ts';

// Every browser test drives the production build served by node build/start.js.
// CI builds in its own step and can set E2E_SKIP_BUILD=1.
// When FILEFERRY_TEST_DATABASE_URL is set (e.g. e2e job), reset & migrate it once;
// suites that do not need Postgres (crypto, visual) omit the env var cleanly even in CI.
export default async function globalSetup() {
	if (!process.env.E2E_SKIP_BUILD) {
		execSync('pnpm build', { stdio: 'inherit' });
	}
	const rawDbUrl = process.env[TEST_DATABASE_ENV];
	if (rawDbUrl) {
		const dbUrl = checkTestDatabaseUrl(rawDbUrl);
		await resetDatabase(dbUrl);
		await migrate(dbUrl);
	}
}
