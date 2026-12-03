import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateMasterSecret } from './base64url.ts';
import { EMPTY_SHA256_HEX, generatePatternBytes, toHex, utf8Encode } from './constants.ts';
import rawVectorsData from './crypto-vectors.json' with { type: 'json' };
import { deriveTransferKeys } from './hkdf.ts';
import {
	buildManifest,
	hashFileStreams,
	ManifestError,
	parseManifest,
	sanitizeAndDeduplicatePaths,
	sanitizeRelativePath,
	serializeManifest
} from './manifest.ts';
import { computeFileChunkRange, extractFileFromChunks } from './range.ts';
import { StreamingSha256 } from './sha256.ts';
import {
	decryptChunk,
	decryptManifest,
	encryptChunks,
	encryptManifest,
	sliceSourceIntoChunks
} from './stream.ts';
import { crc32, createZipStream } from './zip-stream.ts';

async function webCryptoSha256Hex(data: Uint8Array<ArrayBuffer>): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', data);
	return toHex(new Uint8Array(digest));
}

async function readStreamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
	const reader = stream.getReader();
	const parts: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		parts.push(value);
		total += value.byteLength;
	}
	return Buffer.concat(parts, total);
}

describe('P1.3 · Manifest, path sanitization, single-file range, and streaming ZIP64', () => {
	it('matches WebCrypto SHA-256 across block boundaries and multi-chunk feeds', async () => {
		for (const length of [0, 1, 55, 56, 57, 63, 64, 65, 127, 128, 129, 4096, 131_077]) {
			const data = generatePatternBytes(length, length & 0xff);
			const expected = await webCryptoSha256Hex(data);

			// Feed in odd-sized slices (13 bytes at a time) to exercise block buffering.
			const hasher = new StreamingSha256();
			for (let pos = 0; pos < data.byteLength; pos += 13) {
				hasher.update(data.subarray(pos, Math.min(pos + 13, data.byteLength)));
			}
			expect(hasher.digestHex()).toBe(expected);
		}
		expect(new StreamingSha256().digestHex()).toBe(EMPTY_SHA256_HEX);
	});

	it('sanitizes hostile paths and deterministically deduplicates collisions', () => {
		expect(sanitizeRelativePath('../../etc/passwd')).toBe('etc/passwd');
		expect(sanitizeRelativePath('a/../../b.txt')).toBe('a/b.txt');
		expect(sanitizeRelativePath('///leading/slash.txt')).toBe('leading/slash.txt');
		expect(sanitizeRelativePath('C:\\Users\\evil\\run.exe')).toBe('Users/evil/run.exe');
		expect(sanitizeRelativePath('d:relative\\path.bin')).toBe('relative/path.bin');
		expect(sanitizeRelativePath('null\x00byte\x07.txt')).toBe('nullbyte.txt');
		expect(sanitizeRelativePath('invoice\u202Egpj.exe')).toBe('invoicegpj.exe');
		expect(sanitizeRelativePath('CON')).toBe('_CON');
		expect(sanitizeRelativePath('dir/NUL.txt')).toBe('dir/_NUL.txt');
		expect(sanitizeRelativePath('COM9.log')).toBe('_COM9.log');
		expect(sanitizeRelativePath('lpt1')).toBe('_lpt1');
		expect(sanitizeRelativePath('trailing. . ')).toBe('trailing');
		expect(sanitizeRelativePath('..')).toBe('file');
		expect(sanitizeRelativePath('')).toBe('file');

		// Oversized filename segment (> 255 UTF-8 bytes) preserves extension.
		const longName = `${'a'.repeat(300)}.tar.gz`;
		const clamped = sanitizeRelativePath(longName);
		expect(utf8Encode(clamped).byteLength).toBeLessThanOrEqual(255);
		expect(clamped.endsWith('.gz')).toBe(true);

		// Case-insensitive duplicate and file-vs-directory collision handling.
		expect(
			sanitizeAndDeduplicatePaths([
				'report.txt',
				'REPORT.TXT',
				'report.txt',
				'docs',
				'docs/readme.txt'
			])
		).toEqual(['report.txt', 'REPORT (2).TXT', 'report (3).txt', 'docs (2)', 'docs/readme.txt']);
	});

	it('builds, encrypts, parses, and validates Container v1 manifests including canonical vectors', async () => {
		// Every manifest in crypto-vectors.json must parse cleanly.
		for (const vec of rawVectorsData.vectors) {
			const parsed = parseManifest(vec.manifest.json);
			expect(parsed.version).toBe(1);
			expect(parsed.totalSize).toBe(vec.totalSize);
			expect(parsed.totalChunks).toBe(vec.totalChunks);
		}

		// Build from streams with hostile paths and round-trip through AES-GCM manifest encryption.
		const fileA = utf8Encode('hello cargo');
		const fileB = new Uint8Array(0);
		const fileC = generatePatternBytes(200, 9);

		const hashed = await hashFileStreams([
			{ path: '../folder/hello.txt', mime: 'text/plain', stream: [fileA] },
			{ path: 'folder/empty.bin', mime: 'application/octet-stream', stream: [fileB] },
			{ path: 'C:\\folder\\HELLO.TXT', mime: 'text/plain', stream: [fileC] }
		]);
		const manifest = buildManifest({
			files: hashed.files,
			chunkSize: 64,
			createdAt: '2026-12-03T12:00:00.000Z',
			note: 'Test note',
			bundleSha256: hashed.bundleSha256
		});

		expect(manifest.files.map((f) => f.path)).toEqual([
			'folder/hello.txt',
			'folder/empty.bin',
			'folder/HELLO (2).TXT'
		]);
		expect(manifest.totalSize).toBe(fileA.byteLength + fileB.byteLength + fileC.byteLength);
		expect(manifest.totalChunks).toBe(4);

		const secret = generateMasterSecret();
		const transferId = 'ff_manifest_test_001';
		const encKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId,
			usage: 'encrypt'
		});
		const decKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId,
			usage: 'decrypt'
		});
		const { encryptedManifest, manifestIv } = await encryptManifest({
			keys: encKeys,
			manifestBytes: serializeManifest(manifest)
		});
		const decrypted = await decryptManifest({ keys: decKeys, encryptedManifest, manifestIv });
		expect(parseManifest(decrypted)).toEqual(manifest);

		// Reject malformed manifests cleanly.
		expect(() => parseManifest('not json')).toThrow(ManifestError);
		expect(() => parseManifest(JSON.stringify({ ...manifest, version: 2 }))).toThrow(ManifestError);
		expect(() => parseManifest(JSON.stringify({ ...manifest, totalChunks: 99 }))).toThrow(
			ManifestError
		);
		expect(() => parseManifest(JSON.stringify({ ...manifest, files: [] }))).toThrow(ManifestError);
		expect(() =>
			parseManifest(
				JSON.stringify({
					...manifest,
					files: [{ ...manifest.files[0]!, byteOffset: 5 }]
				})
			)
		).toThrow(ManifestError);
	});

	it('decrypts a single file from a multi-file bundle via random-access chunk range without touching unrelated chunks', async () => {
		const chunkSize = 64;
		const f0 = generatePatternBytes(70, 1); // bytes [0, 70) -> chunks 0, 1
		const f1 = new Uint8Array(0); // bytes [70, 70) -> empty
		const f2 = generatePatternBytes(120, 2); // bytes [70, 190) -> chunks 1, 2
		const f3 = generatePatternBytes(80, 3); // bytes [190, 270) -> chunks 2, 3, 4

		const hashed = await hashFileStreams([
			{ path: 'a.bin', stream: [f0] },
			{ path: 'zero.bin', stream: [f1] },
			{ path: 'nested/target.bin', stream: [f2] },
			{ path: 'z.bin', stream: [f3] }
		]);
		const manifest = buildManifest({
			files: hashed.files,
			chunkSize,
			bundleSha256: hashed.bundleSha256
		});
		expect(manifest.totalChunks).toBe(5);

		const secret = generateMasterSecret();
		const transferId = 'ff_range_test_000001';
		const encKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId,
			usage: 'encrypt'
		});
		const decKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId,
			usage: 'decrypt'
		});

		const encryptedChunks: Uint8Array[] = [];
		for await (const c of encryptChunks({
			keys: encKeys,
			source: sliceSourceIntoChunks([f0, f1, f2, f3], chunkSize),
			totalChunks: manifest.totalChunks,
			chunkSize
		})) {
			encryptedChunks.push(c.ciphertext);
		}

		// Target file #2 ('nested/target.bin') sits strictly inside chunks [1, 2] — never touch 0, 3, 4!
		const targetFile = manifest.files[2]!;
		const range = computeFileChunkRange(targetFile, chunkSize, manifest.totalChunks);
		expect(range.chunkIndices).toEqual([1, 2]);
		expect(range.firstChunkOffset).toBe(6);
		expect(range.lastChunkEnd).toBe(62);

		const touchedChunks: number[] = [];
		async function* onlyRangeChunks(): AsyncGenerator<{ index: number; plaintext: Uint8Array }> {
			for (const idx of range.chunkIndices) {
				touchedChunks.push(idx);
				const plaintext = await decryptChunk({
					keys: decKeys,
					chunkIndex: idx,
					isFinal: idx === manifest.totalChunks - 1,
					ciphertext: encryptedChunks[idx]!,
					chunkSize
				});
				yield { index: idx, plaintext };
			}
		}

		const extractedParts: Uint8Array[] = [];
		for await (const part of extractFileFromChunks({
			file: targetFile,
			chunkSize,
			chunks: onlyRangeChunks()
		})) {
			extractedParts.push(part);
		}

		expect(touchedChunks).toEqual([1, 2]);
		expect(Buffer.concat(extractedParts)).toEqual(Buffer.from(f2));

		// Empty file needs zero chunks.
		const emptyRange = computeFileChunkRange(manifest.files[1]!, chunkSize, manifest.totalChunks);
		expect(emptyRange.isEmpty).toBe(true);
		expect(emptyRange.chunkIndices).toEqual([]);
		const emptyOut: Uint8Array[] = [];
		for await (const part of extractFileFromChunks({
			file: manifest.files[1]!,
			chunkSize,
			chunks: []
		})) {
			emptyOut.push(part);
		}
		expect(emptyOut).toEqual([]);
	});

	it('generates valid store-mode ZIP and ZIP64 archives verified by system unzip (single, nested, Unicode, empty, sanitized)', async () => {
		// Verify canonical CRC-32 test vector ("123456789" -> 0xcbf43926).
		expect(crc32(utf8Encode('123456789'))).toBe(0xcbf43926);

		const workDir = mkdtempSync(join(tmpdir(), 'fileferry-zip-'));
		try {
			const files = [
				{
					path: 'single.txt',
					expectedPath: 'single.txt',
					data: utf8Encode('Simple single file in archive.\n')
				},
				{
					path: 'docs/nested/guide.md',
					expectedPath: 'docs/nested/guide.md',
					data: utf8Encode('# FileFerry\nZero-knowledge cargo.\n')
				},
				{
					path: 'unicode/café-日本語-⛵.txt',
					expectedPath: 'unicode/café-日本語-⛵.txt',
					data: utf8Encode('Unicode content: naïve café 日本語\n')
				},
				{
					path: 'empty/zero.bin',
					expectedPath: 'empty/zero.bin',
					data: new Uint8Array(0)
				},
				{
					path: '../../escape/CON.txt',
					expectedPath: 'escape/_CON.txt',
					data: generatePatternBytes(12_345, 77)
				}
			];

			for (const forceZip64 of [false, true]) {
				const label = forceZip64 ? 'zip64' : 'zip32';
				const zipStream = createZipStream(
					files.map((f) => ({
						path: f.path,
						size: f.data.byteLength,
						modifiedAt: new Date('2026-12-03T12:00:00.000Z'),
						stream: (async function* () {
							// Yield in small slices to verify streaming CRC & data descriptors.
							for (let pos = 0; pos < f.data.byteLength; pos += 1024) {
								yield f.data.subarray(pos, Math.min(pos + 1024, f.data.byteLength));
							}
						})()
					})),
					{ forceZip64 }
				);

				const zipBytes = await readStreamToBuffer(zipStream);
				const zipPath = join(workDir, `bundle-${label}.zip`);
				const extractDir = join(workDir, `out-${label}`);
				writeFileSync(zipPath, zipBytes);

				// 1. Verify archive integrity via system `unzip -t`.
				const testOut = execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' });
				expect(testOut).toContain('No errors detected');

				// 2. Extract and verify every single file matches byte-for-byte at its sanitized path.
				execFileSync('unzip', ['-q', zipPath, '-d', extractDir]);
				for (const f of files) {
					const extracted = readFileSync(join(extractDir, f.expectedPath));
					expect(extracted, `${label}: ${f.expectedPath}`).toEqual(Buffer.from(f.data));
				}
			}
		} finally {
			rmSync(workDir, { recursive: true, force: true });
		}
	});
});
