// FileFerry Container v1 streaming chunked AES-256-GCM engine.
// Pure TypeScript + WebCrypto (zero Svelte/DOM/Node-only imports).

import {
	assertCanEncrypt,
	buildChunkAad,
	buildChunkNonce,
	buildManifestAad,
	canEncrypt,
	CHUNK_SIZE,
	GCM_IV_BYTES,
	GCM_TAG_BYTES,
	toBufferSource
} from './constants.ts';
import type { TransferKeys } from './hkdf.ts';

export type CryptoStreamErrorCode =
	| 'chunk_auth_failed'
	| 'chunk_too_large'
	| 'chunk_too_small'
	| 'invalid_chunk_count'
	| 'invalid_chunk_index'
	| 'invalid_key_usage'
	| 'invalid_manifest_iv'
	| 'manifest_auth_failed'
	| 'missing_final_chunk'
	| 'non_final_chunk_short'
	| 'unexpected_trailing_chunk'
	| 'webcrypto_unavailable';

export class CryptoStreamError extends Error {
	readonly code: CryptoStreamErrorCode;

	constructor(code: CryptoStreamErrorCode, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = 'CryptoStreamError';
		this.code = code;
	}
}

export { canEncrypt };

function requireSubtle(): SubtleCrypto {
	if (!canEncrypt()) {
		throw new CryptoStreamError(
			'webcrypto_unavailable',
			'WebCrypto is unavailable; FileFerry requires HTTPS or localhost and has no plaintext fallback.'
		);
	}
	return assertCanEncrypt();
}

function assertValidChunkSize(chunkSize: number): void {
	if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || chunkSize > CHUNK_SIZE) {
		throw new RangeError(`Invalid chunkSize: ${chunkSize}`);
	}
}

function assertValidChunkIndex(chunkIndex: number): void {
	if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0) {
		throw new CryptoStreamError('invalid_chunk_index', `Invalid chunk index: ${chunkIndex}`);
	}
}

function checkAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		const reason = signal.reason;
		if (reason instanceof Error) throw reason;
		const err = new Error('Crypto operation aborted.');
		err.name = 'AbortError';
		throw err;
	}
}

/**
 * Encrypts one Container v1 STREAM chunk with AES-256-GCM.
 * Enforces `plaintext.byteLength === chunkSize` for non-final chunks and `<= chunkSize` for final.
 */
export async function encryptChunk(params: {
	keys: TransferKeys;
	chunkIndex: number;
	isFinal: boolean;
	plaintext: Uint8Array;
	chunkSize?: number;
}): Promise<Uint8Array<ArrayBuffer>> {
	const subtle = requireSubtle();
	const { keys, chunkIndex, isFinal, plaintext, chunkSize = CHUNK_SIZE } = params;

	if (keys.usage !== 'encrypt') {
		throw new CryptoStreamError('invalid_key_usage', 'encryptChunk requires encrypt-only keys.');
	}
	assertValidChunkSize(chunkSize);
	assertValidChunkIndex(chunkIndex);

	if (plaintext.byteLength > chunkSize) {
		throw new CryptoStreamError(
			'chunk_too_large',
			`Chunk ${chunkIndex} plaintext (${plaintext.byteLength} B) exceeds chunkSize (${chunkSize} B).`
		);
	}
	if (!isFinal && plaintext.byteLength !== chunkSize) {
		throw new CryptoStreamError(
			'non_final_chunk_short',
			`Non-final chunk ${chunkIndex} must be exactly ${chunkSize} B (got ${plaintext.byteLength} B).`
		);
	}

	const nonce = buildChunkNonce(keys.noncePrefix, chunkIndex, isFinal);
	const aad = buildChunkAad(keys.transferId, chunkIndex, isFinal);
	const ciphertext = await subtle.encrypt(
		{
			name: 'AES-GCM',
			iv: nonce,
			additionalData: aad,
			tagLength: GCM_TAG_BYTES * 8
		},
		keys.dataKey,
		toBufferSource(plaintext)
	);
	return new Uint8Array(ciphertext);
}

/**
 * Authenticates and decrypts one Container v1 STREAM chunk with AES-256-GCM.
 * Rejects tampered, reordered, truncated, oversized, or cross-transfer transplanted chunks.
 */
