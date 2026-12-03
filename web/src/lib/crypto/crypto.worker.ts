// Dedicated Web Worker offloading Container v1 AES-256-GCM chunk crypto and
// 600,000-iteration PBKDF2-SHA-256 passphrase derivation off the UI thread using
// zero-copy Transferable ArrayBuffers.
// Pure WebCrypto TypeScript (zero Svelte/DOM/Node-only imports).

import { zeroize } from './constants.ts';
import { deriveTransferKeys, type KeyUsageMode, type TransferKeys } from './hkdf.ts';
import {
	CryptoStreamError,
	type CryptoStreamErrorCode,
	decryptChunk,
	decryptManifest,
	encryptChunk,
	encryptManifest
} from './stream.ts';
import type { VerifyCode } from './verify-code.ts';

export type WorkerRequest =
	| {
			id: number;
			type: 'initSession';
			sessionId: string;
			transferId: string;
			masterSecret: ArrayBuffer;
			usage: KeyUsageMode;
			passphrase?: string;
			pbkdf2Iterations?: number;
	  }
	| {
			id: number;
			type: 'encryptChunk';
			sessionId: string;
			chunkIndex: number;
			isFinal: boolean;
			plaintext: ArrayBuffer;
			chunkSize?: number;
	  }
	| {
			id: number;
			type: 'decryptChunk';
			sessionId: string;
			chunkIndex: number;
			isFinal: boolean;
			ciphertext: ArrayBuffer;
			chunkSize?: number;
	  }
	| {
			id: number;
			type: 'encryptManifest';
			sessionId: string;
			manifestBytes: ArrayBuffer;
			iv?: ArrayBuffer;
	  }
	| {
			id: number;
			type: 'decryptManifest';
			sessionId: string;
			encryptedManifest: ArrayBuffer;
			manifestIv: ArrayBuffer;
	  }
	| {
			id: number;
			type: 'closeSession';
			sessionId: string;
	  };

export interface WorkerSessionInfo {
	sessionId: string;
	authProofBase64Url: string;
	authHashHex: string;
	verifyWords: VerifyCode;
}

export type WorkerSuccessPayload =
	| { type: 'initSession'; session: WorkerSessionInfo }
	| { type: 'encryptChunk'; ciphertext: ArrayBuffer }
	| { type: 'decryptChunk'; plaintext: ArrayBuffer }
	| { type: 'encryptManifest'; encryptedManifest: ArrayBuffer; manifestIv: ArrayBuffer }
	| { type: 'decryptManifest'; manifestBytes: ArrayBuffer }
	| { type: 'closeSession' };

export type WorkerResponse =
	| { id: number; ok: true; payload: WorkerSuccessPayload }
	| {
			id: number;
			ok: false;
			error: { name: string; message: string; code?: CryptoStreamErrorCode };
	  };

export interface WorkerHandleResult {
	response: WorkerResponse;
	transfer: Transferable[];
}

function ownedArrayBuffer(bytes: Uint8Array<ArrayBuffer>): ArrayBuffer {
	if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
		return bytes.buffer;
	}
	return bytes.slice().buffer;
}

/**
 * Stateful Container v1 worker request handler.
 * Exported so unit tests and in-thread fallbacks exercise the exact same handler logic
 * as the browser Web Worker.
 */
export class CryptoWorkerSessionHost {
	readonly #sessions = new Map<string, TransferKeys>();

	clear(): void {
		this.#sessions.clear();
	}

