/**
 * Drizzle PostgreSQL 18 schema for FileFerry.
 *
 * Table names stay unqualified so PostgreSQL's `search_path` (`app` on ubuntu-vm,
 * `public` in local/Docker/test DBs) routes them identically everywhere.
 *
 * Zero-knowledge invariant: never add columns for plaintext filenames, MIME types,
 * folder paths, sender notes, passphrases, or decryption keys.
 */
import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	customType,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	timestamp,
	unique
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
	dataType() {
		return 'bytea';
	},
	toDriver(value: Buffer): Buffer {
		return value;
	},
	fromDriver(value: Buffer): Buffer {
		return Buffer.isBuffer(value) ? value : Buffer.from(value);
	}
});

export const TRANSFER_STATUSES = ['uploading', 'ready', 'burned', 'expired'] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const STORAGE_BACKENDS = ['local', 's3'] as const;
export type StorageBackend = (typeof STORAGE_BACKENDS)[number];

export const transfers = pgTable(
	'transfers',
	{
		id: text('id').primaryKey(),
		ownerUserId: text('owner_user_id'),
		status: text('status').$type<TransferStatus>().notNull(),
		authHash: text('auth_hash').notNull(),
		ownerTokenHash: text('owner_token_hash').notNull(),
		encryptedManifest: bytea('encrypted_manifest'),
		manifestIv: bytea('manifest_iv'),
		requiresPassphrase: boolean('requires_passphrase').notNull().default(false),
		failedAuthAttempts: integer('failed_auth_attempts').notNull().default(0),
		chunkSize: integer('chunk_size').notNull(),
		chunkCount: integer('chunk_count').notNull(),
		uploadedChunks: integer('uploaded_chunks').notNull().default(0),
		totalCiphertextBytes: bigint('total_ciphertext_bytes', { mode: 'number' }).notNull(),
		maxDownloads: integer('max_downloads'),
		downloadsUsed: integer('downloads_used').notNull().default(0),
		storageBackend: text('storage_backend').$type<StorageBackend>().notNull(),
		storagePrefix: text('storage_prefix').notNull(),
		uploaderNetworkHash: text('uploader_network_hash').notNull(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		completedAt: timestamp('completed_at', { withTimezone: true }),
		burnedAt: timestamp('burned_at', { withTimezone: true })
	},
	(table) => [
		index('transfers_status_expires_idx').on(table.status, table.expiresAt),
		index('transfers_owner_created_idx').on(table.ownerUserId, table.createdAt),
		index('transfers_network_created_idx').on(table.uploaderNetworkHash, table.createdAt),
		check(
			'transfers_status_check',
			sql`${table.status} IN ('uploading', 'ready', 'burned', 'expired')`
		),
		check('transfers_storage_backend_check', sql`${table.storageBackend} IN ('local', 's3')`),
		check(
			'transfers_counts_check',
			sql`${table.chunkSize} > 0 AND ${table.chunkCount} > 0 AND ${table.uploadedChunks} >= 0 AND ${table.uploadedChunks} <= ${table.chunkCount} AND ${table.totalCiphertextBytes} >= 0 AND ${table.failedAuthAttempts} >= 0 AND ${table.downloadsUsed} >= 0 AND (${table.maxDownloads} IS NULL OR ${table.maxDownloads} > 0)`
		)
	]
);

export const transferChunks = pgTable(
	'transfer_chunks',
	{
		transferId: text('transfer_id')
			.notNull()
			.references(() => transfers.id, { onDelete: 'cascade' }),
		chunkIndex: integer('chunk_index').notNull(),
		ciphertextBytes: integer('ciphertext_bytes').notNull(),
		sha256: text('sha256').notNull(),
		uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		primaryKey({ name: 'transfer_chunks_pk', columns: [table.transferId, table.chunkIndex] }),
		check(
			'transfer_chunks_bounds_check',
			sql`${table.chunkIndex} >= 0 AND ${table.ciphertextBytes} >= 0`
		)
	]
);

export const downloadLeases = pgTable(
	'download_leases',
	{
		id: text('id').primaryKey(),
		transferId: text('transfer_id')
			.notNull()
			.references(() => transfers.id, { onDelete: 'cascade' }),
		tokenHash: text('token_hash').notNull(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
		ackedAt: timestamp('acked_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		unique('download_leases_token_hash_unique').on(table.tokenHash),
		index('download_leases_transfer_expires_idx').on(table.transferId, table.expiresAt)
	]
);

export type TransferRow = typeof transfers.$inferSelect;
export type NewTransferRow = typeof transfers.$inferInsert;
export type TransferChunkRow = typeof transferChunks.$inferSelect;
export type NewTransferChunkRow = typeof transferChunks.$inferInsert;
export type DownloadLeaseRow = typeof downloadLeases.$inferSelect;
export type NewDownloadLeaseRow = typeof downloadLeases.$inferInsert;