export async function decryptChunk(params: {
	keys: TransferKeys;
	chunkIndex: number;
	isFinal: boolean;
	ciphertext: Uint8Array;
	chunkSize?: number;
}): Promise<Uint8Array<ArrayBuffer>> {
	const subtle = requireSubtle();
	const { keys, chunkIndex, isFinal, ciphertext, chunkSize = CHUNK_SIZE } = params;

	if (keys.usage !== 'decrypt') {
		throw new CryptoStreamError('invalid_key_usage', 'decryptChunk requires decrypt-only keys.');
	}
	assertValidChunkSize(chunkSize);
	assertValidChunkIndex(chunkIndex);

	if (ciphertext.byteLength < GCM_TAG_BYTES) {
		throw new CryptoStreamError(
			'chunk_too_small',
			`Chunk ${chunkIndex} ciphertext (${ciphertext.byteLength} B) is smaller than the 16-byte GCM tag.`
		);
	}
	if (ciphertext.byteLength > chunkSize + GCM_TAG_BYTES) {
		throw new CryptoStreamError(
			'chunk_too_large',
			`Chunk ${chunkIndex} ciphertext (${ciphertext.byteLength} B) exceeds maximum (${chunkSize + GCM_TAG_BYTES} B).`
		);
	}

	const nonce = buildChunkNonce(keys.noncePrefix, chunkIndex, isFinal);
	const aad = buildChunkAad(keys.transferId, chunkIndex, isFinal);

	let decrypted: ArrayBuffer;
	try {
		decrypted = await subtle.decrypt(
			{
				name: 'AES-GCM',
				iv: nonce,
				additionalData: aad,
				tagLength: GCM_TAG_BYTES * 8
			},
			keys.dataKey,
			toBufferSource(ciphertext)
		);
	} catch (error) {
		throw new CryptoStreamError(
			'chunk_auth_failed',
			`Chunk ${chunkIndex} failed AES-256-GCM authentication (corrupted, reordered, truncated, or wrong key).`,
			{ cause: error }
		);
	}

	const plaintext = new Uint8Array(decrypted);
	if (!isFinal && plaintext.byteLength !== chunkSize) {
		throw new CryptoStreamError(
			'non_final_chunk_short',
			`Authenticated non-final chunk ${chunkIndex} had ${plaintext.byteLength} B instead of ${chunkSize} B.`
		);
	}
	return plaintext;
}

/**
 * Encrypts the UTF-8 JSON manifest using `K_meta`, a fresh 12-byte IV, and transfer-bound AAD.
 */
export async function encryptManifest(params: {
	keys: TransferKeys;
	manifestBytes: Uint8Array;
	iv?: Uint8Array;
}): Promise<{
	encryptedManifest: Uint8Array<ArrayBuffer>;
	manifestIv: Uint8Array<ArrayBuffer>;
}> {
	const subtle = requireSubtle();
	const { keys, manifestBytes, iv } = params;

	if (keys.usage !== 'encrypt') {
		throw new CryptoStreamError('invalid_key_usage', 'encryptManifest requires encrypt-only keys.');
	}

	let manifestIv: Uint8Array<ArrayBuffer>;
	if (iv !== undefined) {
		if (iv.byteLength !== GCM_IV_BYTES) {
			throw new CryptoStreamError(
				'invalid_manifest_iv',
				`Expected ${GCM_IV_BYTES}-byte manifest IV, got ${iv.byteLength}.`
			);
		}
		manifestIv = new Uint8Array(iv);
	} else {
		manifestIv = new Uint8Array(GCM_IV_BYTES);
		globalThis.crypto.getRandomValues(manifestIv);
	}

	const aad = buildManifestAad(keys.transferId);
	const ciphertext = await subtle.encrypt(
		{
			name: 'AES-GCM',
			iv: manifestIv,
			additionalData: aad,
			tagLength: GCM_TAG_BYTES * 8
		},
		keys.metaKey,
		toBufferSource(manifestBytes)
	);
	return {
		encryptedManifest: new Uint8Array(ciphertext),
		manifestIv
	};
}

/**
 * Authenticates and decrypts the encrypted manifest using `K_meta`, `manifestIv`, and transfer-bound AAD.
 */
export async function decryptManifest(params: {
	keys: TransferKeys;
	encryptedManifest: Uint8Array;
	manifestIv: Uint8Array;
}): Promise<Uint8Array<ArrayBuffer>> {
	const subtle = requireSubtle();
	const { keys, encryptedManifest, manifestIv } = params;

	if (keys.usage !== 'decrypt') {
		throw new CryptoStreamError('invalid_key_usage', 'decryptManifest requires decrypt-only keys.');
	}
	if (manifestIv.byteLength !== GCM_IV_BYTES) {
		throw new CryptoStreamError(
			'invalid_manifest_iv',
			`Expected ${GCM_IV_BYTES}-byte manifest IV, got ${manifestIv.byteLength}.`
		);
	}
	if (encryptedManifest.byteLength < GCM_TAG_BYTES) {
		throw new CryptoStreamError(
			'manifest_auth_failed',
			'Encrypted manifest is shorter than the 16-byte GCM authentication tag.'
		);
	}

	const aad = buildManifestAad(keys.transferId);
	try {
		const decrypted = await subtle.decrypt(
			{
				name: 'AES-GCM',
				iv: toBufferSource(manifestIv),
				additionalData: aad,
				tagLength: GCM_TAG_BYTES * 8
			},
			keys.metaKey,
			toBufferSource(encryptedManifest)
		);
		return new Uint8Array(decrypted);
	} catch (error) {
		throw new CryptoStreamError(
			'manifest_auth_failed',
			'Manifest failed AES-256-GCM authentication (wrong key, wrong passphrase, or tampered metadata).',
			{ cause: error }
		);
	}
}

