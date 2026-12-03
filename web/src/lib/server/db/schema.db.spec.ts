import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { migrate } from './migrate.ts';
import { createDatabase, createPool, type Database } from './pool.ts';
import { downloadLeases, transferChunks, transfers } from './schema.ts';
import { resetDatabase, testDatabaseUrl } from './testing.ts';
import { epochOf } from './time.ts';

const url = testDatabaseUrl();

describe.skipIf(!url)('PostgreSQL schema constraints and epochOf', () => {
	let pool: pg.Pool;
	let db: Database;

	beforeAll(async () => {
		await resetDatabase(url!);
		await migrate(url!);
		pool = createPool(url!);
		db = createDatabase(pool);
	});

	beforeEach(async () => {
		await db.delete(transfers);
	});

	afterAll(async () => {
		await pool?.end();
	});

	function sampleTransfer(overrides: Partial<typeof transfers.$inferInsert> = {}) {
		return {
			id: 'tr_0123456789abcdef',
			status: 'uploading' as const,
			authHash: 'a'.repeat(64),
			ownerTokenHash: 'b'.repeat(64),
			chunkSize: 5_242_880,
			chunkCount: 2,
			uploadedChunks: 0,
			totalCiphertextBytes: 10_485_792,
			maxDownloads: 1,
			storageBackend: 'local' as const,
			storagePrefix: 'tr_0123456789abcdef',
			uploaderNetworkHash: 'c'.repeat(64),
			expiresAt: new Date(Date.now() + 3600_000),
			...overrides
		};
	}

	it('stores encrypted manifest bytea, chunks, leases, and cascades deletes', async () => {
		const manifest = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
		const iv = Buffer.alloc(12, 7);
		await db.insert(transfers).values(
			sampleTransfer({
				status: 'ready',
				encryptedManifest: manifest,
				manifestIv: iv,
				uploadedChunks: 2,
				completedAt: new Date()
			})
		);
		await db.insert(transferChunks).values({
			transferId: 'tr_0123456789abcdef',
			chunkIndex: 0,
			ciphertextBytes: 5_242_896,
			sha256: 'd'.repeat(64)
		});
		await db.insert(downloadLeases).values({
			id: 'lease_1',
			transferId: 'tr_0123456789abcdef',
			tokenHash: 'e'.repeat(64),
			expiresAt: new Date(Date.now() + 900_000)
		});

		const [row] = await db.select().from(transfers).where(eq(transfers.id, 'tr_0123456789abcdef'));
		expect(row.encryptedManifest).toEqual(manifest);
		expect(row.manifestIv).toEqual(iv);

		await db.delete(transfers).where(eq(transfers.id, 'tr_0123456789abcdef'));
		expect(await db.select().from(transferChunks)).toEqual([]);
		expect(await db.select().from(downloadLeases)).toEqual([]);
	});

	it('enforces check constraints and unique lease tokens', async () => {
		await expect(
			db.insert(transfers).values(sampleTransfer({ status: 'bogus' as never }))
		).rejects.toThrow();

		await expect(
			db.insert(transfers).values(sampleTransfer({ storageBackend: 'ftp' as never }))
		).rejects.toThrow();

		await expect(
			db.insert(transfers).values(sampleTransfer({ uploadedChunks: 3, chunkCount: 2 }))
		).rejects.toThrow();

		await db.insert(transfers).values(sampleTransfer());
		await expect(
			db.insert(transferChunks).values({
				transferId: 'tr_0123456789abcdef',
				chunkIndex: -1,
				ciphertextBytes: 100,
				sha256: 'f'.repeat(64)
			})
		).rejects.toThrow();

		await db.insert(downloadLeases).values({
			id: 'lease_a',
			transferId: 'tr_0123456789abcdef',
			tokenHash: '1'.repeat(64),
			expiresAt: new Date(Date.now() + 60_000)
		});
		await expect(
			db.insert(downloadLeases).values({
				id: 'lease_b',
				transferId: 'tr_0123456789abcdef',
				tokenHash: '1'.repeat(64),
				expiresAt: new Date(Date.now() + 60_000)
			})
		).rejects.toThrow();
	});

	it('preserves PostgreSQL microsecond timestamps with epochOf()', async () => {
		const exact = '2026-12-03T12:34:56.789123Z';
		await pool.query(
			`INSERT INTO transfers (
				id, status, auth_hash, owner_token_hash, chunk_size, chunk_count,
				total_ciphertext_bytes, storage_backend, storage_prefix,
				uploader_network_hash, expires_at
			) VALUES ($1, 'ready', $2, $3, 5242880, 1, 1024, 'local', $1, $4, $5::timestamptz)`,
			['tr_micro', 'a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64), exact]
		);

		const [row] = await db
			.select({ expiresEpoch: epochOf(transfers.expiresAt) })
			.from(transfers)
			.where(eq(transfers.id, 'tr_micro'));

		const expected = Date.parse('2026-12-03T12:34:56.789Z') / 1000 + 0.000123;
		expect(Math.abs(row.expiresEpoch - expected)).toBeLessThan(0.000001);
	});
});
