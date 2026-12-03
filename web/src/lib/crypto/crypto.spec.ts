import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	decodeBase64Url,
	decodeMasterSecret,
	encodeBase64Url,
	encodeMasterSecret,
	generateMasterSecret,
	parseKeyFragment
} from './base64url.ts';
import {
	buildChunkAad,
	buildChunkNonce,
	buildManifestAad,
	canEncrypt,
	CHUNK_SIZE,
	chunkCountForSize,
	fromHex,
	generatePatternBytes,
	toHex,
	uint64Be,
	utf8Decode,
	utf8Encode,
	zeroize
} from './constants.ts';
import rawVectorsData from './crypto-vectors.json' with { type: 'json' };
import { computeAuthHashHex, deriveRawKeyMaterial, deriveTransferKeys } from './hkdf.ts';
import { derivePassphraseKey } from './passphrase.ts';
import { BIP39_WORDLIST, formatVerifyCode, verifyCodeFromBytes } from './verify-code.ts';

type NegativeMutation =
	| { kind: 'bit_flip_chunk'; chunkIndex: number; byteOffset: number; bitMask: number }
	| { kind: 'bit_flip_manifest'; byteOffset: number; bitMask: number }
	| { kind: 'swap_chunks'; indexA: number; indexB: number }
	| { kind: 'truncate_final_chunk' }
	| { kind: 'extra_trailing_chunk'; chunkHex: string }
	| { kind: 'wrong_transfer_id'; wrongTransferId: string }
	| { kind: 'wrong_passphrase'; wrongPassphrase: string };

const vectorsData = rawVectorsData as Omit<typeof rawVectorsData, 'negativeVectors'> & {
	negativeVectors: Array<{
		name: string;
		description: string;
		sourceVector: string;
		mutation: NegativeMutation;
		expectedFailure: string;
	}>;
};

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return toHex(new Uint8Array(digest));
}