/**
 * Re-chunks an arbitrary byte stream into exact `chunkSize` plaintext blocks in `O(1)` memory.
 * An empty byte stream produces a single 0-byte final chunk so `totalChunks >= 1`.
 */
export async function* sliceSourceIntoChunks(
	source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
	chunkSize: number = CHUNK_SIZE,
	signal?: AbortSignal
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
	assertValidChunkSize(chunkSize);
	let pending = new Uint8Array(chunkSize);
	let pendingLen = 0;
	let yieldedAny = false;

	for await (const piece of source) {
		checkAborted(signal);
		let offset = 0;
		while (offset < piece.byteLength) {
			const space = chunkSize - pendingLen;
			const take = Math.min(space, piece.byteLength - offset);
			pending.set(piece.subarray(offset, offset + take), pendingLen);
			pendingLen += take;
			offset += take;

			if (pendingLen === chunkSize) {
				yield pending;
				yieldedAny = true;
				pending = new Uint8Array(chunkSize);
				pendingLen = 0;
			}
		}
	}

	checkAborted(signal);
	if (pendingLen > 0) {
		yield pending.slice(0, pendingLen);
	} else if (!yieldedAny) {
		yield new Uint8Array(0);
	}
}

export interface EncryptedChunkResult {
	index: number;
	isFinal: boolean;
	ciphertext: Uint8Array<ArrayBuffer>;
}

export interface DecryptedChunkResult {
	index: number;
	isFinal: boolean;
	plaintext: Uint8Array<ArrayBuffer>;
}

/**
 * Encrypts a sequence of pre-chunked plaintext blocks in `O(1)` memory, strictly enforcing
 * `totalChunks >= 1`, exact `isFinal` framing, and no missing/trailing chunks.
 */
export async function* encryptChunks(params: {
	keys: TransferKeys;
	source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
	totalChunks: number;
	chunkSize?: number;
	signal?: AbortSignal;
}): AsyncGenerator<EncryptedChunkResult> {
	const { keys, source, totalChunks, chunkSize = CHUNK_SIZE, signal } = params;
	if (!Number.isSafeInteger(totalChunks) || totalChunks < 1) {
		throw new CryptoStreamError(
			'invalid_chunk_count',
			`Transfer must contain at least 1 chunk (got ${totalChunks}).`
		);
	}

	let index = 0;
	for await (const plaintext of source) {
		checkAborted(signal);
		if (index >= totalChunks) {
			throw new CryptoStreamError(
				'unexpected_trailing_chunk',
				`Received unexpected chunk ${index} beyond declared totalChunks (${totalChunks}).`
			);
		}
		const isFinal = index === totalChunks - 1;
		const ciphertext = await encryptChunk({
			keys,
			chunkIndex: index,
			isFinal,
			plaintext,
			chunkSize
		});
		yield { index, isFinal, ciphertext };
		index += 1;
	}

	if (index < totalChunks) {
		throw new CryptoStreamError(
			'missing_final_chunk',
			`Stream ended after ${index} chunk(s), expected ${totalChunks}.`
		);
	}
}

/**
 * Authenticates and decrypts a sequence of ciphertext chunks in `O(1)` memory.
 * Every chunk is authenticated BEFORE yielding; rejects missing final chunks and trailing chunks.
 */
export async function* decryptChunks(params: {
	keys: TransferKeys;
	source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
	totalChunks: number;
	chunkSize?: number;
	signal?: AbortSignal;
}): AsyncGenerator<DecryptedChunkResult> {
	const { keys, source, totalChunks, chunkSize = CHUNK_SIZE, signal } = params;
	if (!Number.isSafeInteger(totalChunks) || totalChunks < 1) {
		throw new CryptoStreamError(
			'invalid_chunk_count',
			`Transfer must contain at least 1 chunk (got ${totalChunks}).`
		);
	}

	let index = 0;
	for await (const ciphertext of source) {
		checkAborted(signal);
		if (index >= totalChunks) {
			throw new CryptoStreamError(
				'unexpected_trailing_chunk',
				`Received unexpected trailing chunk ${index} after final chunk ${totalChunks - 1}.`
			);
		}
		const isFinal = index === totalChunks - 1;
		const plaintext = await decryptChunk({
			keys,
			chunkIndex: index,
			isFinal,
			ciphertext,
			chunkSize
		});
		yield { index, isFinal, plaintext };
		index += 1;
	}

	if (index < totalChunks) {
		throw new CryptoStreamError(
			'missing_final_chunk',
			`Transfer stream truncated at ${index} of ${totalChunks} chunk(s).`
		);
	}
}
