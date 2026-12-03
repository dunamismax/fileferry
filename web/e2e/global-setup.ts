import { execSync } from 'node:child_process';
import { migrate } from '../src/lib/server/db/migrate.ts';
import { resetDatabase, testDatabaseUrl } from '../src/lib/server/db/testing.ts';

// Every browser test drives the production build served by node build/start.js.
// CI builds in its own step and can set E2E_SKIP_BUILD=1.
// When FILEFERRY_TEST_DATABASE_URL is set, reset & migrate it once before workers start.
export default async function globalSetup() {
	if (!process.env.E2E_SKIP_BUILD) {
		execSync('pnpm build', { stdio: 'inherit' });
	}
	const dbUrl = testDatabaseUrl();
	if (dbUrl) {
		await resetDatabase(dbUrl);
		await migrate(dbUrl);
	}
}
