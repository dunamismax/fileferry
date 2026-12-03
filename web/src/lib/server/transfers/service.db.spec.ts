import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decodeBase64Url, encodeBase64Url } from '../../crypto/base64url.ts';
import { GCM_TAG_BYTES, utf8Decode, utf8Encode } from '../../crypto/constants.ts';
import { deriveTransferKeys } from '../../crypto/hkdf.ts';
import { buildManifest } from '../../crypto/manifest.ts';
import { decryptManifest, encryptChunk, encryptManifest } from '../../crypto/stream.ts';
import { Site } from '../api/site.ts';
import { createPool } from '../db/pool.ts';
import { testDatabaseUrl } from '../db/testing.ts';
import { LocalDiskBlobStore } from '../storage/local-disk.ts';
import { MAX_AUTH_FAILURES, TransferService } from './service.ts';

const dbUrl = testDatabaseUrl();

describe.skipIf(!dbUrl)('TransferService (PostgreSQL 18 + LocalDiskBlobStore)', () => {
	const pool = dbUrl ? createPool(dbUrl) : null!;
	let blobRoot: string;
	let blobStore: LocalDiskBlobStore;
	let site: Site;
	let service: TransferService;

	beforeAll(() => {
		site = new Site({ FILEFERRY_MODE: 'hosted', FILEFERRY_SECRET: 'test-secret-0123456789abcdef' });
	});

	beforeEach(async () => {
		blobRoot = await mkdtemp(join(tmpdir(), 'fileferry-svc-test-'));
		blobStore = new LocalDiskBlobStore({ rootDir: blobRoot });
		service = new TransferService({ pool, blobStore, site });
	});

	afterEach(async () => {
		await rm(blobRoot, { recursive: true, force: true });
	});

	afterAll(async () => {
		if (pool) await pool.end();
	});

	it('completes a full Container v1 resumable upload and serves /meta without decrementing downloads', async () => {
		const chunkSize = 64;
		const plain0 = new Uint8Array(64).fill(0x41);
		const plain1 = new Uint8Array(20).fill(0x42);
		const totalCiphertextBytes =
			plain0.byteLength + GCM_TAG_BYTES + (plain1.byteLength + GCM_TAG_BYTES);

		const created = await service.createTransfer(
			{
				chunkSize,
				chunkCount: 2,
				totalCiphertextBytes,
				retentionSeconds: 3600,
				maxDownloads: 1,
				requiresPassphrase: false
			},
			{ networkHash: 'net-hash-1' }
		);
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const { transferId, ownerToken } = created.body;
		expect(transferId).toHaveLength(22);
		expect(ownerToken).toHaveLength(43);

		// Derive real Container v1 keys from the server-assigned transferId.
		const masterSecret = new Uint8Array(randomBytes(32));
		const encKeys = await deriveTransferKeys({ masterSecret, transferId, usage: 'encrypt' });
		const decKeys = await deriveTransferKeys({ masterSecret, transferId, usage: 'decrypt' });

		const ct0 = await encryptChunk({
			keys: encKeys,
			chunkIndex: 0,
			isFinal: false,
			plaintext: plain0,
			chunkSize
		});
		const ct1 = await encryptChunk({
			keys: encKeys,
			chunkIndex: 1,
			isFinal: true,
			plaintext: plain1,
			chunkSize
		});

		// Upload chunk 1 out-of-order first to exercise resume state.
		const up1 = await service.uploadChunk(transferId, 1, ownerToken, ct1);
		expect(up1.ok).toBe(true);
		if (up1.ok) {
			expect(up1.body.uploadedChunks).toBe(1);
		}

		// Status reports exact uploaded chunk index for resume.
		const status1 = await service.getStatus(transferId, ownerToken);
		expect(status1.ok).toBe(true);
		if (status1.ok) {
			expect(status1.body.uploadedChunkIndices).toEqual([1]);
			expect(status1.body.status).toBe('uploading');
		}

		// Completing while chunk 0 is missing fails with 409 Conflict.
		const manifest = buildManifest({
			chunkSize,
			files: [{ path: 'hello.txt', size: 84, mime: 'text/plain', sha256: '0'.repeat(64) }],
			note: 'top secret'
		});
		const encManifest = await encryptManifest({
			keys: encKeys,
			manifestBytes: utf8Encode(JSON.stringify(manifest))
		});
		const earlyComplete = await service.completeTransfer(transferId, ownerToken, {
			authHash: encKeys.authHashHex,
			encryptedManifest: encodeBase64Url(encManifest.encryptedManifest),
			manifestIv: encodeBase64Url(encManifest.manifestIv)
		});
		expect(earlyComplete.ok).toBe(false);
		expect(earlyComplete.status).toBe(409);

		// Upload chunk 0 and retry chunk 0 idempotently.
		const up0 = await service.uploadChunk(transferId, 0, ownerToken, ct0);
		expect(up0.ok).toBe(true);
		const up0Retry = await service.uploadChunk(transferId, 0, ownerToken, ct0);
		expect(up0Retry.ok).toBe(true);
		if (up0Retry.ok) {
			expect(up0Retry.body.uploadedChunks).toBe(2);
		}

		// Complete transfer.
		const completed = await service.completeTransfer(transferId, ownerToken, {
			authHash: encKeys.authHashHex,
			encryptedManifest: encodeBase64Url(encManifest.encryptedManifest),
			manifestIv: encodeBase64Url(encManifest.manifestIv)
		});
		expect(completed.ok).toBe(true);
		if (completed.ok) {
			expect(completed.body.status).toBe('ready');
		}

		// Calling GET /meta 5 times must NEVER decrement downloadsRemaining.
		for (let i = 0; i < 5; i += 1) {
			const meta = await service.getMeta(transferId, decKeys.authProofBase64Url);
			expect(meta.ok).toBe(true);
			if (meta.ok) {
				expect(meta.body.downloadsUsed).toBe(0);
				expect(meta.body.downloadsRemaining).toBe(1);
				const decryptedBytes = await decryptManifest({
					keys: decKeys,
					manifestIv: decodeBase64Url(meta.body.manifestIv),
					encryptedManifest: decodeBase64Url(meta.body.encryptedManifest)
				});
				expect(JSON.parse(utf8Decode(decryptedBytes)).note).toBe('top secret');
			}
		}
	});

	it('enforces tier limits, rejects bad auth, and burns on 10th failed K_auth attempt', async () => {
		// Exceeds Free tier 2 GiB cap -> 413
		const tooBig = await service.createTransfer(
			{
				chunkSize: 5 * 1024 * 1024,
				chunkCount: 410,
				totalCiphertextBytes: 410 * (5 * 1024 * 1024 + 16),
				retentionSeconds: 3600,
				maxDownloads: 1,
				requiresPassphrase: false
			},
			{ networkHash: 'net-hash-2' }
		);
		expect(tooBig.ok).toBe(false);
		expect(tooBig.status).toBe(413);

		// Exceeds Free tier 10 downloads -> 400
		const tooManyDownloads = await service.createTransfer(
			{
				chunkSize: 64,
				chunkCount: 1,
				totalCiphertextBytes: 32,
				retentionSeconds: 3600,
				maxDownloads: null,
				requiresPassphrase: false
			},
			{ networkHash: 'net-hash-2' }
		);
		expect(tooManyDownloads.ok).toBe(false);
		expect(tooManyDownloads.status).toBe(400);

		// Create a real passphrase-protected transfer and complete it.
		const created = await service.createTransfer(
			{
				chunkSize: 64,
				chunkCount: 1,
				totalCiphertextBytes: 16 + 10,
				retentionSeconds: 3600,
				maxDownloads: 3,
				requiresPassphrase: true
			},
			{ networkHash: 'net-hash-2' }
		);
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const { transferId, ownerToken } = created.body;

		const masterSecret = new Uint8Array(randomBytes(32));
		const encKeys = await deriveTransferKeys({
			masterSecret,
			transferId,
			usage: 'encrypt',
			passphrase: 'correct-horse',
			pbkdf2Iterations: 1000
		});
		const ct = await encryptChunk({
			keys: encKeys,
			chunkIndex: 0,
			isFinal: true,
			plaintext: new Uint8Array(10).fill(7),
			chunkSize: 64
		});
		await service.uploadChunk(transferId, 0, ownerToken, ct);
		const encM = await encryptManifest({
			keys: encKeys,
			manifestBytes: utf8Encode(JSON.stringify({ version: 1 }))
		});
		await service.completeTransfer(transferId, ownerToken, {
			authHash: encKeys.authHashHex,
			encryptedManifest: encodeBase64Url(encM.encryptedManifest),
			manifestIv: encodeBase64Url(encM.manifestIv)
		});

		// Missing header returns 401 without consuming attempts.
		const missing = await service.getMeta(transferId, undefined);
		expect(missing.ok).toBe(false);
		expect(missing.status).toBe(401);

		const wrongKeys = await deriveTransferKeys({
			masterSecret,
			transferId,
			usage: 'decrypt',
			passphrase: 'wrong-guess',
			pbkdf2Iterations: 1000
		});

		// Attempts 1..9 return 401 with countdown + passphrase-required header.
		for (let attempt = 1; attempt < MAX_AUTH_FAILURES; attempt += 1) {
			const res = await service.getMeta(transferId, wrongKeys.authProofBase64Url);
			expect(res.ok).toBe(false);
			expect(res.status).toBe(401);
			expect(res.headers?.['x-fileferry-attempts-remaining']).toBe(
				String(MAX_AUTH_FAILURES - attempt)
			);
			expect(res.headers?.['x-fileferry-passphrase-required']).toBe('1');
		}

		// 10th wrong attempt locks & burns immediately and wipes blobs from disk!
		const tenth = await service.getMeta(transferId, wrongKeys.authProofBase64Url);
		expect(tenth.ok).toBe(false);
		expect(tenth.status).toBe(410);
		expect(existsSync(join(blobRoot, 'v1', transferId))).toBe(false);

		// Even the correct key now gets 410 Gone.
		const afterLockout = await service.getMeta(transferId, encKeys.authProofBase64Url);
		expect(afterLockout.ok).toBe(false);
		expect(afterLockout.status).toBe(410);
	});

	it('supports owner early burn (DELETE) wiping blobs immediately', async () => {
		const created = await service.createTransfer(
			{
				chunkSize: 64,
				chunkCount: 1,
				totalCiphertextBytes: 16 + 5,
				retentionSeconds: 3600,
				maxDownloads: 5,
				requiresPassphrase: false
			},
			{ networkHash: 'net-hash-3' }
		);
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const { transferId, ownerToken } = created.body;

		const masterSecret = new Uint8Array(randomBytes(32));
		const encKeys = await deriveTransferKeys({ masterSecret, transferId, usage: 'encrypt' });
		const ct = await encryptChunk({
			keys: encKeys,
			chunkIndex: 0,
			isFinal: true,
			plaintext: new Uint8Array(5).fill(9),
			chunkSize: 64
		});
		await service.uploadChunk(transferId, 0, ownerToken, ct);
		expect(existsSync(join(blobRoot, 'v1', transferId, '0.bin'))).toBe(true);

		const encM = await encryptManifest({
			keys: encKeys,
			manifestBytes: utf8Encode(JSON.stringify({ version: 1 }))
		});
		await service.completeTransfer(transferId, ownerToken, {
			authHash: encKeys.authHashHex,
			encryptedManifest: encodeBase64Url(encM.encryptedManifest),
			manifestIv: encodeBase64Url(encM.manifestIv)
		});

		// Wrong owner token rejected with 401.
		const badBurn = await service.burnTransfer(transferId, 'wrong-owner-token-0123456789');
		expect(badBurn.ok).toBe(false);
		expect(badBurn.status).toBe(401);

		// Valid owner token burns immediately and removes ciphertext from disk.
		const burned = await service.burnTransfer(transferId, ownerToken);
		expect(burned.ok).toBe(true);
		if (burned.ok) {
			expect(burned.body.status).toBe('burned');
		}
		expect(existsSync(join(blobRoot, 'v1', transferId))).toBe(false);

		const metaAfterBurn = await service.getMeta(transferId, encKeys.authProofBase64Url);
		expect(metaAfterBurn.ok).toBe(false);
		expect(metaAfterBurn.status).toBe(410);
	});
});
