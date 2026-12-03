import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_CHUNK_CIPHERTEXT_BYTES } from '../../crypto/constants.ts';
import { BlobNotFoundError, BlobTooLargeError, BlobValidationError } from './blob-store.ts';
import { createBlobStore } from './index.ts';
import { LocalDiskBlobStore } from './local-disk.ts';

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
	const parts: Buffer[] = [];
	for await (const chunk of stream) {
		parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	return Buffer.concat(parts);
}

describe('LocalDiskBlobStore', () => {
	let root: string;
	let store: LocalDiskBlobStore;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), 'fileferry-local-blob-'));
		store = new LocalDiskBlobStore({ rootDir: root });
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it('stores, stats, streams, and deletes ciphertext chunks atomically', async () => {
		const chunk0 = Buffer.from('ciphertext-chunk-0-payload');
		const chunk1 = Buffer.from('ciphertext-chunk-1-final-payload');

		const info0 = await store.putChunk(
			{ prefix: 'v1', transferId: 'tr_abc123', chunkIndex: 0 },
			chunk0
		);
		expect(info0.bytes).toBe(chunk0.byteLength);
		expect(info0.sha256).toBe(createHash('sha256').update(chunk0).digest('hex'));

		await store.putChunk({ prefix: 'v1', transferId: 'tr_abc123', chunkIndex: 1 }, chunk1);

		// Ensure no leftover temp files exist in transfer dir.
		const entries = await readdir(join(root, 'v1', 'tr_abc123'));
		expect(entries.sort()).toEqual(['0.bin', '1.bin']);

		// Ensure file permissions are owner-only (0600).
		const fileStat = await stat(join(root, 'v1', 'tr_abc123', '0.bin'));
		expect(fileStat.mode & 0o777).toBe(0o600);

		expect(await store.statChunk({ prefix: 'v1', transferId: 'tr_abc123', chunkIndex: 0 })).toEqual(
			{
				bytes: chunk0.byteLength
			}
		);
		expect(
			await store.statChunk({ prefix: 'v1', transferId: 'tr_abc123', chunkIndex: 9 })
		).toBeNull();

		const streamed = await store.getChunkStream({
			prefix: 'v1',
			transferId: 'tr_abc123',
			chunkIndex: 1
		});
		expect(streamed.bytes).toBe(chunk1.byteLength);
		expect(await readAll(streamed.stream)).toEqual(chunk1);

		// Sibling transfer stays intact while deleting tr_abc123.
		await store.putChunk(
			{ prefix: 'v1', transferId: 'tr_sibling', chunkIndex: 0 },
			Buffer.from('keep')
		);
		await store.deleteTransfer({ prefix: 'v1', transferId: 'tr_abc123' });
		expect(existsSync(join(root, 'v1', 'tr_abc123'))).toBe(false);
		expect(existsSync(join(root, 'v1', 'tr_sibling', '0.bin'))).toBe(true);

		// Deleting last transfer also cleans up empty prefix dir.
		await store.deleteTransfer({ prefix: 'v1', transferId: 'tr_sibling' });
		expect(existsSync(join(root, 'v1'))).toBe(false);
	});

	it('throws BlobNotFoundError on missing chunks and rejects oversized chunks', async () => {
		await expect(
			store.getChunkStream({ prefix: 'v1', transferId: 'missing', chunkIndex: 0 })
		).rejects.toBeInstanceOf(BlobNotFoundError);

		const smallStore = new LocalDiskBlobStore({ rootDir: root, maxChunkBytes: 32 });
		await expect(
			smallStore.putChunk({ prefix: 'v1', transferId: 'big', chunkIndex: 0 }, Buffer.alloc(33))
		).rejects.toBeInstanceOf(BlobTooLargeError);

		// Default store enforces MAX_CHUNK_CIPHERTEXT_BYTES (5 MiB + 16 B).
		expect(MAX_CHUNK_CIPHERTEXT_BYTES).toBe(5 * 1024 * 1024 + 16);
	});

	it('blocks path traversal and malformed identifiers', async () => {
		const badRefs = [
			{ prefix: '../escape', transferId: 'ok', chunkIndex: 0 },
			{ prefix: 'v1/sub', transferId: 'ok', chunkIndex: 0 },
			{ prefix: 'v1', transferId: '../escape', chunkIndex: 0 },
			{ prefix: 'v1', transferId: 'a/b', chunkIndex: 0 },
			{ prefix: 'v1', transferId: 'ok\0null', chunkIndex: 0 },
			{ prefix: 'v1', transferId: 'ok', chunkIndex: -1 },
			{ prefix: 'v1', transferId: 'ok', chunkIndex: 1.5 }
		];

		for (const ref of badRefs) {
			await expect(store.putChunk(ref, Buffer.from('x'))).rejects.toBeInstanceOf(
				BlobValidationError
			);
		}
	});

	it('verifies writable and read-only healthCheck without leaving probe files', async () => {
		expect(await store.healthCheck()).toBe(true);
		expect(await readdir(root)).toEqual([]);
		expect(await store.healthCheck({ readonly: true })).toBe(true);

		const missingStore = new LocalDiskBlobStore({ rootDir: join(root, 'does-not-exist') });
		expect(await missingStore.healthCheck({ readonly: true })).toBe(false);

		const defaultMissing = new LocalDiskBlobStore({
			rootDir: join(root, 'does-not-exist-yet'),
			allowMissingOnReadonly: true
		});
		expect(await defaultMissing.healthCheck({ readonly: true })).toBe(true);
		expect(existsSync(join(root, 'does-not-exist-yet'))).toBe(false);
	});

	it('creates local store by default and fails fast on incomplete S3 config', () => {
		const local = createBlobStore({ FILEFERRY_BLOB_DIR: root });
		expect(local.backend).toBe('local');
		expect(local.mode).toBe('proxy');

		expect(() => createBlobStore({ STORAGE_BACKEND: 's3', S3_BUCKET: 'only-bucket' })).toThrow(
			BlobValidationError
		);
		expect(() => createBlobStore({ STORAGE_BACKEND: 'gcs' })).toThrow(BlobValidationError);
	});
});
