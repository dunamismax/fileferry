// FileFerry Container v1 HKDF-SHA-256 key schedule and K_auth hashing.
// Pure TypeScript + WebCrypto (zero Svelte/DOM/Node-only imports).

import { encodeBase64Url } from './base64url.ts';
import {
	AES_KEY_BYTES,
	assertCanEncrypt,
	assertTransferId,
	AUTH_HASH_PREFIX,
	AUTH_PROOF_BYTES,
	concatBytes,
	HKDF_INFO_AUTH_PREFIX,
	HKDF_INFO_DATA_PREFIX,
	HKDF_INFO_META_PREFIX,
	HKDF_INFO_NONCE_PREFIX,
	HKDF_INFO_VERIFY_PREFIX,
	MASTER_KEY_BYTES,
	NONCE_PREFIX_BYTES,
	PBKDF2_ITERATIONS,
	PBKDF2_KEY_BYTES,
	toBufferSource,
	toHex,
	utf8Encode,
	VERIFY_DERIVED_BYTES,
	zeroize
} from './constants.ts';
import { derivePassphraseKey } from './passphrase.ts';
import { type VerifyCode, verifyCodeFromBytes } from './verify-code.ts';

export type KeyUsageMode = 'encrypt' | 'decrypt';

export interface RawTransferKeyMaterial {
	metaKeyBytes: Uint8Array<ArrayBuffer>;
	dataKeyBytes: Uint8Array<ArrayBuffer>;
	noncePrefix: Uint8Array<ArrayBuffer>;
	authProof: Uint8Array<ArrayBuffer>;
	authProofBase64Url: string;
	authHashHex: string;
	verifyBytes: Uint8Array<ArrayBuffer>;
	verifyWords: VerifyCode;
}

export interface TransferKeys {
	transferId: string;
	usage: KeyUsageMode;
	metaKey: CryptoKey;
	dataKey: CryptoKey;
	noncePrefix: Uint8Array<ArrayBuffer>;
	authProof: Uint8Array<ArrayBuffer>;
	authProofBase64Url: string;
	authHashHex: string;
	verifyWords: VerifyCode;
}

/**
 * Computes the server-stored download authorization hash:
 * `lowercase_hex(SHA-256(UTF-8("fileferry-v1-auth-hash:") || K_auth))`
 */
export async function computeAuthHashHex(authProof: Uint8Array): Promise<string> {
	const subtle = assertCanEncrypt();
	if (authProof.byteLength !== AUTH_PROOF_BYTES) {
		throw new RangeError(`Expected ${AUTH_PROOF_BYTES}-byte K_auth, got ${authProof.byteLength}.`);
	}
	const input = concatBytes(utf8Encode(AUTH_HASH_PREFIX), authProof);
	const digest = await subtle.digest('SHA-256', input);
	return toHex(new Uint8Array(digest));
}

async function hkdfExpand(
	subtle: SubtleCrypto,
	baseKey: CryptoKey,
	salt: Uint8Array<ArrayBuffer>,
	info: string,
	byteLength: number
): Promise<Uint8Array<ArrayBuffer>> {
	const bits = await subtle.deriveBits(
		{
			name: 'HKDF',
			hash: 'SHA-256',
			salt,
			info: utf8Encode(info)
		},
		baseKey,
		byteLength * 8
	);
	return new Uint8Array(bits);
}

/**
 * Derives raw Container v1 key material via HKDF-SHA-256.
 * Callers that only need WebCrypto CryptoKeys should prefer `deriveTransferKeys()`,
 * which imports `K_meta` and `K_data` as non-extractable single-usage keys and zeroes raw bytes.
 */
