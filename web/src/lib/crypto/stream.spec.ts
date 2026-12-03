import { describe, expect, it } from 'vitest';
import { generateMasterSecret } from './base64url.ts';
import {
	CHUNK_SIZE,
	chunkCountForSize,
	fromHex,
	generatePatternBytes,
	toHex,
	utf8Decode,
	utf8Encode
} from './constants.ts';
import rawVectorsData from './crypto-vectors.json' with { type: 'json' };
import {
	CryptoWorkerSessionHost,
	type WorkerRequest,
	type WorkerResponse
} from './crypto.worker.ts';
import { deriveTransferKeys } from './hkdf.ts';
import {
	CryptoStreamError,
	decryptChunk,
	decryptChunks,
	decryptManifest,
	encryptChunk,
	encryptChunks,
	encryptManifest,
	sliceSourceIntoChunks
} from './stream.ts';
import { CryptoWorkerClient, type WorkerPortLike } from './worker-client.ts';

function createMockWorkerPort(options?: { delayMs?: number }): {
	port: WorkerPortLike;
	transferredCounts: number[];
	wasTerminated: () => boolean;
} {
	const host = new CryptoWorkerSessionHost();
	const listeners = new Set<(event: { data: WorkerResponse }) => void>();
	const transferredCounts: number[] = [];
	let terminated = false;

	const port: WorkerPortLike = {
		postMessage(message: WorkerRequest, transfer?: Transferable[]) {
			if (terminated) return;
			transferredCounts.push(transfer?.length ?? 0);
			const run = async () => {
				if (options?.delayMs) {
					await new Promise((r) => setTimeout(r, options.delayMs));
				}
				if (terminated) return;
				const { response } = await host.handle(message);
				if (terminated) return;
				for (const listener of listeners) {
					listener({ data: response });
				}
			};
			void run();
		},
		addEventListener(type, listener) {
			if (type === 'message') {
				listeners.add(listener as (event: { data: WorkerResponse }) => void);
			}
		},
		terminate() {
			terminated = true;
			host.clear();
			listeners.clear();
		}
	};

	return { port, transferredCounts, wasTerminated: () => terminated };
}

async function drain(iterable: AsyncIterable<unknown>): Promise<number> {
	let count = 0;
	for await (const item of iterable) {
		if (item !== undefined) count += 1;
	}
	return count;
}

