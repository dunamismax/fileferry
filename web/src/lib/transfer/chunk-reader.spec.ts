import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EMPTY_SHA256_HEX, GCM_TAG_BYTES } from '#lib/crypto/constants.js';
import { prepareUploadBundle, readLogicalChunk, SequentialBundleHasher } from './chunk-reader.ts';

function sha256Hex(buf: Uint8Array): string {
	return createHash('sha256').update(buf).digest('hex');
}

describe('O(1)-RAM virtual chunk reader & sequential bundle hasher', () => {
	it('slices multi-file bundles across chunk boundaries and computes exact SHA-256 digests', async () => {
		const a = new Uint8Array(50).fill(0x41);
		const empty = new Uint8Array(0);
		const b = new Uint8Array(80).map((_, i) => i & 0xff);
		const c = new Uint8Array(15).fill(0x43);

		const bundle = prepareUploadBundle(
			[
				{
					path: 'docs/a.bin',
					mime: 'application/octet-stream',
					size: a.byteLength,
					blob: new Blob([a])
				},
				{ path: 'docs/empty.txt', mime: 'text/plain', size: 0, blob: new Blob([empty]) },
				{
					path: 'images/b.bin',
					mime: 'application/octet-stream',
					size: b.byteLength,
					blob: new Blob([b])
				},
				{ path: '../evil/c.txt', mime: 'text/plain', size: c.byteLength, blob: new Blob([c]) }
			],
			64
		);

		expect(bundle.totalPlaintextBytes).toBe(145);
		expect(bundle.chunkCount).toBe(3);
		expect(bundle.totalCiphertextBytes).toBe(145 + 3 * GCM_TAG_BYTES);

		const hasher = new SequentialBundleHasher(bundle);
		const reassembled = new Uint8Array(145);
		let pos = 0;

		for (let i = 0; i < bundle.chunkCount; i += 1) {
			const chunk = await readLogicalChunk(bundle, i);
			hasher.updateChunk(i, chunk);
			// Duplicate update on retry must be a safe no-op.
			hasher.updateChunk(i, chunk);
			reassembled.set(chunk, pos);
			pos += chunk.byteLength;
		}

		const manifest = hasher.finalizeManifest('hello vault');
		expect(manifest.totalSize).toBe(145);
		expect(manifest.totalChunks).toBe(3);
		expect(manifest.note).toBe('hello vault');
		expect(manifest.bundleSha256).toBe(sha256Hex(reassembled));
		expect(
			manifest.files.map((f) => ({
				path: f.path,
				size: f.size,
				offset: f.byteOffset,
				sha256: f.sha256
			}))
		).toEqual([
			{ path: 'docs/a.bin', size: 50, offset: 0, sha256: sha256Hex(a) },
			{ path: 'docs/empty.txt', size: 0, offset: 50, sha256: EMPTY_SHA256_HEX },
			{ path: 'images/b.bin', size: 80, offset: 50, sha256: sha256Hex(b) },
			{ path: 'evil/c.txt', size: 15, offset: 130, sha256: sha256Hex(c) }
		]);
	});

	it('handles a 0-byte single-file transfer with 1 final empty chunk', async () => {
		const bundle = prepareUploadBundle(
			[{ path: 'zero.txt', mime: 'text/plain', size: 0, blob: new Blob([]) }],
			64
		);
		expect(bundle.chunkCount).toBe(1);
		expect(bundle.totalCiphertextBytes).toBe(GCM_TAG_BYTES);

		const chunk0 = await readLogicalChunk(bundle, 0);
		expect(chunk0.byteLength).toBe(0);

		const hasher = new SequentialBundleHasher(bundle);
		hasher.updateChunk(0, chunk0);
		const manifest = hasher.finalizeManifest();
		expect(manifest.totalSize).toBe(0);
		expect(manifest.files[0]?.sha256).toBe(EMPTY_SHA256_HEX);
		expect(manifest.bundleSha256).toBe(EMPTY_SHA256_HEX);
	});
});
