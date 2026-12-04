// O(1)-RAM virtual concatenated chunk reader and single-pass sequential SHA-256
// hasher across one or more staged files (D-4, P3.1).

import {
	CHUNK_SIZE,
	chunkCountForSize,
	EMPTY_SHA256_HEX,
	GCM_TAG_BYTES
} from '#lib/crypto/constants.js';
import {
	buildManifest,
	type ManifestFileInput,
	type ManifestV1,
	sanitizeAndDeduplicatePaths
} from '#lib/crypto/manifest.js';
import { StreamingSha256 } from '#lib/crypto/sha256.js';

export interface BlobSourceFile {
	path: string;
	mime: string;
	size: number;
	blob: Blob;
}

export interface PreparedBundleFile extends BlobSourceFile {
	byteOffset: number;
}

export interface PreparedBundle {
	files: PreparedBundleFile[];
	totalPlaintextBytes: number;
	totalCiphertextBytes: number;
	chunkSize: number;
	chunkCount: number;
}

export function prepareUploadBundle(
	rawFiles: readonly BlobSourceFile[],
	chunkSize: number = CHUNK_SIZE
): PreparedBundle {
	if (rawFiles.length === 0) {
		throw new RangeError('At least one file is required.');
	}
	const safePaths = sanitizeAndDeduplicatePaths(rawFiles.map((f) => f.path));
	const files: PreparedBundleFile[] = [];
	let offset = 0;
	for (let i = 0; i < rawFiles.length; i += 1) {
		const f = rawFiles[i]!;
		files.push({
			path: safePaths[i]!,
			mime: f.mime || 'application/octet-stream',
			size: f.size,
			blob: f.blob,
			byteOffset: offset
		});
		offset += f.size;
	}
	const chunkCount = chunkCountForSize(offset, chunkSize);
	const totalCiphertextBytes = offset + chunkCount * GCM_TAG_BYTES;
	return {
		files,
		totalPlaintextBytes: offset,
		totalCiphertextBytes,
		chunkSize,
		chunkCount
	};
}

/**
 * Reads the exact plaintext bytes for logical chunk `chunkIndex` by slicing only
 * the overlapping files via `Blob.slice()`. Uses O(chunkSize) memory even for 50 GB bundles.
 */
export async function readLogicalChunk(
	bundle: PreparedBundle,
	chunkIndex: number
): Promise<Uint8Array<ArrayBuffer>> {
	if (chunkIndex < 0 || chunkIndex >= bundle.chunkCount) {
		throw new RangeError(`Chunk index ${chunkIndex} out of range [0, ${bundle.chunkCount}).`);
	}
	if (bundle.totalPlaintextBytes === 0) {
		return new Uint8Array(0);
	}

	const chunkStart = chunkIndex * bundle.chunkSize;
	const chunkEnd = Math.min(bundle.totalPlaintextBytes, chunkStart + bundle.chunkSize);
	const length = chunkEnd - chunkStart;
	const out = new Uint8Array(length);
	let writePos = 0;

	for (const file of bundle.files) {
		if (file.size === 0) continue;
		const fileStart = file.byteOffset;
		const fileEnd = fileStart + file.size;
		if (fileEnd <= chunkStart) continue;
		if (fileStart >= chunkEnd) break;

		const sliceStart = Math.max(0, chunkStart - fileStart);
		const sliceEnd = Math.min(file.size, chunkEnd - fileStart);
		const sliceBuf = await file.blob.slice(sliceStart, sliceEnd).arrayBuffer();
		out.set(new Uint8Array(sliceBuf), writePos);
		writePos += sliceBuf.byteLength;
	}

	if (writePos !== length) {
		throw new Error(`Short read on chunk ${chunkIndex}: read ${writePos} of ${length} bytes.`);
	}
	return out;
}

/**
 * Single-pass streaming SHA-256 accumulator fed sequentially with logical chunks
 * `0, 1, ..., chunkCount - 1`. Produces per-file SHA-256 digests and `bundleSha256`
 * for `ManifestV1` without re-reading the source files.
 */
export class SequentialBundleHasher {
	readonly #bundle: PreparedBundle;
	readonly #bundleHash = new StreamingSha256();
	readonly #fileDigests: (string | null)[];
	#currentFileIndex = 0;
	#currentFileRead = 0;
	#currentFileHash: StreamingSha256 | null = null;
	#nextExpectedChunk = 0;

	constructor(bundle: PreparedBundle) {
		this.#bundle = bundle;
		this.#fileDigests = bundle.files.map(() => null);
		this.#advanceZeroLengthFiles();
	}

	get hashedChunkCount(): number {
		return this.#nextExpectedChunk;
	}

	#advanceZeroLengthFiles(): void {
		while (
			this.#currentFileIndex < this.#bundle.files.length &&
			this.#bundle.files[this.#currentFileIndex]!.size === 0
		) {
			this.#fileDigests[this.#currentFileIndex] = EMPTY_SHA256_HEX;
			this.#currentFileIndex += 1;
			this.#currentFileRead = 0;
			this.#currentFileHash = null;
		}
	}

	updateChunk(chunkIndex: number, plaintext: Uint8Array): void {
		if (chunkIndex < this.#nextExpectedChunk) {
			// Already hashed before a retry or pause/resume.
			return;
		}
		if (chunkIndex !== this.#nextExpectedChunk) {
			throw new RangeError(
				`SequentialBundleHasher expected chunk ${this.#nextExpectedChunk}, got ${chunkIndex}.`
			);
		}
		this.#nextExpectedChunk += 1;

		if (plaintext.byteLength === 0) {
			this.#advanceZeroLengthFiles();
			return;
		}

		this.#bundleHash.update(plaintext);
		let offset = 0;

		while (offset < plaintext.byteLength && this.#currentFileIndex < this.#bundle.files.length) {
			const file = this.#bundle.files[this.#currentFileIndex]!;
			if (file.size === 0) {
				this.#advanceZeroLengthFiles();
				continue;
			}
			if (!this.#currentFileHash) {
				this.#currentFileHash = new StreamingSha256();
			}
			const remainingInFile = file.size - this.#currentFileRead;
			const take = Math.min(remainingInFile, plaintext.byteLength - offset);
			this.#currentFileHash.update(plaintext.subarray(offset, offset + take));
			offset += take;
			this.#currentFileRead += take;

			if (this.#currentFileRead === file.size) {
				this.#fileDigests[this.#currentFileIndex] = this.#currentFileHash.digestHex();
				this.#currentFileIndex += 1;
				this.#currentFileRead = 0;
				this.#currentFileHash = null;
				this.#advanceZeroLengthFiles();
			}
		}
	}

	finalizeManifest(note?: string, createdAt?: string): ManifestV1 {
		this.#advanceZeroLengthFiles();
		if (this.#nextExpectedChunk !== this.#bundle.chunkCount) {
			throw new Error(
				`Cannot finalize manifest: hashed ${this.#nextExpectedChunk} of ${this.#bundle.chunkCount} chunks.`
			);
		}
		const manifestFiles: ManifestFileInput[] = this.#bundle.files.map((file, idx) => {
			const digest = this.#fileDigests[idx];
			if (!digest) {
				throw new Error(`Missing SHA-256 digest for file index ${idx} (${file.path}).`);
			}
			return {
				path: file.path,
				size: file.size,
				mime: file.mime,
				sha256: digest
			};
		});

		return buildManifest({
			files: manifestFiles,
			chunkSize: this.#bundle.chunkSize,
			bundleSha256: this.#bundleHash.digestHex(),
			note,
			createdAt
		});
	}
}
