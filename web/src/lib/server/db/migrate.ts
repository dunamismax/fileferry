/**
 * Forward-only Drizzle SQL migrator with PostgreSQL advisory locking and
 * optional `SET ROLE` (for ubuntu-vm's `fileferry_migration` -> `fileferry_owner`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate as drizzleMigrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

export const JOURNAL_SCHEMA = 'drizzle';
export const JOURNAL_TABLE = '__drizzle_migrations';

/** Held while migrating so concurrent deploys serialize cleanly ("FFdb"). */
export const ADVISORY_LOCK = 0x46466462;

const ROLE_NAME = /^[a-z_][a-z0-9_]*$/;

/** Resolve the bundled or source `drizzle/` folder cleanly from either `src/` or `build/migrate.js`. */
export function defaultMigrationsFolder(): string {
	const here = fileURLToPath(new URL('.', import.meta.url));
	const candidates = [
		resolve(here, '..', 'drizzle'),
		resolve(here, '..', '..', '..', '..', 'drizzle'),
		resolve(process.cwd(), 'drizzle')
	];
	for (const candidate of candidates) {
		if (existsSync(join(candidate, 'meta', '_journal.json'))) return candidate;
	}
	return candidates[0];
}

export interface MigrateOptions {
	/** Role to `SET ROLE` to before running DDL (e.g. `fileferry_owner`). */
	role?: string;
	/** Path to the migrations folder; defaults to the repo/release `drizzle/` folder. */
	folder?: string;
}

export interface MigrateResult {
	/** Migration tags applied during this run, oldest first. */
	applied: string[];
}

interface JournalEntry {
	tag: string;
	when: number;
}

function journalEntries(folder: string): JournalEntry[] {
	const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
		entries: JournalEntry[];
	};
	return journal.entries;
}

async function lastApplied(client: pg.Client): Promise<number | null> {
	const table = await client.query<{ t: string | null }>('SELECT to_regclass($1) AS t', [
		`${JOURNAL_SCHEMA}.${JOURNAL_TABLE}`
	]);
	if (table.rows[0].t === null) return null;
	const result = await client.query<{ last: string | null }>(
		`SELECT max(created_at) AS last FROM "${JOURNAL_SCHEMA}"."${JOURNAL_TABLE}"`
	);
	const last = result.rows[0].last;
	return last === null ? null : Number(last);
}

export async function setRole(client: pg.Client, role: string): Promise<void> {
	if (!ROLE_NAME.test(role)) {
		throw new Error(`bad DB_OWNER_ROLE: ${JSON.stringify(role)}`);
	}
	await client.query(`SET ROLE "${role}"`);
}

export async function migrate(url: string, options: MigrateOptions = {}): Promise<MigrateResult> {
	const folder = options.folder ?? defaultMigrationsFolder();
	const client = new pg.Client({ connectionString: url, application_name: 'fileferry-migrate' });
	await client.connect();
	try {
		if (options.role) await setRole(client, options.role);
		await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK]);
		try {
			const before = await lastApplied(client);
			await drizzleMigrate(drizzle({ client }), {
				migrationsFolder: folder,
				migrationsSchema: JOURNAL_SCHEMA,
				migrationsTable: JOURNAL_TABLE
			});
			const applied = journalEntries(folder)
				.filter((entry) => before === null || entry.when > before)
				.map((entry) => entry.tag);
			return { applied };
		} finally {
			await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK]);
		}
	} finally {
		await client.end();
	}
}
