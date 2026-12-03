// Browser- and Node-compatible runner for FileFerry Container v1 canonical test vectors.
// Pure WebCrypto TypeScript (zero Svelte/DOM/Node-only imports).

import { encodeMasterSecret } from './base64url.ts';
import { fromHex, generatePatternBytes, toHex, utf8Decode, utf8Encode } from './constants.ts';
import rawVectorsData from './crypto-vectors.json' with { type: 'json' };
import { deriveTransferKeys } from './hkdf.ts';
import { parseManifest } from './manifest.ts';
import { StreamingSha256 } from './sha256.ts';
import {
	CryptoStreamError,
	decryptChunk,
	decryptChunks,
	decryptManifest,
	encryptChunk,
	encryptManifest
} from './stream.ts';
import { CryptoWorkerClient } from './worker-client.ts';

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

export interface SelfTestReport {
	positivePassed: number;
	negativePassed: number;
	usingWorker: boolean;
	vectorNames: string[];
	negativeNames: string[];
}

function assertEqual(actual: unknown, expected: unknown, label: string): void {
	if (actual !== expected) {
		throw new Error(
			`Vector assertion failed (${label}): expected ${String(expected)}, got ${String(actual)}`
		);
	}
}

function assertBytesEqual(actual: Uint8Array, expected: Uint8Array, label: string): void {
	if (actual.byteLength !== expected.byteLength) {
		throw new Error(
			`Vector length mismatch (${label}): expected ${expected.byteLength}, got ${actual.byteLength}`
		);
	}
	for (let i = 0; i < actual.byteLength; i++) {
		if (actual[i] !== expected[i]) {
			throw new Error(`Vector byte mismatch (${label}) at index ${i}`);
		}
	}
}

async function assertRejects(fn: () => Promise<unknown>, label: string): Promise<void> {
	let rejected = false;
	try {
		await fn();
	} catch {
		rejected = true;
	}
	if (!rejected) {
		throw new Error(`Expected rejection for negative vector: ${label}`);
	}
}

/**
 * Verifies 100% of positive and negative vectors in `crypto-vectors.json` using both
 * direct WebCrypto (`stream.ts`) and the off-thread `CryptoWorkerClient`.
 */
