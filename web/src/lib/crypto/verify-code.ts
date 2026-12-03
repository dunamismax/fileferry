// 4-word BIP-39 verification fingerprint derived from Container v1 HKDF `verify` bytes.
// Pure TypeScript (zero Svelte/DOM/Node-only imports).

import { VERIFY_DERIVED_BYTES } from './constants.ts';
import rawWords from './words.json' with { type: 'json' };

export const BIP39_WORDLIST: readonly string[] = rawWords;

export type VerifyCode = readonly [string, string, string, string];

/**
 * Extracts 4 consecutive 11-bit unsigned big-endian indices from the top 44 bits of `verifyBytes`
 * and maps each index `0..2047` to the canonical BIP-39 English wordlist.
 */
export function verifyCodeFromBytes(verifyBytes: Uint8Array): VerifyCode {
	if (verifyBytes.byteLength < VERIFY_DERIVED_BYTES) {
		throw new RangeError(
			`Expected at least ${VERIFY_DERIVED_BYTES} bytes for verify code, got ${verifyBytes.byteLength}.`
		);
	}
	if (BIP39_WORDLIST.length !== 2048) {
		throw new Error(`Expected 2048 BIP-39 words, found ${BIP39_WORDLIST.length}.`);
	}

	const b0 = verifyBytes[0]!;
	const b1 = verifyBytes[1]!;
	const b2 = verifyBytes[2]!;
	const b3 = verifyBytes[3]!;
	const b4 = verifyBytes[4]!;
	const b5 = verifyBytes[5]!;

	const i0 = (b0 << 3) | (b1 >>> 5);
	const i1 = ((b1 & 0x1f) << 6) | (b2 >>> 2);
	const i2 = ((b2 & 0x03) << 9) | (b3 << 1) | (b4 >>> 7);
	const i3 = ((b4 & 0x7f) << 4) | (b5 >>> 4);

	return [BIP39_WORDLIST[i0]!, BIP39_WORDLIST[i1]!, BIP39_WORDLIST[i2]!, BIP39_WORDLIST[i3]!];
}

/** Formats a 4-word BIP-39 verification fingerprint for display/copying. */
export function formatVerifyCode(words: VerifyCode): string {
	return words.join('-');
}