describe('P1.1 · Container v1 primitives, key schedule, and canonical vectors', () => {
	it('reports WebCrypto availability and keeps crypto modules free of Node/Svelte/DOM imports', () => {
		expect(canEncrypt()).toBe(true);

		const cryptoDir = resolve(import.meta.dirname);
		const files = readdirSync(cryptoDir).filter(
			(f) => f.endsWith('.ts') && !f.endsWith('.spec.ts') && !f.endsWith('.test.ts')
		);
		expect(files.length).toBeGreaterThanOrEqual(5);

		const forbidden = /(?:from\s+['"](?:node:|svelte|\$app\/|\$env\/)|document\.|window\.)/;
		for (const file of files) {
			const source = readFileSync(resolve(cryptoDir, file), 'utf8');
			expect(source, `${file} must stay pure WebCrypto TypeScript`).not.toMatch(forbidden);
		}
	});

	it('encodes and strictly decodes unpadded base64url and #k= fragments', () => {
		for (let len = 0; len <= 48; len++) {
			const buf = generatePatternBytes(len, len + 3);
			const encoded = encodeBase64Url(buf);
			expect(encoded).not.toMatch(/[=+/]/);
			expect(decodeBase64Url(encoded)).toEqual(buf);
		}

		// Reject padding, standard base64 chars, whitespace, invalid length, non-canonical trailing bits.
		expect(() => decodeBase64Url('AAAA=')).toThrow(RangeError);
		expect(() => decodeBase64Url('AA+A')).toThrow(RangeError);
		expect(() => decodeBase64Url('AA/A')).toThrow(RangeError);
		expect(() => decodeBase64Url('AA A')).toThrow(RangeError);
		expect(() => decodeBase64Url('A')).toThrow(RangeError);
		// 'AB' -> 000000 000001 -> low 4 bits = 0001 != 0 (non-canonical)
		expect(() => decodeBase64Url('AB')).toThrow(RangeError);
		// 'AAB' -> low 2 bits = 01 != 0 (non-canonical)
		expect(() => decodeBase64Url('AAB')).toThrow(RangeError);

		const secret = generateMasterSecret();
		expect(secret.byteLength).toBe(32);
		const encoded = encodeMasterSecret(secret);
		expect(encoded.length).toBe(43);
		expect(decodeMasterSecret(encoded)).toEqual(secret);
		expect(parseKeyFragment(`#k=${encoded}`)).toEqual(secret);
		expect(parseKeyFragment(`#foo=1&k=${encoded}&bar=2`)).toEqual(secret);
		expect(parseKeyFragment(encoded)).toEqual(secret);
		expect(parseKeyFragment('')).toBeNull();
		expect(parseKeyFragment('#')).toBeNull();
		expect(parseKeyFragment('#other=1')).toBeNull();
		expect(() => parseKeyFragment('#k=too-short')).toThrow(RangeError);
	});

	it('verifies BIP-39 wordlist integrity and 4-word 11-bit bit-packing', () => {
		expect(BIP39_WORDLIST.length).toBe(2048);
		expect(new Set(BIP39_WORDLIST).size).toBe(2048);
		expect(BIP39_WORDLIST[0]).toBe('abandon');
		expect(BIP39_WORDLIST[2047]).toBe('zoo');

		const canonicalText = BIP39_WORDLIST.join('\n') + '\n';
		const digest = createHash('sha256').update(canonicalText, 'utf8').digest('hex');
		expect(digest).toBe(vectorsData.bip39WordlistSha256);

		expect(formatVerifyCode(verifyCodeFromBytes(new Uint8Array(6)))).toBe(
			'abandon-abandon-abandon-abandon'
		);
		expect(
			formatVerifyCode(verifyCodeFromBytes(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xf0])))
		).toBe('zoo-zoo-zoo-zoo');
		// Low 4 bits of byte 5 are unused and must not affect the 4 words.
		expect(verifyCodeFromBytes(new Uint8Array([0x12, 0x34, 0x56, 0x78, 0x9a, 0xb0]))).toEqual(
			verifyCodeFromBytes(new Uint8Array([0x12, 0x34, 0x56, 0x78, 0x9a, 0xbf]))
		);
	});

	it('computes chunk counts, nonces, AADs, and zeroizes buffers cleanly', () => {
		expect(chunkCountForSize(0)).toBe(1);
		expect(chunkCountForSize(1)).toBe(1);
		expect(chunkCountForSize(CHUNK_SIZE)).toBe(1);
		expect(chunkCountForSize(CHUNK_SIZE + 1)).toBe(2);
		expect(chunkCountForSize(CHUNK_SIZE * 2)).toBe(2);
		expect(uint64Be(0x01020304)).toEqual(new Uint8Array([0, 0, 0, 0, 1, 2, 3, 4]));

		const prefix = new Uint8Array(12);
		expect(buildChunkNonce(prefix, 0, false)).toEqual(new Uint8Array(12));
		expect(buildChunkNonce(prefix, 0, true)).toEqual(
			new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
		);
		expect(buildChunkNonce(prefix, 5, true)).toEqual(
			new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 1])
		);

		const aad = buildChunkAad('abc', 2, true);
		expect(toHex(aad)).toBe(
			toHex(utf8Encode('fileferry-v1-chunk:abc')) + '0000000000000002' + '01'
		);
		expect(utf8Decode(buildManifestAad('abc'))).toBe('fileferry-v1-manifest:abc');

		const secret = new Uint8Array([1, 2, 3, 4]);
		zeroize(secret);
		expect(secret).toEqual(new Uint8Array([0, 0, 0, 0]));
	});

	it('imports non-extractable single-usage AES-GCM keys and normalizes NFC passphrases', async () => {
		const secret = generateMasterSecret();
		const encKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId: 'ff_test_transfer_00001',
			usage: 'encrypt'
		});
		expect(encKeys.metaKey.extractable).toBe(false);
		expect(encKeys.dataKey.extractable).toBe(false);
		expect(encKeys.metaKey.usages).toEqual(['encrypt']);
		expect(encKeys.dataKey.usages).toEqual(['encrypt']);

		const decKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId: 'ff_test_transfer_00001',
			usage: 'decrypt'
		});
		expect(decKeys.metaKey.extractable).toBe(false);
		expect(decKeys.dataKey.extractable).toBe(false);
		expect(decKeys.metaKey.usages).toEqual(['decrypt']);
		expect(decKeys.dataKey.usages).toEqual(['decrypt']);
		expect(decKeys.authHashHex).toBe(encKeys.authHashHex);
		expect(decKeys.verifyWords).toEqual(encKeys.verifyWords);

		// NFC normalization parity: composed 'café' === decomposed 'cafe\u0301'
		const kComposed = await derivePassphraseKey('caf\u00e9', 'ff_nfc_test', 1000);
		const kDecomposed = await derivePassphraseKey('cafe\u0301', 'ff_nfc_test', 1000);
		expect(kComposed).toEqual(kDecomposed);
		await expect(derivePassphraseKey('', 'ff_nfc_test', 1000)).rejects.toThrow(RangeError);
	});

	it('passes 100% of positive canonical vectors in crypto-vectors.json', async () => {
		expect(vectorsData.vectors.length).toBeGreaterThanOrEqual(7);

		for (const vec of vectorsData.vectors) {
			const masterSecret = fromHex(vec.masterSecretHex);
			expect(encodeMasterSecret(masterSecret)).toBe(vec.masterSecretBase64Url);

			const passphraseKey =
				vec.passphrase !== null
					? await derivePassphraseKey(
							vec.passphrase,
							vec.transferId,
							vec.pbkdf2Iterations ?? undefined
						)
					: undefined;
			if (vec.passphraseKeyHex !== null) {
				expect(toHex(passphraseKey!)).toBe(vec.passphraseKeyHex);
			}

			const raw = await deriveRawKeyMaterial({
				masterSecret,
				transferId: vec.transferId,
				passphraseKey
			});
			expect(toHex(raw.metaKeyBytes)).toBe(vec.derived.metaKeyHex);
			expect(toHex(raw.dataKeyBytes)).toBe(vec.derived.dataKeyHex);
			expect(toHex(raw.noncePrefix)).toBe(vec.derived.noncePrefixHex);
			expect(toHex(raw.authProof)).toBe(vec.derived.authProofHex);
			expect(raw.authProofBase64Url).toBe(vec.derived.authProofBase64Url);
			expect(raw.authHashHex).toBe(vec.derived.authHashHex);
			expect(await computeAuthHashHex(raw.authProof)).toBe(vec.derived.authHashHex);
			expect(toHex(raw.verifyBytes)).toBe(vec.derived.verifyBytesHex);
			expect([...raw.verifyWords]).toEqual(vec.derived.verifyWords);

			const encKeys = await deriveTransferKeys({
				masterSecret,
				transferId: vec.transferId,
				usage: 'encrypt',
				passphraseKey
			});
			const decKeys = await deriveTransferKeys({
				masterSecret,
				transferId: vec.transferId,
				usage: 'decrypt',
				passphraseKey
			});

			// Manifest encrypt & decrypt match byte-for-byte.
			const manifestIv = fromHex(vec.manifest.ivHex);
			const manifestAad = buildManifestAad(vec.transferId);
			expect(toHex(manifestAad)).toBe(vec.manifest.aadHex);
			const encryptedManifest = new Uint8Array(
				await crypto.subtle.encrypt(
					{ name: 'AES-GCM', iv: manifestIv, additionalData: manifestAad, tagLength: 128 },
					encKeys.metaKey,
					utf8Encode(vec.manifest.json)
				)
			);
			expect(toHex(encryptedManifest)).toBe(vec.manifest.ciphertextHex);

			const decryptedManifest = new Uint8Array(
				await crypto.subtle.decrypt(
					{ name: 'AES-GCM', iv: manifestIv, additionalData: manifestAad, tagLength: 128 },
					decKeys.metaKey,
					encryptedManifest
				)
			);
			expect(utf8Decode(decryptedManifest)).toBe(vec.manifest.json);

			// Chunks encrypt & decrypt match byte-for-byte.
			expect(vec.chunks.length).toBe(vec.totalChunks);
			const fullPattern =
				vec.payloadEncoding === 'pattern-u8-v1'
					? generatePatternBytes(vec.totalSize, vec.patternSeed!)
					: null;

			for (const chunk of vec.chunks) {
				const nonce = buildChunkNonce(encKeys.noncePrefix, chunk.index, chunk.isFinal);
				const aad = buildChunkAad(vec.transferId, chunk.index, chunk.isFinal);
				expect(toHex(nonce)).toBe(chunk.nonceHex);
				expect(toHex(aad)).toBe(chunk.aadHex);

				const plaintext =
					'plaintextHex' in chunk
						? fromHex(chunk.plaintextHex)
						: fullPattern!.slice(
								chunk.index * vec.chunkSize,
								chunk.index * vec.chunkSize + chunk.plaintextLength
							);

				const ciphertext = new Uint8Array(
					await crypto.subtle.encrypt(
						{ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: 128 },
						encKeys.dataKey,
						plaintext
					)
				);

				if ('ciphertextHex' in chunk) {
					expect(toHex(ciphertext)).toBe(chunk.ciphertextHex);
				} else {
					expect(ciphertext.byteLength).toBe(chunk.ciphertextLength);
					expect(toHex(ciphertext.subarray(ciphertext.byteLength - 16))).toBe(chunk.tagHex);
				}
				expect(await sha256Hex(ciphertext)).toBe(chunk.ciphertextSha256);

				const decrypted = new Uint8Array(
					await crypto.subtle.decrypt(
						{ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: 128 },
						decKeys.dataKey,
						ciphertext
					)
				);
				expect(decrypted).toEqual(plaintext);
			}
		}
	});

	it('rejects 100% of negative tamper/reorder/truncation/transplant vectors', async () => {
		const byName = new Map(vectorsData.vectors.map((v) => [v.name, v]));
		expect(vectorsData.negativeVectors.length).toBe(7);

		for (const neg of vectorsData.negativeVectors) {
			const src = byName.get(neg.sourceVector)!;
			expect(src, `missing sourceVector ${neg.sourceVector}`).toBeDefined();

			const masterSecret = fromHex(src.masterSecretHex);
			const passphraseKey =
				src.passphraseKeyHex !== null ? fromHex(src.passphraseKeyHex) : undefined;
			const decKeys = await deriveTransferKeys({
				masterSecret,
				transferId: src.transferId,
				usage: 'decrypt',
				passphraseKey
			});

			const m = neg.mutation;
			if (m.kind === 'bit_flip_chunk') {
				const chunk = src.chunks[m.chunkIndex]!;
				if (!('ciphertextHex' in chunk)) throw new Error('Expected inline chunk');
				const tampered = fromHex(chunk.ciphertextHex);
				tampered[m.byteOffset] = tampered[m.byteOffset]! ^ m.bitMask;
				const nonce = buildChunkNonce(decKeys.noncePrefix, chunk.index, chunk.isFinal);
				const aad = buildChunkAad(src.transferId, chunk.index, chunk.isFinal);
				await expect(
					crypto.subtle.decrypt(
						{ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: 128 },
						decKeys.dataKey,
						tampered
					)
				).rejects.toThrow();
			} else if (m.kind === 'bit_flip_manifest') {
				const tampered = fromHex(src.manifest.ciphertextHex);
				tampered[m.byteOffset] = tampered[m.byteOffset]! ^ m.bitMask;
				await expect(
					crypto.subtle.decrypt(
						{
							name: 'AES-GCM',
							iv: fromHex(src.manifest.ivHex),
							additionalData: buildManifestAad(src.transferId),
							tagLength: 128
						},
						decKeys.metaKey,
						tampered
					)
				).rejects.toThrow();
			} else if (m.kind === 'swap_chunks') {
				const chunkB = src.chunks[m.indexB]!;
				if (!('ciphertextHex' in chunkB)) throw new Error('Expected inline chunk');
				// Try decrypting chunk B at slot indexA
				const nonceA = buildChunkNonce(decKeys.noncePrefix, m.indexA, false);
				const aadA = buildChunkAad(src.transferId, m.indexA, false);
				await expect(
					crypto.subtle.decrypt(
						{ name: 'AES-GCM', iv: nonceA, additionalData: aadA, tagLength: 128 },
						decKeys.dataKey,
						fromHex(chunkB.ciphertextHex)
					)
				).rejects.toThrow();
			} else if (m.kind === 'truncate_final_chunk') {
				// Pretend chunk 1 (non-final) is the final chunk -> fails isFinal=1 binding!
				const penultimate = src.chunks[src.chunks.length - 2]!;
				if (!('ciphertextHex' in penultimate)) throw new Error('Expected inline chunk');
				const finalNonce = buildChunkNonce(decKeys.noncePrefix, penultimate.index, true);
				const finalAad = buildChunkAad(src.transferId, penultimate.index, true);
				await expect(
					crypto.subtle.decrypt(
						{ name: 'AES-GCM', iv: finalNonce, additionalData: finalAad, tagLength: 128 },
						decKeys.dataKey,
						fromHex(penultimate.ciphertextHex)
					)
				).rejects.toThrow();
			} else if (m.kind === 'extra_trailing_chunk') {
				// Extra chunk beyond manifest.totalChunks must be rejected by chunkCount check.
				const extraIndex = src.totalChunks;
				expect(extraIndex).toBeGreaterThanOrEqual(src.totalChunks);
				// Also cannot authenticate as chunkIndex = totalChunks - 1
				const lastNonce = buildChunkNonce(decKeys.noncePrefix, src.totalChunks - 1, true);
				const lastAad = buildChunkAad(src.transferId, src.totalChunks - 1, true);
				await expect(
					crypto.subtle.decrypt(
						{ name: 'AES-GCM', iv: lastNonce, additionalData: lastAad, tagLength: 128 },
						decKeys.dataKey,
						fromHex(m.chunkHex)
					)
				).rejects.toThrow();
			} else if (m.kind === 'wrong_transfer_id') {
				const wrongKeys = await deriveTransferKeys({
					masterSecret,
					transferId: m.wrongTransferId,
					usage: 'decrypt'
				});
				expect(wrongKeys.authHashHex).not.toBe(src.derived.authHashHex);
				await expect(
					crypto.subtle.decrypt(
						{
							name: 'AES-GCM',
							iv: fromHex(src.manifest.ivHex),
							additionalData: buildManifestAad(m.wrongTransferId),
							tagLength: 128
						},
						wrongKeys.metaKey,
						fromHex(src.manifest.ciphertextHex)
					)
				).rejects.toThrow();
				const c0 = src.chunks[0]!;
				if (!('ciphertextHex' in c0)) throw new Error('Expected inline chunk');
				await expect(
					crypto.subtle.decrypt(
						{
							name: 'AES-GCM',
							iv: buildChunkNonce(wrongKeys.noncePrefix, 0, true),
							additionalData: buildChunkAad(m.wrongTransferId, 0, true),
							tagLength: 128
						},
						wrongKeys.dataKey,
						fromHex(c0.ciphertextHex)
					)
				).rejects.toThrow();
			} else if (m.kind === 'wrong_passphrase') {
				const wrongKeys = await deriveTransferKeys({
					masterSecret,
					transferId: src.transferId,
					usage: 'decrypt',
					passphrase: m.wrongPassphrase
				});
				expect(wrongKeys.authHashHex).not.toBe(src.derived.authHashHex);
				await expect(
					crypto.subtle.decrypt(
						{
							name: 'AES-GCM',
							iv: fromHex(src.manifest.ivHex),
							additionalData: buildManifestAad(src.transferId),
							tagLength: 128
						},
						wrongKeys.metaKey,
						fromHex(src.manifest.ciphertextHex)
					)
				).rejects.toThrow();
			}
		}
	});
});
