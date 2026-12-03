/**
 * Read PostgreSQL timestamptz columns as exact float8 Unix epoch seconds so
 * PostgreSQL microsecond precision survives into JavaScript and JSON.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

export function epochOf(column: PgColumn): SQL<number> {
	return sql<number>`extract(epoch from ${column})::float8`;
}
