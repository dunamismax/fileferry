// FileFerry Container v1 constants, domain separators, and pure byte helpers.
// Strictly pure TypeScript + WebCrypto (zero Svelte, DOM, or Node-only imports)
// so the exact same module runs in browsers, Web Workers, Service Worker, Node, and CLI.

export const CONTAINER_VERSION = 1 as const;

/** Plaintext size of each STREAM chunk: 5 MiB (matches S3/R2 multipart minimum). */
export const CHUNK_SIZE = 5 * 1024 * 1024;
export const GCM_TAG_BYTES = 16;
export const GCM_IV_BYTES = 12;
export const MAX_CHUNK_CIPHERTEXT_BYTES = CHUNK_SIZE + GCM_TAG_BYTES;

export const MASTER_KEY_BYTES = 32;
export const MASTER_KEY_BASE64URL_LENGTH = 43;
export const AES_KEY_BYTES = 32;
export const AUTH_PROOF_BYTES = 32;
export const NONCE_PREFIX_BYTES = 12;
export const VERIFY_DERIVED_BYTES = 6;
export const VERIFY_WORD_COUNT = 4;

export const PBKDF2_ITERATIONS = 600_000;
export const PBKDF2_KEY_BYTES = 32;

// Frozen Container v1 domain separators (AGENTS.md §8 — never change once deployed).
export const HKDF_INFO_META_PREFIX = 'fileferry-v1-meta:';
export const HKDF_INFO_DATA_PREFIX = 'fileferry-v1-data:';
export const HKDF_INFO_NONCE_PREFIX = 'fileferry-v1-nonce:';
export const HKDF_INFO_AUTH_PREFIX = 'fileferry-v1-auth:';
export const HKDF_INFO_VERIFY_PREFIX = 'fileferry-v1-verify:';
export const AUTH_HASH_PREFIX = 'fileferry-v1-auth-hash:';
export const PASSPHRASE_SALT_PREFIX = 'fileferry-v1-passphrase:';
export const CHUNK_AAD_PREFIX = 'fileferry-v1-chunk:';
export const MANIFEST_AAD_PREFIX = 'fileferry-v1-manifest:';

export const EMPTY_SHA256_HEX = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const TRANSFER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

/** Returns true iff WebCrypto AES-GCM/HKDF/randomness is available (secure context). */
export function canEncrypt(): boolean {
	return (
		typeof globalThis.crypto !== 'undefined' &&
		typeof globalThis.crypto.subtle !== 'undefined' &&
		typeof globalThis.crypto.getRandomValues === 'function'
	);
}

/** Ensures WebCrypto is available; FileFerry has zero plaintext fallback (D-1). */
export function assertCanEncrypt(): SubtleCrypto {
	if (!canEncrypt()) {
		throw new Error(
			'WebCrypto (crypto.subtle) is unavailable. FileFerry requires HTTPS or localhost and never falls back to plaintext.'
		);
	}
	return globalThis.crypto.subtle;
}

export function assertTransferId(transferId: string): void {
	if (!TRANSFER_ID_PATTERN.test(transferId)) {
		throw new RangeError('Invalid transferId: expected 1..128 ASCII base64url characters.');
	}
}

export function utf8Encode(text: string): Uint8Array<ArrayBuffer> {
	const encoded = textEncoder.encode(text);
	return toBufferSource(encoded);
}

export function utf8Decode(bytes: Uint8Array): string {
	return textDecoder.decode(bytes);
}

/**
 * Returns a Uint8Array backed by a standard ArrayBuffer (required by TS 6 WebCrypto types).
 * Zero-copy when `bytes.buffer` is already an `ArrayBuffer`.
 */
export function toBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
	if (bytes.buffer instanceof ArrayBuffer) {
		return bytes as Uint8Array<ArrayBuffer>;
	}
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy;
}

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
	let total = 0;
	for (const part of parts) {
		total += part.byteLength;
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.byteLength;
	}
	return out;
}

