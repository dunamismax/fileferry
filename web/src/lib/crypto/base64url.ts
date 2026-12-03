// Strict RFC 4648 §5 unpadded base64url encoder/decoder and `#k=` fragment helpers.
// Pure TypeScript (zero Node Buffer or DOM dependencies).

import { assertCanEncrypt, MASTER_KEY_BASE64URL_LENGTH, MASTER_KEY_BYTES } from './constants.ts';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const DECODE_TABLE = new Int16Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) {
	DECODE_TABLE[ALPHABET.charCodeAt(i)] = i;
}

/** Encodes raw bytes to unpadded base64url (RFC 4648 §5). */
export function encodeBase64Url(bytes: Uint8Array): string {
	const len = bytes.byteLength;
	if (len === 0) return '';

	const chunks: string[] = [];
	let i = 0;
	for (; i + 2 < len; i += 3) {
		const triple = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
		chunks.push(
			ALPHABET[(triple >>> 18) & 0x3f]!,
			ALPHABET[(triple >>> 12) & 0x3f]!,
			ALPHABET[(triple >>> 6) & 0x3f]!,
			ALPHABET[triple & 0x3f]!
		);
	}

	const rem = len - i;
	if (rem === 1) {
		const b0 = bytes[i]!;
		chunks.push(ALPHABET[(b0 >>> 2) & 0x3f]!, ALPHABET[(b0 << 4) & 0x3f]!);
	} else if (rem === 2) {
		const pair = (bytes[i]! << 8) | bytes[i + 1]!;
		chunks.push(
			ALPHABET[(pair >>> 10) & 0x3f]!,
			ALPHABET[(pair >>> 4) & 0x3f]!,
			ALPHABET[(pair << 2) & 0x3f]!
		);
	}

	return chunks.join('');
}

/**
 * Strictly decodes unpadded base64url (RFC 4648 §5).
 * Rejects `=`, `+`, `/`, whitespace, invalid lengths, and non-canonical trailing bits.
 */
export function decodeBase64Url(encoded: string): Uint8Array<ArrayBuffer> {
	const len = encoded.length;
	if (len === 0) return new Uint8Array(0);
	const rem = len % 4;
	if (rem === 1) {
		throw new RangeError('Invalid base64url length.');
	}

	const outLen = Math.floor(len / 4) * 3 + (rem === 2 ? 1 : rem === 3 ? 2 : 0);
	const out = new Uint8Array(outLen);

	const decodeChar = (index: number): number => {
		const code = encoded.charCodeAt(index);
		const val = code < 128 ? DECODE_TABLE[code]! : -1;
		if (val < 0) {
			throw new RangeError(`Invalid base64url character at index ${index}.`);
		}
		return val;
	};

	let inPos = 0;
	let outPos = 0;
	const fullEnd = len - rem;

	while (inPos < fullEnd) {
		const a = decodeChar(inPos++);
		const b = decodeChar(inPos++);
		const c = decodeChar(inPos++);
		const d = decodeChar(inPos++);
		const triple = (a << 18) | (b << 12) | (c << 6) | d;
		out[outPos++] = (triple >>> 16) & 0xff;
		out[outPos++] = (triple >>> 8) & 0xff;
		out[outPos++] = triple & 0xff;
	}

	if (rem === 2) {
		const a = decodeChar(inPos);
		const b = decodeChar(inPos + 1);
		if ((b & 0x0f) !== 0) {
			throw new RangeError('Non-canonical base64url trailing bits.');
		}
		out[outPos] = (a << 2) | (b >>> 4);
	} else if (rem === 3) {
		const a = decodeChar(inPos);
		const b = decodeChar(inPos + 1);
		const c = decodeChar(inPos + 2);
		if ((c & 0x03) !== 0) {
			throw new RangeError('Non-canonical base64url trailing bits.');
		}
		out[outPos] = (a << 2) | (b >>> 4);
		out[outPos + 1] = ((b & 0x0f) << 4) | (c >>> 2);
	}

	return out;
}

/** Generates a cryptographically random 256-bit (32-byte) Container v1 master secret. */
export function generateMasterSecret(): Uint8Array<ArrayBuffer> {
	assertCanEncrypt();
	const secret = new Uint8Array(MASTER_KEY_BYTES);
	globalThis.crypto.getRandomValues(secret);
	return secret;
}

/** Encodes a 32-byte master secret as its canonical 43-character unpadded base64url `#k=` value. */
export function encodeMasterSecret(secret: Uint8Array): string {
	if (secret.byteLength !== MASTER_KEY_BYTES) {
		throw new RangeError(`Expected ${MASTER_KEY_BYTES}-byte master secret.`);
	}
	return encodeBase64Url(secret);
}

/** Decodes a canonical 43-character base64url master secret to 32 raw bytes. */
export function decodeMasterSecret(encoded: string): Uint8Array<ArrayBuffer> {
	if (encoded.length !== MASTER_KEY_BASE64URL_LENGTH) {
		throw new RangeError(
			`Expected ${MASTER_KEY_BASE64URL_LENGTH}-character base64url master secret.`
		);
	}
	const bytes = decodeBase64Url(encoded);
	if (bytes.byteLength !== MASTER_KEY_BYTES) {
		throw new RangeError(`Expected ${MASTER_KEY_BYTES}-byte master secret.`);
	}
	return bytes;
}

/**
 * Extracts and strictly decodes `#k=<secret>` from a URL fragment, `#k=` string, or pasted bare key.
 * Returns `null` when no key is present; throws on malformed keys.
 */
export function parseKeyFragment(input: string): Uint8Array<ArrayBuffer> | null {
	const trimmed = input.trim();
	if (trimmed === '' || trimmed === '#') {
		return null;
	}
	const withoutHash = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
	if (withoutHash === '') {
		return null;
	}

	// Support fragment params (`k=...&...`) as well as a bare pasted 43-char key.
	if (withoutHash.includes('=')) {
		for (const part of withoutHash.split('&')) {
			const eq = part.indexOf('=');
			if (eq === -1) continue;
			const name = part.slice(0, eq);
			const value = part.slice(eq + 1);
			if (name === 'k') {
				if (value === '') return null;
				return decodeMasterSecret(value);
			}
		}
		return null;
	}

	return decodeMasterSecret(withoutHash);
}
