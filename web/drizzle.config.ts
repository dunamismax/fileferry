import { defineConfig } from 'drizzle-kit';

// `drizzle-kit generate` creates SQL migrations in ./drizzle from schema.ts.
// Migrations are applied by `pnpm db:migrate` or `node build/migrate.js`.
export default defineConfig({
	dialect: 'postgresql',
	schema: './src/lib/server/db/schema.ts',
	out: './drizzle',
	strict: true,
	verbose: true
});
