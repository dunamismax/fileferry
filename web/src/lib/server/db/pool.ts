/**
 * PostgreSQL pool factory using node-postgres (`pg`) and Drizzle ORM.
 *
 * Every pool attaches an `error` listener logging only the error code so idle
 * connection resets never crash the server or leak connection strings.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

export { schema };

export const POOL_SIZE = 10;

export interface PoolOptions {
	max?: number;
	log?: (message: string) => void;
}

/** Log only the error code on lost idle connections, never raw messages or URLs. */
export function lostConnection(error: unknown): string {
	const code = (error as { code?: unknown } | null)?.code;
	const known = typeof code === 'string' && /^[A-Z0-9_]{1,40}$/i.test(code) ? code : 'no code';
	return `Database connection lost (${known}); pool will reconnect on next query`;
}

export function createPool(url: string, options: PoolOptions = {}): pg.Pool {
	const pool = new pg.Pool({
		connectionString: url,
		max: options.max ?? POOL_SIZE,
		idleTimeoutMillis: 30_000,
		connectionTimeoutMillis: 5_000,
		application_name: 'fileferry-web'
	});
	const log = options.log ?? ((message: string) => console.error(message));
	pool.on('error', (error) => log(lostConnection(error)));
	return pool;
}

export function createDatabase(client: pg.Pool | pg.Client) {
	return drizzle({ client, schema });
}

export type Database = ReturnType<typeof createDatabase>;

export function databaseUrl(env: Record<string, string | undefined> = process.env): string {
	const url = env.DATABASE_URL;
	if (!url) {
		throw new Error(
			'set DATABASE_URL to a PostgreSQL URL, such as postgresql://localhost/fileferry'
		);
	}
	return url;
}

/** Probe database connectivity for /healthz. Never throws; resolves false on error. */
export async function checkDatabase(pool: pg.Pool): Promise<boolean> {
	try {
		await pool.query('SELECT 1');
		return true;
	} catch {
		return false;
	}
}
