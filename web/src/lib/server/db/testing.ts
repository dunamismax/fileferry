/**
 * Disposable PostgreSQL test database helpers for Vitest `*.db.spec.ts` files.
 *
 * Reads `FILEFERRY_TEST_DATABASE_URL`, requires `test` in the database name,
 * skips locally when unset, and fails loudly when `CI` is set.
 */
import pg from 'pg';

export const TEST_DATABASE_ENV = 'FILEFERRY_TEST_DATABASE_URL';

export function databaseName(url: string): string {
	return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

export function checkTestDatabaseUrl(url: string): string {
	const name = databaseName(url);
	if (!name.includes('test')) {
		throw new Error(
			`refusing to reset database ${JSON.stringify(name)}: its name must contain 'test'`
		);
	}
	return url;
}

export function testDatabaseUrl(
	env: Record<string, string | undefined> = process.env
): string | undefined {
	const url = env[TEST_DATABASE_ENV];
	if (!url) {
		if (env.CI) throw new Error(`${TEST_DATABASE_ENV} must be set in CI`);
		return undefined;
	}
	return checkTestDatabaseUrl(url);
}

export async function execute(
	url: string,
	sql: string,
	values: unknown[] = []
): Promise<pg.QueryResult> {
	const client = new pg.Client({ connectionString: url });
	await client.connect();
	try {
		return await client.query(sql, values);
	} finally {
		await client.end();
	}
}

export async function resetDatabase(url: string): Promise<void> {
	await execute(
		checkTestDatabaseUrl(url),
		'DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public'
	);
}

export function withDatabaseName(url: string, name: string): string {
	const parsed = new URL(url);
	parsed.pathname = `/${encodeURIComponent(name)}`;
	return parsed.toString();
}

export interface RunDatabases {
	base: string;
	prefix: string;
	template: string;
}

export function runDatabases(base: string, pid: number): RunDatabases {
	const prefix = `${databaseName(checkTestDatabaseUrl(base))}_r${pid}`;
	if (Buffer.byteLength(`${prefix}_template`) > 63) {
		throw new Error(`test database name is too long to number its clones: ${prefix}`);
	}
	return { base, prefix, template: `${prefix}_template` };
}

export function workerDatabaseName(run: RunDatabases, worker: string | number): string {
	return `${run.prefix}_w${worker}`;
}

export function runOfDatabase(base: string, name: string): number | null {
	const match = new RegExp(`^${databaseName(base).replace(/\W/g, '\\$&')}_r(\\d+)_`).exec(name);
	return match ? Number(match[1]) : null;
}

const DUPLICATE_DATABASE = '42P04';
const INSUFFICIENT_PRIVILEGE = '42501';

function quote(name: string): string {
	return `"${name.replace(/"/g, '""')}"`;
}

/**
 * Retries `DROP DATABASE ... WITH (FORCE)` when another role briefly holds a
 * connection (SQLSTATE `42501`), as can happen during host checks on ubuntu-vm.
 */
export async function retryRefused<T>(
	work: () => Promise<T>,
	tries = 10,
	waitMs = 500
): Promise<T> {
	for (let attempt = 1; ; attempt += 1) {
		try {
			return await work();
		} catch (error) {
			if ((error as { code?: string }).code !== INSUFFICIENT_PRIVILEGE || attempt >= tries) {
				throw error;
			}
			await new Promise((resolve) => setTimeout(resolve, waitMs));
		}
	}
}

export async function dropTestDatabase(base: string, name: string): Promise<void> {
	checkTestDatabaseUrl(withDatabaseName(base, name));
	await retryRefused(() => execute(base, `DROP DATABASE IF EXISTS ${quote(name)} WITH (FORCE)`));
}

export async function createTemplate(run: RunDatabases): Promise<string> {
	await dropTestDatabase(run.base, run.template);
	try {
		await execute(run.base, `CREATE DATABASE ${quote(run.template)}`);
	} catch (error) {
		if ((error as { code?: string }).code === INSUFFICIENT_PRIVILEGE) {
			throw new Error(
				'the test role cannot create databases: grant CREATEDB (on ubuntu-vm, rerun deploy/setup-database.sh)',
				{ cause: error }
			);
		}
		throw error;
	}
	return withDatabaseName(run.base, run.template);
}

export async function workerDatabase(run: RunDatabases, worker: string | number): Promise<string> {
	const name = workerDatabaseName(run, worker);
	const url = checkTestDatabaseUrl(withDatabaseName(run.base, name));
	try {
		await execute(run.base, `CREATE DATABASE ${quote(name)} TEMPLATE ${quote(run.template)}`);
	} catch (error) {
		if ((error as { code?: string }).code !== DUPLICATE_DATABASE) throw error;
	}
	return url;
}

export async function dropRunDatabases(
	base: string,
	run: RunDatabases | null,
	alive: (pid: number) => boolean
): Promise<string[]> {
	const result = await execute(base, 'SELECT datname FROM pg_database ORDER BY datname');
	const dropped: string[] = [];
	for (const { datname } of result.rows as { datname: string }[]) {
		const pid = runOfDatabase(base, datname);
		if (pid === null) continue;
		const ours = run !== null && datname.startsWith(`${run.prefix}_`);
		if (!ours && alive(pid)) continue;
		await dropTestDatabase(base, datname);
		dropped.push(datname);
	}
	return dropped;
}
