import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultMigrationsFolder, migrate, setRole } from './migrate.ts';
import { checkDatabase, createPool } from './pool.ts';
import { execute, resetDatabase, testDatabaseUrl } from './testing.ts';

const url = testDatabaseUrl();

describe.skipIf(!url)('PostgreSQL migrations and health check', () => {
	beforeEach(async () => {
		await resetDatabase(url!);
	});

	it('keeps every generated SQL migration free of "public". prefixes', () => {
		const folder = defaultMigrationsFolder();
		const sqlFiles = readdirSync(folder).filter((file) => file.endsWith('.sql'));
		expect(sqlFiles.length).toBeGreaterThan(0);
		for (const file of sqlFiles) {
			const content = readFileSync(join(folder, file), 'utf8');
			expect(content).not.toContain('"public".');
		}
	});

	it('is idempotent and serializes concurrent migrate() calls with the advisory lock', async () => {
		const [a, b] = await Promise.all([migrate(url!), migrate(url!)]);
		const totalApplied = a.applied.length + b.applied.length;
		expect(totalApplied).toBe(1);
		expect([...a.applied, ...b.applied]).toEqual(['0000_initial']);

		const third = await migrate(url!);
		expect(third.applied).toEqual([]);
	});

	it('applies cleanly when search_path targets a non-public schema (app)', async () => {
		await execute(url!, 'CREATE SCHEMA IF NOT EXISTS app');
		const appUrl = new URL(url!);
		appUrl.searchParams.set('options', '-c search_path=app');
		const res = await migrate(appUrl.toString());
		expect(res.applied).toEqual(['0000_initial']);

		const tables = await execute(
			url!,
			`SELECT table_name FROM information_schema.tables WHERE table_schema = 'app' ORDER BY table_name`
		);
		expect(tables.rows.map((r) => r.table_name)).toEqual([
			'download_leases',
			'transfer_chunks',
			'transfers'
		]);
	});

	it('validates role names in setRole() and applies SET ROLE for current user', async () => {
		const client = new pg.Client({ connectionString: url! });
		await client.connect();
		try {
			await expect(setRole(client, 'bad; DROP TABLE transfers')).rejects.toThrow(
				'bad DB_OWNER_ROLE'
			);
			const who = await client.query<{ current_user: string }>('SELECT current_user');
			await setRole(client, who.rows[0].current_user);
			expect(who.rows[0].current_user).toMatch(/^[a-z_][a-z0-9_]*$/);
		} finally {
			await client.end();
		}
	});

	it('reports healthy when connected and unhealthy when DB is unreachable', async () => {
		const good = createPool(url!);
		const bad = createPool('postgresql://127.0.0.1:1/fileferry_test', { log: () => {} });
		try {
			expect(await checkDatabase(good)).toBe(true);
			expect(await checkDatabase(bad)).toBe(false);
		} finally {
			await good.end();
			await bad.end();
		}
	});
});