	async handle(req: WorkerRequest): Promise<WorkerHandleResult> {
		try {
			switch (req.type) {
				case 'initSession': {
					const secretBytes = new Uint8Array(req.masterSecret);
					try {
						const keys = await deriveTransferKeys({
							masterSecret: secretBytes,
							transferId: req.transferId,
							usage: req.usage,
							passphrase: req.passphrase,
							pbkdf2Iterations: req.pbkdf2Iterations
						});
						this.#sessions.set(req.sessionId, keys);
						return {
							response: {
								id: req.id,
								ok: true,
								payload: {
									type: 'initSession',
									session: {
										sessionId: req.sessionId,
										authProofBase64Url: keys.authProofBase64Url,
										authHashHex: keys.authHashHex,
										verifyWords: keys.verifyWords
									}
								}
							},
							transfer: []
						};
					} finally {
						zeroize(secretBytes);
					}
				}

				case 'encryptChunk': {
					const keys = this.#requireSession(req.sessionId);
					const ct = await encryptChunk({
						keys,
						chunkIndex: req.chunkIndex,
						isFinal: req.isFinal,
						plaintext: new Uint8Array(req.plaintext),
						chunkSize: req.chunkSize
					});
					const ciphertext = ownedArrayBuffer(ct);
					return {
						response: { id: req.id, ok: true, payload: { type: 'encryptChunk', ciphertext } },
						transfer: [ciphertext]
					};
				}

				case 'decryptChunk': {
					const keys = this.#requireSession(req.sessionId);
					const pt = await decryptChunk({
						keys,
						chunkIndex: req.chunkIndex,
						isFinal: req.isFinal,
						ciphertext: new Uint8Array(req.ciphertext),
						chunkSize: req.chunkSize
					});
					const plaintext = ownedArrayBuffer(pt);
					return {
						response: { id: req.id, ok: true, payload: { type: 'decryptChunk', plaintext } },
						transfer: [plaintext]
					};
				}

				case 'encryptManifest': {
					const keys = this.#requireSession(req.sessionId);
					const res = await encryptManifest({
						keys,
						manifestBytes: new Uint8Array(req.manifestBytes),
						iv: req.iv ? new Uint8Array(req.iv) : undefined
					});
					const encryptedManifest = ownedArrayBuffer(res.encryptedManifest);
					const manifestIv = ownedArrayBuffer(res.manifestIv);
					return {
						response: {
							id: req.id,
							ok: true,
							payload: { type: 'encryptManifest', encryptedManifest, manifestIv }
						},
						transfer: [encryptedManifest, manifestIv]
					};
				}

				case 'decryptManifest': {
					const keys = this.#requireSession(req.sessionId);
					const pt = await decryptManifest({
						keys,
						encryptedManifest: new Uint8Array(req.encryptedManifest),
						manifestIv: new Uint8Array(req.manifestIv)
					});
					const manifestBytes = ownedArrayBuffer(pt);
					return {
						response: { id: req.id, ok: true, payload: { type: 'decryptManifest', manifestBytes } },
						transfer: [manifestBytes]
					};
				}

				case 'closeSession': {
					this.#sessions.delete(req.sessionId);
					return {
						response: { id: req.id, ok: true, payload: { type: 'closeSession' } },
						transfer: []
					};
				}
			}
		} catch (error) {
			if (error instanceof CryptoStreamError) {
				return {
					response: {
						id: req.id,
						ok: false,
						error: { name: error.name, message: error.message, code: error.code }
					},
					transfer: []
				};
			}
			const err = error instanceof Error ? error : new Error(String(error));
			return {
				response: {
					id: req.id,
					ok: false,
					error: { name: err.name, message: err.message }
				},
				transfer: []
			};
		}
	}

	#requireSession(sessionId: string): TransferKeys {
		const keys = this.#sessions.get(sessionId);
		if (!keys) {
			throw new Error(`Unknown crypto worker session: ${sessionId}`);
		}
		return keys;
	}
}

interface DedicatedWorkerScopeLike {
	postMessage(message: unknown, transfer?: Transferable[]): void;
	addEventListener(type: 'message', listener: (event: MessageEvent<WorkerRequest>) => void): void;
}

// Auto-bind only when executed inside a real Worker global scope (not when imported in tests).
const maybeWorkerScope = globalThis as unknown as Partial<DedicatedWorkerScopeLike> & {
	WorkerGlobalScope?: unknown;
};

if (
	typeof maybeWorkerScope.WorkerGlobalScope !== 'undefined' &&
	typeof maybeWorkerScope.postMessage === 'function' &&
	typeof maybeWorkerScope.addEventListener === 'function'
) {
	const host = new CryptoWorkerSessionHost();
	maybeWorkerScope.addEventListener('message', (event) => {
		void host.handle(event.data).then(({ response, transfer }) => {
			maybeWorkerScope.postMessage!(response, transfer);
		});
	});
}
