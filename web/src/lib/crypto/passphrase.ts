// Optional passphrase mixing via PBKDF2-SHA-256 (600,000 iterations).
// Pure TypeScript + WebCrypto (zero Svelte/DOM/Node-only imports).

import {
	assertCanEncrypt,
	assertTransferId,
	PASSPHRASE_SALT_PREFIX,
	PBKDF2_ITERATIONS,
	PBKDF2_KEY_BYTES,
	utf8Encode,
	zeroize
} from './constants.ts';

/**
 * Derives a 32-byte `K_pass` from a non-empty UTF-8 NFC-normalized passphrase using
 * PBKDF2-SHA-256 with salt `"fileferry-v1-passphrase:" + transferId`.
 */
export async function derivePassphraseKey(
	passphrase: string,
	transferId: string,
	iterations: number = PBKDF2_ITERATIONS
): Promise<Uint8Array<ArrayBuffer>> {
	const subtle = assertCanEncrypt();
	assertTransferId(transferId);

	if (passphrase.length === 0) {
		throw new RangeError('Passphrase must be non-empty.');
	}
	if (!Number.isSafeInteger(iterations) || iterations < 1) {
		throw new RangeError(`Invalid PBKDF2 iteration count: ${iterations}`);
	}

	const normalized = passphrase.normalize('NFC');
	const passwordBytes = utf8Encode(normalized);
	const salt = utf8Encode(PASSPHRASE_SALT_PREFIX + transferId);

	try {
		const baseKey = await subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveBits']);
		const bits = await subtle.deriveBits(
			{
				name: 'PBKDF2',
				hash: 'SHA-256',
				salt,
				iterations
			},
			baseKey,
			PBKDF2_KEY_BYTES * 8
		);
		return new Uint8Array(bits);
	} finally {
		zeroize(passwordBytes);
	}
}