export async function deriveRawKeyMaterial(params: {
	masterSecret: Uint8Array;
	transferId: string;
	passphraseKey?: Uint8Array;
}): Promise<RawTransferKeyMaterial> {
	const subtle = assertCanEncrypt();
	const { masterSecret, transferId, passphraseKey } = params;

	assertTransferId(transferId);
	if (masterSecret.byteLength !== MASTER_KEY_BYTES) {
		throw new RangeError(
			`Expected ${MASTER_KEY_BYTES}-byte masterSecret, got ${masterSecret.byteLength}.`
		);
	}
	if (passphraseKey && passphraseKey.byteLength !== PBKDF2_KEY_BYTES) {
		throw new RangeError(
			`Expected ${PBKDF2_KEY_BYTES}-byte passphraseKey, got ${passphraseKey.byteLength}.`
		);
	}

	const ikm = passphraseKey
		? concatBytes(masterSecret, passphraseKey)
		: toBufferSource(masterSecret);
	const ownsIkmCopy = Boolean(passphraseKey) || ikm !== masterSecret;
	const salt = utf8Encode(transferId);

	try {
		const baseKey = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
		const [metaKeyBytes, dataKeyBytes, noncePrefix, authProof, verifyBytes] = await Promise.all([
			hkdfExpand(subtle, baseKey, salt, HKDF_INFO_META_PREFIX + transferId, AES_KEY_BYTES),
			hkdfExpand(subtle, baseKey, salt, HKDF_INFO_DATA_PREFIX + transferId, AES_KEY_BYTES),
			hkdfExpand(subtle, baseKey, salt, HKDF_INFO_NONCE_PREFIX + transferId, NONCE_PREFIX_BYTES),
			hkdfExpand(subtle, baseKey, salt, HKDF_INFO_AUTH_PREFIX + transferId, AUTH_PROOF_BYTES),
			hkdfExpand(subtle, baseKey, salt, HKDF_INFO_VERIFY_PREFIX + transferId, VERIFY_DERIVED_BYTES)
		]);

		const authProofBase64Url = encodeBase64Url(authProof);
		const authHashHex = await computeAuthHashHex(authProof);
		const verifyWords = verifyCodeFromBytes(verifyBytes);

		return {
			metaKeyBytes,
			dataKeyBytes,
			noncePrefix,
			authProof,
			authProofBase64Url,
			authHashHex,
			verifyBytes,
			verifyWords
		};
	} finally {
		if (ownsIkmCopy) {
			zeroize(ikm);
		}
	}
}

/**
 * Derives non-extractable, single-usage (`'encrypt'` OR `'decrypt'`) WebCrypto `CryptoKey`s
 * for a Container v1 transfer, zeroing all intermediate raw key buffers immediately.
 */
export async function deriveTransferKeys(params: {
	masterSecret: Uint8Array;
	transferId: string;
	usage: KeyUsageMode;
	passphrase?: string;
	passphraseKey?: Uint8Array;
	pbkdf2Iterations?: number;
}): Promise<TransferKeys> {
	const subtle = assertCanEncrypt();
	const { masterSecret, transferId, usage, passphrase, passphraseKey, pbkdf2Iterations } = params;

	let derivedPassKey: Uint8Array<ArrayBuffer> | undefined;
	try {
		const effectivePassKey =
			passphraseKey ??
			(passphrase && passphrase.length > 0
				? (derivedPassKey = await derivePassphraseKey(
						passphrase,
						transferId,
						pbkdf2Iterations ?? PBKDF2_ITERATIONS
					))
				: undefined);

		const raw = await deriveRawKeyMaterial({
			masterSecret,
			transferId,
			passphraseKey: effectivePassKey
		});

		try {
			const [metaKey, dataKey] = await Promise.all([
				subtle.importKey('raw', raw.metaKeyBytes, { name: 'AES-GCM', length: 256 }, false, [usage]),
				subtle.importKey('raw', raw.dataKeyBytes, { name: 'AES-GCM', length: 256 }, false, [usage])
			]);

			return {
				transferId,
				usage,
				metaKey,
				dataKey,
				noncePrefix: raw.noncePrefix,
				authProof: raw.authProof,
				authProofBase64Url: raw.authProofBase64Url,
				authHashHex: raw.authHashHex,
				verifyWords: raw.verifyWords
			};
		} finally {
			zeroize(raw.metaKeyBytes);
			zeroize(raw.dataKeyBytes);
			zeroize(raw.verifyBytes);
		}
	} finally {
		zeroize(derivedPassKey);
	}
}
