import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Site } from '../api/site.ts';
import { createPool } from '../db/pool.ts';
import { testDatabaseUrl } from '../db/testing.ts';
import { LocalDiskBlobStore } from '../storage/local-disk.ts';
import { TransferService } from './service.ts';

const dbUrl = testDatabaseUrl();

describe.skipIf(!dbUrl)('Anonymous per-network quotas (PostgreSQL 18)', () => {
	const pool = dbUrl ? createPool(dbUrl) : null!;
	let blobRoot: string;
	let blobStore: LocalDiskBlobStore;

	beforeEach(async () => {
		blobRoot = await mkdtemp(join(tmpdir(), 'fileferry-quota-'));
		blobStore = new LocalDiskBlobStore({ rootDir: blobRoot });
	});

	afterEach(async () => {
		await rm(blobRoot, { recursive: true, force: true });
	});

	afterAll(async () => {
		if (pool) await pool.end();
	});

	it('enforces anonymous daily transfer count quota and allows separate networks', async () => {
		const site = new Site({
			FILEFERRY_MODE: 'hosted',
			FILEFERRY_SECRET: 'quota-secret-0123456789abcdef',
			FILEFERRY_ANON_DAILY_TRANSFERS: '2',
			FILEFERRY_ANON_ACTIVE_BYTES: 'unlimited'
		});
		const service = new TransferService({ pool, blobStore, site });

		const req = {
			chunkSize: 64,
			chunkCount: 1,
			totalCiphertextBytes: 32,
			retentionSeconds: 3600,
			maxDownloads: 1,
			requiresPassphrase: false
		};

		expect((await service.createTransfer(req, { networkHash: 'quota-net-a' })).ok).toBe(true);
		expect((await service.createTransfer(req, { networkHash: 'quota-net-a' })).ok).toBe(true);

		const third = await service.createTransfer(req, { networkHash: 'quota-net-a' });
		expect(third.ok).toBe(false);
		expect(third.status).toBe(429);
		if (!third.ok) {
			expect(third.error.code).toBe('rate_limited');
		}

		// Another network hash is unaffected.
		expect((await service.createTransfer(req, { networkHash: 'quota-net-b' })).ok).toBe(true);
	});

	it('enforces anonymous active-bytes quota and frees quota immediately when a transfer is burned', async () => {
		const site = new Site({
			FILEFERRY_MODE: 'hosted',
			FILEFERRY_SECRET: 'quota-secret-0123456789abcdef',
			FILEFERRY_ANON_DAILY_TRANSFERS: 'unlimited',
			FILEFERRY_ANON_ACTIVE_BYTES: '100'
		});
		const service = new TransferService({ pool, blobStore, site });

		const first = await service.createTransfer(
			{
				chunkSize: 64,
				chunkCount: 1,
				totalCiphertextBytes: 60,
				retentionSeconds: 3600,
				maxDownloads: 1,
				requiresPassphrase: false
			},
			{ networkHash: 'quota-bytes-net' }
		);
		expect(first.ok).toBe(true);
		if (!first.ok) return;

		// Second transfer (60 + 60 = 120 > 100) is rejected with 429.
		const over = await service.createTransfer(
			{
				chunkSize: 64,
				chunkCount: 1,
				totalCiphertextBytes: 60,
				retentionSeconds: 3600,
				maxDownloads: 1,
				requiresPassphrase: false
			},
			{ networkHash: 'quota-bytes-net' }
		);
		expect(over.ok).toBe(false);
		expect(over.status).toBe(429);

		// Burning the first transfer immediately frees active-byte quota!
		expect((await service.burnTransfer(first.body.transferId, first.body.ownerToken)).ok).toBe(
			true
		);

		const afterBurn = await service.createTransfer(
			{
				chunkSize: 64,
				chunkCount: 1,
				totalCiphertextBytes: 60,
				retentionSeconds: 3600,
				maxDownloads: 1,
				requiresPassphrase: false
			},
			{ networkHash: 'quota-bytes-net' }
		);
		expect(afterBurn.ok).toBe(true);
	});
});
