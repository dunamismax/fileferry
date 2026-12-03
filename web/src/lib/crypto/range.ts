// Random-access chunk range calculation for downloading a single file from a
// multi-file Container v1 bundle without decrypting unrelated files.
// Pure TypeScript (zero Svelte/DOM/Node-only imports).

import { CHUNK_SIZE, EMPTY_SHA256_HEX } from './constants.ts';
import { StreamingSha256 } from './sha256.ts';

export interface FileChunkRange {
	isEmpty: boolean;
	startChunk: number;
	endChunk: number;
	chunkIndices: number[];
	/** Byte offset within `startChunk` where this file begins (0 when `isEmpty`). */
	firstChunkOffset: number;
	/** Exclusive byte offset within `endChunk` where this file ends (0 when `isEmpty`). */
	lastChunkEnd: number;
	totalBytes: number;
}

/**
 * Computes the exact inclusive encrypted chunk range `[startChunk..endChunk]` and
 * slice offsets needed to decrypt a single file at `[byteOffset, byteOffset + size)`.
 */
export function computeFileChunkRange(
	file: { byteOffset: number; size: number },
	chunkSize: number = CHUNK_SIZE,
	totalChunks?: number
): FileChunkRange {
	if (!Number.isSafeInteger(file.byteOffset) || file.byteOffset < 0) {
		throw new RangeError(`Invalid file byteOffset: ${file.byteOffset}`);
	}
	if (!Number.isSafeInteger(file.size) || file.size < 0) {
		throw new RangeError(`Invalid file size: ${file.size}`);
	}
	if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || chunkSize > CHUNK_SIZE) {
		throw new RangeError(`Invalid chunkSize: ${chunkSize}`);
	}

	if (file.size === 0) {
		return {
			isEmpty: true,
			startChunk: 0,
			endChunk: -1,
			chunkIndices: [],
			firstChunkOffset: 0,
			lastChunkEnd: 0,
			totalBytes: 0
		};
	}

	const startChunk = Math.floor(file.byteOffset / chunkSize);
	const endByteInclusive = file.byteOffset + file.size - 1;
	const endChunk = Math.floor(endByteInclusive / chunkSize);

	if (totalChunks !== undefined && endChunk >= totalChunks) {
		throw new RangeError(
			`File range endChunk (${endChunk}) exceeds transfer totalChunks (${totalChunks}).`
		);
	}

	const chunkIndices: number[] = [];
	for (let i = startChunk; i <= endChunk; i++) {
		chunkIndices.push(i);
	}

	const firstChunkOffset = file.byteOffset - startChunk * chunkSize;
	const lastChunkEnd = file.byteOffset + file.size - endChunk * chunkSize;

	return {
		isEmpty: false,
		startChunk,
		endChunk,
		chunkIndices,
		firstChunkOffset,
		lastChunkEnd,
		totalBytes: file.size
	};
}

/**
 * Extracts and streams ONLY the bytes belonging to a single file from decrypted chunks
 * in `[startChunk..endChunk]` in O(1) memory, verifying the file's SHA-256 if provided.
 */
export async function* extractFileFromChunks(params: {
	file: { byteOffset: number; size: number; sha256?: string };
	chunkSize?: number;
	chunks:
		| AsyncIterable<{ index: number; plaintext: Uint8Array }>
		| Iterable<{ index: number; plaintext: Uint8Array }>;
}): AsyncGenerator<Uint8Array<ArrayBuffer>> {
	const { file, chunkSize = CHUNK_SIZE, chunks } = params;
	const range = computeFileChunkRange(file, chunkSize);

	if (range.isEmpty) {
		if (file.sha256 && file.sha256 !== EMPTY_SHA256_HEX) {
			throw new Error('Empty file SHA-256 mismatch.');
		}
		return;
	}

	const hasher = file.sha256 ? new StreamingSha256() : null;
	let expectedIndex = range.startChunk;
	let emittedBytes = 0;

	for await (const chunk of chunks) {
		if (chunk.index !== expectedIndex) {
			throw new RangeError(`Expected chunk ${expectedIndex}, received chunk ${chunk.index}.`);
		}
		const sliceStart = chunk.index === range.startChunk ? range.firstChunkOffset : 0;
		const sliceEnd =
			chunk.index === range.endChunk ? range.lastChunkEnd : chunk.plaintext.byteLength;

		if (sliceStart < 0 || sliceEnd > chunk.plaintext.byteLength || sliceStart > sliceEnd) {
			throw new RangeError(
				`Decrypted chunk ${chunk.index} (${chunk.plaintext.byteLength} B) cannot satisfy slice [${sliceStart}, ${sliceEnd}).`
			);
		}

		const slice = new Uint8Array(chunk.plaintext.subarray(sliceStart, sliceEnd));
		hasher?.update(slice);
		emittedBytes += slice.byteLength;
		yield slice;
		expectedIndex += 1;
	}

	if (expectedIndex !== range.endChunk + 1 || emittedBytes !== file.size) {
		throw new RangeError(`Incomplete file extraction: got ${emittedBytes} of ${file.size} bytes.`);
	}

	if (hasher && file.sha256) {
		const actual = hasher.digestHex();
		if (actual !== file.sha256) {
			throw new Error(`Extracted file SHA-256 mismatch (expected ${file.sha256}, got ${actual}).`);
		}
	}
}