/** Encodes a non-negative safe integer as 8 big-endian bytes (`uint64_be`). */
export function uint64Be(value: number): Uint8Array<ArrayBuffer> {
	if (!Number.isSafeInteger(value) || value < 0) {
		throw new RangeError(`Expected non-negative safe integer for uint64Be, got ${value}`);
	}
	const out = new Uint8Array(8);
	const view = new DataView(out.buffer);
	view.setBigUint64(0, BigInt(value), false);
	return out;
}

/** Overwrites a byte buffer with zeroes to limit secret lifetime in memory. */
export function zeroize(bytes: Uint8Array | null | undefined): void {
	if (bytes) {
		bytes.fill(0);
	}
}

export function toHex(bytes: Uint8Array): string {
	let out = '';
	for (let i = 0; i < bytes.byteLength; i++) {
		out += bytes[i]!.toString(16).padStart(2, '0');
	}
	return out;
}

export function fromHex(hex: string): Uint8Array<ArrayBuffer> {
	if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
		throw new RangeError('Invalid hexadecimal string.');
	}
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.byteLength; i++) {
		out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return out;
}

/** Returns the Container v1 chunk count for a logical payload of `totalSize` bytes (min 1). */
export function chunkCountForSize(totalSize: number, chunkSize: number = CHUNK_SIZE): number {
	if (!Number.isSafeInteger(totalSize) || totalSize < 0) {
		throw new RangeError(`Invalid totalSize: ${totalSize}`);
	}
	if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || chunkSize > CHUNK_SIZE) {
		throw new RangeError(`Invalid chunkSize: ${chunkSize}`);
	}
	return totalSize === 0 ? 1 : Math.ceil(totalSize / chunkSize);
}

/**
 * Computes the 96-bit AES-GCM chunk nonce:
 * `noncePrefix XOR (0x000000 || uint64_be(chunkIndex) || uint8(isFinal))`
 */
export function buildChunkNonce(
	noncePrefix: Uint8Array,
	chunkIndex: number,
	isFinal: boolean
): Uint8Array<ArrayBuffer> {
	if (noncePrefix.byteLength !== NONCE_PREFIX_BYTES) {
		throw new RangeError(
			`Expected ${NONCE_PREFIX_BYTES}-byte noncePrefix, got ${noncePrefix.byteLength}`
		);
	}
	const mask = new Uint8Array(NONCE_PREFIX_BYTES);
	const idx = uint64Be(chunkIndex);
	mask.set(idx, 3);
	mask[11] = isFinal ? 1 : 0;

	const out = new Uint8Array(NONCE_PREFIX_BYTES);
	for (let i = 0; i < NONCE_PREFIX_BYTES; i++) {
		out[i] = noncePrefix[i]! ^ mask[i]!;
	}
	return out;
}

/**
 * Builds Container v1 chunk AAD:
 * `UTF-8("fileferry-v1-chunk:") || UTF-8(transferId) || uint64_be(chunkIndex) || uint8(isFinal)`
 */
export function buildChunkAad(
	transferId: string,
	chunkIndex: number,
	isFinal: boolean
): Uint8Array<ArrayBuffer> {
	assertTransferId(transferId);
	const flag = new Uint8Array([isFinal ? 1 : 0]);
	return concatBytes(utf8Encode(CHUNK_AAD_PREFIX + transferId), uint64Be(chunkIndex), flag);
}

/**
 * Builds Container v1 manifest AAD:
 * `UTF-8("fileferry-v1-manifest:") || UTF-8(transferId)`
 */
export function buildManifestAad(transferId: string): Uint8Array<ArrayBuffer> {
	assertTransferId(transferId);
	return utf8Encode(MANIFEST_AAD_PREFIX + transferId);
}

/**
 * Deterministic pattern generator (`pattern-u8-v1`) used by canonical large-chunk test vectors
 * so multi-megabyte boundary tests stay verifiable without bloating Git.
 */
export function generatePatternBytes(length: number, seed: number): Uint8Array<ArrayBuffer> {
	if (!Number.isSafeInteger(length) || length < 0) {
		throw new RangeError(`Invalid pattern length: ${length}`);
	}
	const out = new Uint8Array(length);
	for (let i = 0; i < length; i++) {
		out[i] = (i * 251 + seed) & 0xff;
	}
	return out;
}