export async function runCanonicalVectorSelfTest(): Promise<SelfTestReport> {
	const worker = new CryptoWorkerClient();
	const vectorNames: string[] = [];
	const negativeNames: string[] = [];

	try {
		for (const vec of vectorsData.vectors) {
			const masterSecret = fromHex(vec.masterSecretHex);
			assertEqual(encodeMasterSecret(masterSecret), vec.masterSecretBase64Url, `${vec.name}:k`);

			const passphraseKey =
				vec.passphraseKeyHex !== null ? fromHex(vec.passphraseKeyHex) : undefined;

			// Verify through Web Worker (runs real PBKDF2 600k on passphrase vector).
			const encSession = await worker.initSession({
				transferId: vec.transferId,
				masterSecret,
				usage: 'encrypt',
				passphrase: vec.passphrase ?? undefined,
				pbkdf2Iterations: vec.pbkdf2Iterations ?? undefined
			});
			assertEqual(encSession.authHashHex, vec.derived.authHashHex, `${vec.name}:authHash`);
			assertEqual(
				encSession.authProofBase64Url,
				vec.derived.authProofBase64Url,
				`${vec.name}:authProof`
			);
			assertEqual(
				encSession.verifyWords.join('-'),
				vec.derived.verifyWords.join('-'),
				`${vec.name}:verifyWords`
			);

			const decSession = await worker.initSession({
				transferId: vec.transferId,
				masterSecret,
				usage: 'decrypt',
				passphrase: vec.passphrase ?? undefined,
				pbkdf2Iterations: vec.pbkdf2Iterations ?? undefined
			});

			// Manifest round-trip through worker + strict manifest parser.
			const encManifest = await worker.encryptManifest({
				sessionId: encSession.sessionId,
				manifestBytes: utf8Encode(vec.manifest.json),
				iv: fromHex(vec.manifest.ivHex)
			});
			assertEqual(
				toHex(encManifest.encryptedManifest),
				vec.manifest.ciphertextHex,
				`${vec.name}:manifestCt`
			);
			const decManifest = await worker.decryptManifest({
				sessionId: decSession.sessionId,
				encryptedManifest: encManifest.encryptedManifest,
				manifestIv: encManifest.manifestIv
			});
			assertEqual(utf8Decode(decManifest), vec.manifest.json, `${vec.name}:manifestPlain`);
			parseManifest(decManifest);

			// Chunk round-trip through worker (including exact 5 MiB and multi-chunk 5 MiB).
			const fullPattern =
				vec.payloadEncoding === 'pattern-u8-v1'
					? generatePatternBytes(vec.totalSize, vec.patternSeed!)
					: null;

			for (const chunk of vec.chunks) {
				const plaintext =
					'plaintextHex' in chunk
						? fromHex(chunk.plaintextHex)
						: fullPattern!.subarray(
								chunk.index * vec.chunkSize,
								chunk.index * vec.chunkSize + chunk.plaintextLength
							);
				const ct = await worker.encryptChunk({
					sessionId: encSession.sessionId,
					chunkIndex: chunk.index,
					isFinal: chunk.isFinal,
					plaintext,
					chunkSize: vec.chunkSize
				});

				if ('ciphertextHex' in chunk) {
					assertEqual(toHex(ct), chunk.ciphertextHex, `${vec.name}:chunk${chunk.index}:ct`);
				} else {
					assertEqual(ct.byteLength, chunk.ciphertextLength, `${vec.name}:chunk${chunk.index}:len`);
					assertEqual(
						toHex(ct.subarray(ct.byteLength - 16)),
						chunk.tagHex,
						`${vec.name}:chunk${chunk.index}:tag`
					);
				}
				const ctSha = new StreamingSha256().update(ct).digestHex();
				assertEqual(ctSha, chunk.ciphertextSha256, `${vec.name}:chunk${chunk.index}:sha256`);

				const pt = await worker.decryptChunk({
					sessionId: decSession.sessionId,
					chunkIndex: chunk.index,
					isFinal: chunk.isFinal,
					ciphertext: ct,
					chunkSize: vec.chunkSize
				});
				assertBytesEqual(pt, plaintext, `${vec.name}:chunk${chunk.index}:roundtrip`);
			}

			await worker.closeSession(encSession.sessionId);
			await worker.closeSession(decSession.sessionId);

			// Also verify direct non-extractable keys via stream.ts on first chunk.
			const directEnc = await deriveTransferKeys({
				masterSecret,
				transferId: vec.transferId,
				usage: 'encrypt',
				passphraseKey
			});
			const directDec = await deriveTransferKeys({
				masterSecret,
				transferId: vec.transferId,
				usage: 'decrypt',
				passphraseKey
			});
			assertEqual(directEnc.dataKey.extractable, false, `${vec.name}:nonExtractable`);
			const first = vec.chunks[0]!;
			const firstPt =
				'plaintextHex' in first
					? fromHex(first.plaintextHex)
					: fullPattern!.subarray(0, first.plaintextLength);
			const firstCt = await encryptChunk({
				keys: directEnc,
				chunkIndex: 0,
				isFinal: first.isFinal,
				plaintext: firstPt,
				chunkSize: vec.chunkSize
			});
			const firstDec = await decryptChunk({
				keys: directDec,
				chunkIndex: 0,
				isFinal: first.isFinal,
				ciphertext: firstCt,
				chunkSize: vec.chunkSize
			});
			assertBytesEqual(firstDec, firstPt, `${vec.name}:directRoundtrip`);

			vectorNames.push(vec.name);
		}

		// Negative vectors.
		const byName = new Map(vectorsData.vectors.map((v) => [v.name, v]));
		for (const neg of vectorsData.negativeVectors) {
			const src = byName.get(neg.sourceVector);
			if (!src) throw new Error(`Missing source vector: ${neg.sourceVector}`);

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
				await assertRejects(
					() =>
						decryptChunk({
							keys: decKeys,
							chunkIndex: chunk.index,
							isFinal: chunk.isFinal,
							ciphertext: tampered,
							chunkSize: src.chunkSize
						}),
					neg.name
				);
			} else if (m.kind === 'bit_flip_manifest') {
				const tampered = fromHex(src.manifest.ciphertextHex);
				tampered[m.byteOffset] = tampered[m.byteOffset]! ^ m.bitMask;
				await assertRejects(
					() =>
						decryptManifest({
							keys: decKeys,
							encryptedManifest: tampered,
							manifestIv: fromHex(src.manifest.ivHex)
						}),
					neg.name
				);
			} else if (m.kind === 'swap_chunks') {
				const chunkB = src.chunks[m.indexB]!;
				if (!('ciphertextHex' in chunkB)) throw new Error('Expected inline chunk');
				await assertRejects(
					() =>
						decryptChunk({
							keys: decKeys,
							chunkIndex: m.indexA,
							isFinal: false,
							ciphertext: fromHex(chunkB.ciphertextHex),
							chunkSize: src.chunkSize
						}),
					neg.name
				);
			} else if (m.kind === 'truncate_final_chunk') {
				const truncated = src.chunks.slice(0, -1).map((c) => {
					if (!('ciphertextHex' in c)) throw new Error('Expected inline chunk');
					return fromHex(c.ciphertextHex);
				});
				await assertRejects(async () => {
					for await (const item of decryptChunks({
						keys: decKeys,
						source: truncated,
						totalChunks: src.totalChunks,
						chunkSize: src.chunkSize
					})) {
						if (item.plaintext.byteLength < 0) break;
					}
				}, neg.name);
			} else if (m.kind === 'extra_trailing_chunk') {
				const withExtra = [
					...src.chunks.map((c) => {
						if (!('ciphertextHex' in c)) throw new Error('Expected inline chunk');
						return fromHex(c.ciphertextHex);
					}),
					fromHex(m.chunkHex)
				];
				await assertRejects(async () => {
					for await (const item of decryptChunks({
						keys: decKeys,
						source: withExtra,
						totalChunks: src.totalChunks,
						chunkSize: src.chunkSize
					})) {
						if (item.plaintext.byteLength < 0) break;
					}
				}, neg.name);
			} else if (m.kind === 'wrong_transfer_id') {
				const wrongKeys = await deriveTransferKeys({
					masterSecret,
					transferId: m.wrongTransferId,
					usage: 'decrypt'
				});
				await assertRejects(
					() =>
						decryptManifest({
							keys: wrongKeys,
							encryptedManifest: fromHex(src.manifest.ciphertextHex),
							manifestIv: fromHex(src.manifest.ivHex)
						}),
					neg.name
				);
			} else if (m.kind === 'wrong_passphrase') {
				const wrongKeys = await deriveTransferKeys({
					masterSecret,
					transferId: src.transferId,
					usage: 'decrypt',
					passphrase: m.wrongPassphrase
				});
				if (wrongKeys.authHashHex === src.derived.authHashHex) {
					throw new Error('Wrong passphrase produced identical K_auth');
				}
				await assertRejects(
					() =>
						decryptManifest({
							keys: wrongKeys,
							encryptedManifest: fromHex(src.manifest.ciphertextHex),
							manifestIv: fromHex(src.manifest.ivHex)
						}),
					neg.name
				);
			}

			// Verify encryptManifest also enforces usage when called directly.
			try {
				await encryptManifest({
					keys: decKeys,
					manifestBytes: new Uint8Array(1)
				});
				throw new Error('Expected invalid_key_usage');
			} catch (err) {
				if (!(err instanceof CryptoStreamError) || err.code !== 'invalid_key_usage') {
					throw err;
				}
			}

			negativeNames.push(neg.name);
		}

		return {
			positivePassed: vectorNames.length,
			negativePassed: negativeNames.length,
			usingWorker: worker.usingWorker,
			vectorNames,
			negativeNames
		};
	} finally {
		worker.terminate();
	}
}