describe('P1.2 · Streaming chunked AES-256-GCM engine & Web Worker offload', () => {
	it('re-chunks arbitrary streams cleanly across 0, 1, exact boundary, and multi-chunk sizes', async () => {
		const chunkSize = 64;
		for (const totalSize of [0, 1, 63, 64, 65, 128, 193]) {
			const input = generatePatternBytes(totalSize, totalSize + 11);

			// Feed irregular slice sizes (7, 19, 31 bytes) to test accumulation.
			async function* irregularSource(): AsyncGenerator<Uint8Array> {
				const steps = [7, 19, 31, 13, 29];
				let pos = 0;
				let stepIdx = 0;
				while (pos < input.byteLength) {
					const step = steps[stepIdx++ % steps.length]!;
					yield input.subarray(pos, Math.min(pos + step, input.byteLength));
					pos += step;
				}
			}

			const chunks: Uint8Array[] = [];
			for await (const chunk of sliceSourceIntoChunks(irregularSource(), chunkSize)) {
				chunks.push(chunk);
			}
			expect(chunks.length).toBe(chunkCountForSize(totalSize, chunkSize));

			const reassembled = new Uint8Array(totalSize);
			let offset = 0;
			for (const chunk of chunks) {
				reassembled.set(chunk, offset);
				offset += chunk.byteLength;
			}
			expect(offset).toBe(totalSize);
			expect(reassembled).toEqual(input);
		}
	});

	it('matches 100% of crypto-vectors.json through stream.ts encrypt/decrypt helpers', async () => {
		for (const vec of rawVectorsData.vectors) {
			const masterSecret = fromHex(vec.masterSecretHex);
			const passphraseKey =
				vec.passphraseKeyHex !== null ? fromHex(vec.passphraseKeyHex) : undefined;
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

			const { encryptedManifest, manifestIv } = await encryptManifest({
				keys: encKeys,
				manifestBytes: utf8Encode(vec.manifest.json),
				iv: fromHex(vec.manifest.ivHex)
			});
			expect(toHex(encryptedManifest)).toBe(vec.manifest.ciphertextHex);
			const plainManifest = await decryptManifest({
				keys: decKeys,
				encryptedManifest,
				manifestIv
			});
			expect(utf8Decode(plainManifest)).toBe(vec.manifest.json);

			const fullPattern =
				vec.payloadEncoding === 'pattern-u8-v1'
					? generatePatternBytes(vec.totalSize, vec.patternSeed!)
					: null;

			async function* plaintextChunks(): AsyncGenerator<Uint8Array> {
				for (const chunk of vec.chunks) {
					if ('plaintextHex' in chunk) {
						yield fromHex(chunk.plaintextHex);
					} else {
						yield fullPattern!.subarray(
							chunk.index * vec.chunkSize,
							chunk.index * vec.chunkSize + chunk.plaintextLength
						);
					}
				}
			}

			const encryptedList: Uint8Array[] = [];
			for await (const enc of encryptChunks({
				keys: encKeys,
				source: plaintextChunks(),
				totalChunks: vec.totalChunks,
				chunkSize: vec.chunkSize
			})) {
				const expected = vec.chunks[enc.index]!;
				expect(enc.isFinal).toBe(expected.isFinal);
				if ('ciphertextHex' in expected) {
					expect(toHex(enc.ciphertext)).toBe(expected.ciphertextHex);
				} else {
					expect(enc.ciphertext.byteLength).toBe(expected.ciphertextLength);
					expect(toHex(enc.ciphertext.subarray(enc.ciphertext.byteLength - 16))).toBe(
						expected.tagHex
					);
				}
				encryptedList.push(enc.ciphertext);
			}

			let decryptedTotal = 0;
			for await (const dec of decryptChunks({
				keys: decKeys,
				source: encryptedList,
				totalChunks: vec.totalChunks,
				chunkSize: vec.chunkSize
			})) {
				decryptedTotal += dec.plaintext.byteLength;
			}
			expect(decryptedTotal).toBe(vec.totalSize);
		}
	});

	it('rejects every tamper, reorder, truncation, trailing, usage, and transplant failure cleanly', async () => {
		const secret = generateMasterSecret();
		const transferId = 'ff_stream_neg_000001';
		const chunkSize = 64;
		const encKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId,
			usage: 'encrypt'
		});
		const decKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId,
			usage: 'decrypt'
		});
		const otherDecKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId: 'ff_stream_other_0002',
			usage: 'decrypt'
		});

		const chunks = [
			generatePatternBytes(64, 1),
			generatePatternBytes(64, 2),
			generatePatternBytes(17, 3)
		];
		const encrypted: Uint8Array[] = [];
		for await (const c of encryptChunks({
			keys: encKeys,
			source: chunks,
			totalChunks: 3,
			chunkSize
		})) {
			encrypted.push(c.ciphertext);
		}

		// Wrong key usage rejected.
		await expect(
			encryptChunk({ keys: decKeys, chunkIndex: 0, isFinal: true, plaintext: new Uint8Array(1) })
		).rejects.toMatchObject({ code: 'invalid_key_usage' });
		await expect(
			decryptChunk({ keys: encKeys, chunkIndex: 0, isFinal: true, ciphertext: encrypted[0]! })
		).rejects.toMatchObject({ code: 'invalid_key_usage' });

		// Non-final short chunk rejected on encrypt.
		await expect(
			encryptChunk({
				keys: encKeys,
				chunkIndex: 0,
				isFinal: false,
				plaintext: new Uint8Array(10),
				chunkSize
			})
		).rejects.toMatchObject({ code: 'non_final_chunk_short' });

		// Oversized plaintext or ciphertext rejected.
		await expect(
			encryptChunk({
				keys: encKeys,
				chunkIndex: 0,
				isFinal: true,
				plaintext: new Uint8Array(65),
				chunkSize
			})
		).rejects.toMatchObject({ code: 'chunk_too_large' });
		await expect(
			decryptChunk({
				keys: decKeys,
				chunkIndex: 0,
				isFinal: true,
				ciphertext: new Uint8Array(15),
				chunkSize
			})
		).rejects.toMatchObject({ code: 'chunk_too_small' });

		// 1-bit flip rejected.
		const flipped = encrypted[1]!.slice();
		flipped[5] = flipped[5]! ^ 0x04;
		await expect(
			decryptChunk({ keys: decKeys, chunkIndex: 1, isFinal: false, ciphertext: flipped, chunkSize })
		).rejects.toMatchObject({ code: 'chunk_auth_failed' });

		// Swapped chunks rejected.
		await expect(
			drain(
				decryptChunks({
					keys: decKeys,
					source: [encrypted[1]!, encrypted[0]!, encrypted[2]!],
					totalChunks: 3,
					chunkSize
				})
			)
		).rejects.toMatchObject({ code: 'chunk_auth_failed' });

		// Truncated stream (missing final chunk) rejected.
		await expect(
			drain(
				decryptChunks({
					keys: decKeys,
					source: [encrypted[0]!, encrypted[1]!],
					totalChunks: 3,
					chunkSize
				})
			)
		).rejects.toMatchObject({ code: 'missing_final_chunk' });

		// Truncation claiming chunk 1 is final rejected (isFinal mismatch).
		await expect(
			drain(
				decryptChunks({
					keys: decKeys,
					source: [encrypted[0]!, encrypted[1]!],
					totalChunks: 2,
					chunkSize
				})
			)
		).rejects.toMatchObject({ code: 'chunk_auth_failed' });

		// Extra trailing chunk rejected.
		await expect(
			drain(
				decryptChunks({
					keys: decKeys,
					source: [...encrypted, encrypted[2]!],
					totalChunks: 3,
					chunkSize
				})
			)
		).rejects.toMatchObject({ code: 'unexpected_trailing_chunk' });

		// Zero chunks rejected.
		await expect(
			drain(
				decryptChunks({
					keys: decKeys,
					source: [],
					totalChunks: 0,
					chunkSize
				})
			)
		).rejects.toMatchObject({ code: 'invalid_chunk_count' });

		// Cross-transfer transplant rejected.
		await expect(
			decryptChunk({
				keys: otherDecKeys,
				chunkIndex: 0,
				isFinal: false,
				ciphertext: encrypted[0]!,
				chunkSize
			})
		).rejects.toMatchObject({ code: 'chunk_auth_failed' });

		// Tampered manifest or wrong IV length rejected.
		const { encryptedManifest, manifestIv } = await encryptManifest({
			keys: encKeys,
			manifestBytes: utf8Encode('{"version":1}')
		});
		const badManifest = encryptedManifest.slice();
		badManifest[0] = badManifest[0]! ^ 0x01;
		await expect(
			decryptManifest({ keys: decKeys, encryptedManifest: badManifest, manifestIv })
		).rejects.toMatchObject({ code: 'manifest_auth_failed' });
		await expect(
			decryptManifest({
				keys: decKeys,
				encryptedManifest,
				manifestIv: new Uint8Array(8)
			})
		).rejects.toMatchObject({ code: 'invalid_manifest_iv' });
	});

	it('streams a 16 MiB synthetic multi-chunk payload (3 x 5 MiB + 1 MiB) in bounded memory', async () => {
		const secret = generateMasterSecret();
		const transferId = 'ff_stream_mem_000001';
		const encKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId,
			usage: 'encrypt'
		});
		const decKeys = await deriveTransferKeys({
			masterSecret: secret,
			transferId,
			usage: 'decrypt'
		});

		const totalSize = CHUNK_SIZE * 3 + 1024 * 1024; // 16 MiB
		const totalChunks = chunkCountForSize(totalSize, CHUNK_SIZE);
		expect(totalChunks).toBe(4);

		// Generate synthetic 1 MiB slices on the fly so full 16 MiB plaintext is never held at once.
		const oneMiB = 1024 * 1024;
		async function* syntheticSource(): AsyncGenerator<Uint8Array> {
			for (let block = 0; block < 16; block++) {
				const slice = new Uint8Array(oneMiB);
				slice.fill((block * 37 + 13) & 0xff);
				yield slice;
			}
		}

		const encryptedStream = encryptChunks({
			keys: encKeys,
			source: sliceSourceIntoChunks(syntheticSource(), CHUNK_SIZE),
			totalChunks,
			chunkSize: CHUNK_SIZE
		});

		async function* ciphertextOnly(): AsyncGenerator<Uint8Array> {
			for await (const item of encryptedStream) {
				yield item.ciphertext;
			}
		}

		const baselineHeap = process.memoryUsage().heapUsed;
		let peakDelta = 0;
		let totalBytesOut = 0;
		let chunkIndex = 0;

		for await (const dec of decryptChunks({
			keys: decKeys,
			source: ciphertextOnly(),
			totalChunks,
			chunkSize: CHUNK_SIZE
		})) {
			const expectedLen = chunkIndex < 3 ? CHUNK_SIZE : oneMiB;
			expect(dec.plaintext.byteLength).toBe(expectedLen);
			// Spot-check first byte of first 1 MiB block inside each 5 MiB chunk.
			const blockNum = chunkIndex * 5;
			expect(dec.plaintext[0]).toBe((blockNum * 37 + 13) & 0xff);
			totalBytesOut += dec.plaintext.byteLength;
			chunkIndex += 1;

			const delta = process.memoryUsage().heapUsed - baselineHeap;
			if (delta > peakDelta) peakDelta = delta;
		}

		expect(chunkIndex).toBe(4);
		expect(totalBytesOut).toBe(totalSize);
		// Streaming memory ceiling stays well bounded (<< 96 MiB even without forced GC).
		expect(peakDelta).toBeLessThan(96 * 1024 * 1024);
	});

	it('offloads PBKDF2 and chunk crypto via WorkerPort transferable buffers and supports inline fallback + cancellation', async () => {
		const secret = generateMasterSecret();
		const transferId = 'ff_worker_test_00001';

		// 1. Mock worker port verifying transferable ArrayBuffers are sent on every call.
		const mock = createMockWorkerPort();
		const workerClient = new CryptoWorkerClient({ createWorker: () => mock.port });
		expect(workerClient.usingWorker).toBe(true);

		const encSession = await workerClient.initSession({
			transferId,
			masterSecret: secret,
			usage: 'encrypt',
			passphrase: 'sea-breeze',
			pbkdf2Iterations: 5_000
		});
		const decSession = await workerClient.initSession({
			transferId,
			masterSecret: secret,
			usage: 'decrypt',
			passphrase: 'sea-breeze',
			pbkdf2Iterations: 5_000
		});
		expect(encSession.authHashHex).toBe(decSession.authHashHex);
		expect(encSession.verifyWords).toEqual(decSession.verifyWords);

		const manifestBytes = utf8Encode('{"version":1,"files":[]}');
		const { encryptedManifest, manifestIv } = await workerClient.encryptManifest({
			sessionId: encSession.sessionId,
			manifestBytes
		});
		const decryptedManifest = await workerClient.decryptManifest({
			sessionId: decSession.sessionId,
			encryptedManifest,
			manifestIv
		});
		expect(utf8Decode(decryptedManifest)).toBe('{"version":1,"files":[]}');

		const plaintext = generatePatternBytes(128, 42);
		const ciphertext = await workerClient.encryptChunk({
			sessionId: encSession.sessionId,
			chunkIndex: 0,
			isFinal: true,
			plaintext,
			chunkSize: 128
		});
		const decrypted = await workerClient.decryptChunk({
			sessionId: decSession.sessionId,
			chunkIndex: 0,
			isFinal: true,
			ciphertext,
			chunkSize: 128
		});
		expect(decrypted).toEqual(plaintext);

		// Confirm every call passed transferable ArrayBuffers (> 0).
		expect(mock.transferredCounts.every((count) => count >= 1)).toBe(true);

		// Confirm CryptoStreamError codes propagate intact across worker boundary.
		const badCt = ciphertext.slice();
		badCt[0] = badCt[0]! ^ 0x80;
		await expect(
			workerClient.decryptChunk({
				sessionId: decSession.sessionId,
				chunkIndex: 0,
				isFinal: true,
				ciphertext: badCt,
				chunkSize: 128
			})
		).rejects.toSatisfy(
			(err: unknown) => err instanceof CryptoStreamError && err.code === 'chunk_auth_failed'
		);

		await workerClient.closeSession(encSession.sessionId);
		await workerClient.closeSession(decSession.sessionId);
		workerClient.terminate();
		expect(mock.wasTerminated()).toBe(true);
		expect(workerClient.terminated).toBe(true);

		// 2. Inline fallback (when Worker is unavailable, e.g. Node/CLI).
		const inlineClient = new CryptoWorkerClient({ forceInline: true });
		expect(inlineClient.usingWorker).toBe(false);
		const inlineEnc = await inlineClient.initSession({
			transferId,
			masterSecret: secret,
			usage: 'encrypt'
		});
		const inlineDec = await inlineClient.initSession({
			transferId,
			masterSecret: secret,
			usage: 'decrypt'
		});
		const inlineCt = await inlineClient.encryptChunk({
			sessionId: inlineEnc.sessionId,
			chunkIndex: 0,
			isFinal: true,
			plaintext: utf8Encode('inline fallback works')
		});
		const inlinePt = await inlineClient.decryptChunk({
			sessionId: inlineDec.sessionId,
			chunkIndex: 0,
			isFinal: true,
			ciphertext: inlineCt
		});
		expect(utf8Decode(inlinePt)).toBe('inline fallback works');
		inlineClient.terminate();

		// 3. Cancellation via AbortSignal & terminate().
		const slowMock = createMockWorkerPort({ delayMs: 80 });
		const cancelClient = new CryptoWorkerClient({ createWorker: () => slowMock.port });
		const ac = new AbortController();
		const pendingAbort = cancelClient.initSession({
			transferId,
			masterSecret: secret,
			usage: 'encrypt',
			signal: ac.signal
		});
		ac.abort();
		await expect(pendingAbort).rejects.toMatchObject({ name: 'AbortError' });

		const pendingTerminate = cancelClient.initSession({
			transferId,
			masterSecret: secret,
			usage: 'encrypt'
		});
		cancelClient.terminate();
		await expect(pendingTerminate).rejects.toMatchObject({ name: 'AbortError' });
	});
});
