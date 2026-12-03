/**
 * Concurrency race proofs and background reaper verification for FileFerry's
 * atomic burn-after-download leases (D-3, P2.3).
 *
 * Runs under Vitest's `db` project against real PostgreSQL 18.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { encodeBase64Url } from '../../crypto/base64url.ts';
import { GCM_TAG_BYTES, utf8Encode } from '../../crypto/constants.ts';
import { deriveTransferKeys } from '../../crypto/hkdf.ts';
import { decryptChunk, encryptChunk, encryptManifest } from '../../crypto/stream.ts';
import { Site } from '../api/site.ts';
import { createPool } from '../db/pool.ts';
import { testDatabaseUrl } from '../db/testing.ts';
import { LocalDiskBlobStore } from '../storage/local-disk.ts';
import { leaseDurationSeconds, MAX_LEASE_SECONDS, MIN_LEASE_SECONDS } from './leases.ts';
import { TransferReaper } from './reaper.ts';
import { TransferService } from './service.ts';

const dbUrl = testDatabaseUrl();

async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of stream) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	return Buffer.concat(chunks);
}

async function createReadyTransfer(
	service: TransferService,
	opts: { maxDownloads: number | null; retentionSeconds?: number; chunkCount?: number }
) {
	const chunkSize = 64;
	const chunkCount = opts.chunkCount ?? 2;
	const plaintexts: Uint8Array[] = [];
	for (let i = 0; i < chunkCount; i += 1) {
		const len = i === chunkCount - 1 ? 24 : chunkSize;
		plaintexts.push(new Uint8Array(len).fill(0x30 + i));
	}
	const totalCiphertextBytes = plaintexts.reduce((sum, p) => sum + p.byteLength + GCM_TAG_BYTES, 0);

	const created = await service.createTransfer(
		{
			chunkSize,
			chunkCount,
			totalCiphertextBytes,
			retentionSeconds: opts.retentionSeconds ?? 3600,
			maxDownloads: opts.maxDownloads,
			requiresPassphrase: false
		},
		{ networkHash: 'race-net' }
	);
	if (!created.ok) throw new Error(`createTransfer failed: ${created.error.message}`);
	const { transferId, ownerToken } = created.body;

	const masterSecret = new Uint8Array(randomBytes(32));
	const encKeys = await deriveTransferKeys({ masterSecret, transferId, usage: 'encrypt' });
	const decKeys = await deriveTransferKeys({ masterSecret, transferId, usage: 'decrypt' });

	for (let i = 0; i < chunkCount; i += 1) {
		const ct = await encryptChunk({
			keys: encKeys,
			chunkIndex: i,
			isFinal: i === chunkCount - 1,
			plaintext: plaintexts[i]!,
			chunkSize
		});
		const up = await service.uploadChunk(transferId, i, ownerToken, ct);
		if (!up.ok) throw new Error(`uploadChunk failed: ${up.error.message}`);
	}

	const encM = await encryptManifest({
		keys: encKeys,
		manifestBytes: utf8Encode(JSON.stringify({ version: 1 }))
	});
	const completed = await service.completeTransfer(transferId, ownerToken, {
		authHash: encKeys.authHashHex,
		encryptedManifest: encodeBase64Url(encM.encryptedManifest),
		manifestIv: encodeBase64Url(encM.manifestIv)
	});
	if (!completed.ok) throw new Error(`completeTransfer failed: ${completed.error.message}`);

	return { transferId, ownerToken, encKeys, decKeys, plaintexts, chunkSize };
}

describe.skipIf(!dbUrl)('Atomic burn-after-download races & reaper (PostgreSQL 18)', () => {
	const pool = dbUrl ? createPool(dbUrl) : null!;
	let blobRoot: string;
	let blobStore: LocalDiskBlobStore;
	let site: Site;

	beforeAll(() => {
		site = new Site({
			FILEFERRY_MODE: 'selfhost',
			FILEFERRY_SECRET: 'race-test-secret-0123456789'
		});
	});

	beforeEach(async () => {
		blobRoot = await mkdtemp(join(tmpdir(), 'fileferry-races-'));
		blobStore = new LocalDiskBlobStore({ rootDir: blobRoot });
	});

	afterEach(async () => {
		await rm(blobRoot, { recursive: true, force: true });
	});

	afterAll(async () => {
		if (pool) await pool.end();
	});

	it('grants exactly 1 lease and rejects 19 with 410 Gone under 20 concurrent claims on burn-after-1', async () => {
		const service = new TransferService({ pool, blobStore, site });
		const { transferId, decKeys, plaintexts, chunkSize } = await createReadyTransfer(service, {
			maxDownloads: 1
		});

		const results = await Promise.all(
			Array.from({ length: 20 }, () =>
				service.claimTransfer(transferId, decKeys.authProofBase64Url)
			)
		);

		const winners = results.filter((r) => r.ok);
		const losers = results.filter((r) => !r.ok);
		expect(winners).toHaveLength(1);
		expect(losers).toHaveLength(19);
		for (const loser of losers) {
			expect(loser.status).toBe(410);
			if (!loser.ok) expect(loser.error.code).toBe('gone');
		}

		// Winner downloads and decrypts every chunk cleanly, then acks -> blobs wiped immediately!
		const winner = winners[0]!;
		if (!winner.ok) return;
		expect(winner.body.downloadsUsed).toBe(1);
		expect(winner.body.downloadsRemaining).toBe(0);

		for (let i = 0; i < plaintexts.length; i += 1) {
			const streamRes = await service.getChunkStream(transferId, i, winner.body.leaseToken);
			expect(streamRes.ok).toBe(true);
			if (streamRes.ok) {
				const bytes = await readStream(streamRes.stream);
				const decrypted = await decryptChunk({
					keys: decKeys,
					chunkIndex: i,
					isFinal: i === plaintexts.length - 1,
					ciphertext: new Uint8Array(bytes),
					chunkSize
				});
				expect(decrypted).toEqual(plaintexts[i]);
			}
		}

		// Blobs still exist until ack completes!
		expect(existsSync(join(blobRoot, 'v1', transferId, '0.bin'))).toBe(true);

		const ack = await service.ackTransfer(transferId, winner.body.leaseToken);
		expect(ack.ok).toBe(true);
		if (ack.ok) {
			expect(ack.body.burned).toBe(true);
		}
		expect(existsSync(join(blobRoot, 'v1', transferId))).toBe(false);

		// Reusing an acked lease is rejected cleanly.
		const afterAck = await service.getChunkStream(transferId, 0, winner.body.leaseToken);
		expect(afterAck.ok).toBe(false);
		expect([401, 410]).toContain(afterAck.status);
	});

	it('handles 25 concurrent claims on maxDownloads=3 and wipes blobs only after all 3 leases ack', async () => {
		const service = new TransferService({ pool, blobStore, site });
		const { transferId, decKeys } = await createReadyTransfer(service, { maxDownloads: 3 });

		const results = await Promise.all(
			Array.from({ length: 25 }, () =>
				service.claimTransfer(transferId, decKeys.authProofBase64Url)
			)
		);
		const winners = results.filter((r) => r.ok);
		const losers = results.filter((r) => !r.ok);
		expect(winners).toHaveLength(3);
		expect(losers).toHaveLength(22);

		// Acking first two keeps blobs alive for the 3rd in-flight download.
		const ack1 = await service.ackTransfer(
			transferId,
			winners[0]!.ok ? winners[0]!.body.leaseToken : ''
		);
		expect(ack1.ok && !ack1.body.burned).toBe(true);
		expect(existsSync(join(blobRoot, 'v1', transferId, '0.bin'))).toBe(true);

		const ack2 = await service.ackTransfer(
			transferId,
			winners[1]!.ok ? winners[1]!.body.leaseToken : ''
		);
		expect(ack2.ok && !ack2.body.burned).toBe(true);
		expect(existsSync(join(blobRoot, 'v1', transferId, '0.bin'))).toBe(true);

		// 3rd ack burns immediately and deletes blobs.
		const ack3 = await service.ackTransfer(
			transferId,
			winners[2]!.ok ? winners[2]!.body.leaseToken : ''
		);
		expect(ack3.ok && ack3.body.burned).toBe(true);
		expect(existsSync(join(blobRoot, 'v1', transferId))).toBe(false);
	});

	it('invalidates an active lease immediately when owner burns (DELETE) mid-download', async () => {
		const service = new TransferService({ pool, blobStore, site });
		const { transferId, ownerToken, decKeys } = await createReadyTransfer(service, {
			maxDownloads: 2,
			chunkCount: 2
		});

		const claim = await service.claimTransfer(transferId, decKeys.authProofBase64Url);
		expect(claim.ok).toBe(true);
		if (!claim.ok) return;

		// Chunk 0 succeeds while transfer is live.
		const chunk0 = await service.getChunkStream(transferId, 0, claim.body.leaseToken);
		expect(chunk0.ok).toBe(true);
		if (chunk0.ok) {
			await readStream(chunk0.stream);
		}

		// Owner burns transfer mid-download.
		const burn = await service.burnTransfer(transferId, ownerToken);
		expect(burn.ok).toBe(true);
		expect(existsSync(join(blobRoot, 'v1', transferId))).toBe(false);

		// Subsequent chunk 1 read on the previously valid lease fails immediately with 410 Gone.
		const chunk1 = await service.getChunkStream(transferId, 1, claim.body.leaseToken);
		expect(chunk1.ok).toBe(false);
		expect(chunk1.status).toBe(410);
	});

	it('reaps expired, exhausted-lease, and abandoned uploading transfers while respecting candidate mode and active leases', async () => {
		let nowMs = Date.UTC(2026, 11, 3, 12, 0, 0);
		const nowFn = () => new Date(nowMs);
		const service = new TransferService({ pool, blobStore, site, now: nowFn });

		// 1. Transfer with 1-hour expiry and an active lease that extends past expiry.
		const expiring = await createReadyTransfer(service, { maxDownloads: 5, retentionSeconds: 600 });
		const activeClaim = await service.claimTransfer(
			expiring.transferId,
			expiring.decKeys.authProofBase64Url
		);
		expect(activeClaim.ok).toBe(true);

		// 2. Burn-after-1 transfer whose downloader claimed a lease and disappeared without acking.
		const unacked = await createReadyTransfer(service, { maxDownloads: 1, retentionSeconds: 7200 });
		const unackedClaim = await service.claimTransfer(
			unacked.transferId,
			unacked.decKeys.authProofBase64Url
		);
		expect(unackedClaim.ok).toBe(true);

		// 3. Abandoned uploading transfer with 1 partial chunk.
		const abandoned = await service.createTransfer(
			{
				chunkSize: 64,
				chunkCount: 2,
				totalCiphertextBytes: 64 + 16 + 32,
				retentionSeconds: 72 * 3600,
				maxDownloads: 1,
				requiresPassphrase: false
			},
			{ networkHash: 'reaper-net' }
		);
		expect(abandoned.ok).toBe(true);
		if (!abandoned.ok) return;
		await service.uploadChunk(
			abandoned.body.transferId,
			0,
			abandoned.body.ownerToken,
			Buffer.alloc(80, 1)
		);

		// Candidate mode reaper must be a complete no-op!
		const candidateReaper = new TransferReaper({
			pool,
			blobStore,
			candidate: true,
			now: nowFn
		});
		const candidateResult = await candidateReaper.runSweep();
		expect(candidateResult).toEqual({
			expired: 0,
			burnedExhausted: 0,
			abandonedUploads: 0,
			blobsDeleted: 0
		});

		const reaper = new TransferReaper({ pool, blobStore, candidate: false, now: nowFn });

		// Advance 11 minutes: expiring transfer is past expires_at (10m) BUT still has an active 15m lease -> MUST NOT be reaped yet!
		nowMs += 11 * 60 * 1000;
		const midSweep = await reaper.runSweep();
		expect(midSweep.expired).toBe(0);
		expect(midSweep.burnedExhausted).toBe(0);
		expect(midSweep.abandonedUploads).toBe(0);
		expect(existsSync(join(blobRoot, 'v1', expiring.transferId, '0.bin'))).toBe(true);

		// Advance past lease expiry (+10 min -> 21 min total): expiring + unacked are now purged, abandoned still < 24h!
		nowMs += 10 * 60 * 1000;
		const secondSweep = await reaper.runSweep();
		expect(secondSweep.expired).toBe(1);
		expect(secondSweep.burnedExhausted).toBe(1);
		expect(secondSweep.abandonedUploads).toBe(0);
		expect(secondSweep.blobsDeleted).toBe(2);
		expect(existsSync(join(blobRoot, 'v1', expiring.transferId))).toBe(false);
		expect(existsSync(join(blobRoot, 'v1', unacked.transferId))).toBe(false);
		expect(existsSync(join(blobRoot, 'v1', abandoned.body.transferId, '0.bin'))).toBe(true);

		// Advance 25 hours: abandoned uploading transfer is reaped and wiped!
		nowMs += 25 * 60 * 60 * 1000;
		const thirdSweep = await reaper.runSweep();
		expect(thirdSweep.abandonedUploads).toBe(1);
		expect(thirdSweep.blobsDeleted).toBe(1);
		expect(existsSync(join(blobRoot, 'v1', abandoned.body.transferId))).toBe(false);

		// Lease duration scales smoothly between 15m minimum and 2h maximum.
		expect(leaseDurationSeconds(1024)).toBe(MIN_LEASE_SECONDS + 1);
		expect(leaseDurationSeconds(0)).toBe(MIN_LEASE_SECONDS);
		expect(leaseDurationSeconds(50 * 1024 * 1024 * 1024)).toBe(MAX_LEASE_SECONDS);
	});
});
