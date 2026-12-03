/**
 * CLI entry point bundled into `build/migrate.js` (`pnpm db:migrate` or
 * `node build/migrate.js` with zero `node_modules`).
 *
 * Environment:
 *   DATABASE_URL           PostgreSQL connection string (required)
 *   DB_OWNER_ROLE          optional role for `SET ROLE` (ubuntu-vm)
 *   FILEFERRY_MIGRATIONS   optional path override to drizzle/ folder
 */
import { migrate } from '../src/lib/server/db/migrate.ts';
import { databaseUrl } from '../src/lib/server/db/pool.ts';

const url = databaseUrl(process.env);
const role = process.env.DB_OWNER_ROLE || undefined;
const folder = process.env.FILEFERRY_MIGRATIONS || undefined;

const result = await migrate(url, { role, folder });
if (result.applied.length === 0) {
	console.log('Database is up to date (0 migrations applied).');
} else {
	console.log(`Applied ${result.applied.length} migration(s): ${result.applied.join(', ')}`);
}
