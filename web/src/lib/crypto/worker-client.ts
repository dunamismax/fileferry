// Promise + Transferable ArrayBuffer client for `crypto.worker.ts` with automatic
// in-thread fallback (Node/CLI or environments without Worker) and AbortSignal cancellation.
// Pure WebCrypto TypeScript (zero Svelte/DOM/Node-only imports).

import {
	CryptoWorkerSessionHost,
	type WorkerRequest,
	type WorkerResponse,
	type WorkerSessionInfo,
	type WorkerSuccessPayload
} from './crypto.worker.ts';
import type { KeyUsageMode } from './hkdf.ts';
import { CryptoStreamError } from './stream.ts';

export interface WorkerPortLike {
	postMessage(message: WorkerRequest, transfer?: Transferable[]): void;
	addEventListener(type: 'message', listener: (event: { data: WorkerResponse }) => void): void;
	addEventListener(type: 'error', listener: (event: { message?: string }) => void): void;
	terminate(): void;
}

export interface CryptoWorkerClientOptions {
	/** Optional custom worker factory (e.g., mock/in-memory worker in tests). */
	createWorker?: () => WorkerPortLike;
	/** Force direct in-thread fallback even when `Worker` is defined. */
	forceInline?: boolean;
}

interface PendingCall {
	resolve: (payload: WorkerSuccessPayload) => void;
	reject: (error: Error) => void;
	cleanupAbort?: () => void;
}

function makeAbortError(reason?: unknown): Error {
	if (reason instanceof Error) return reason;
	const err = new Error(typeof reason === 'string' ? reason : 'Crypto worker request aborted.');
	err.name = 'AbortError';
	return err;
}

function prepareTransferBuffer(bytes: Uint8Array, transferOwnership: boolean): ArrayBuffer {
	if (
		transferOwnership &&
		bytes.buffer instanceof ArrayBuffer &&
		bytes.byteOffset === 0 &&
		bytes.byteLength === bytes.buffer.byteLength
	) {
		return bytes.buffer;
	}
	return bytes.slice().buffer;
}

function reviveWorkerError(error: {
	name: string;
	message: string;
	code?: import('./stream.ts').CryptoStreamErrorCode;
}): Error {
	if (error.code) {
		return new CryptoStreamError(error.code, error.message);
	}
	const err = new Error(error.message);
	err.name = error.name;
	return err;
}

/**
 * High-level Promise client for offloading Container v1 PBKDF2 and AES-256-GCM chunk
 * work to `crypto.worker.ts` using transferable `ArrayBuffer`s.
 */
export class CryptoWorkerClient {
	readonly #worker: WorkerPortLike | null;
	readonly #inlineHost: CryptoWorkerSessionHost | null;
	readonly #pending = new Map<number, PendingCall>();
	#nextRequestId = 1;
	#nextSessionId = 1;
	#terminated = false;

	constructor(options: CryptoWorkerClientOptions = {}) {
		let worker: WorkerPortLike | null = null;
		if (!options.forceInline) {
			if (options.createWorker) {
				worker = options.createWorker();
			} else if (typeof Worker !== 'undefined') {
				try {
					worker = new Worker(new URL('./crypto.worker.ts', import.meta.url), {
						type: 'module'
					}) as unknown as WorkerPortLike;
				} catch {
					worker = null;
				}
			}
		}

		if (worker) {
			this.#worker = worker;
			this.#inlineHost = null;
			worker.addEventListener('message', (event) => {
				this.#onResponse(event.data);
			});
			worker.addEventListener('error', (event) => {
				const err = new Error(event.message || 'Crypto worker crashed.');
				this.#rejectAll(err);
			});
		} else {
			this.#worker = null;
			this.#inlineHost = new CryptoWorkerSessionHost();
		}
	}

	get usingWorker(): boolean {
		return this.#worker !== null;
	}

	get terminated(): boolean {
		return this.#terminated;
	}

	async initSession(params: {
		transferId: string;
		masterSecret: Uint8Array;
		usage: KeyUsageMode;
		passphrase?: string;
		pbkdf2Iterations?: number;
		signal?: AbortSignal;
	}): Promise<WorkerSessionInfo> {
		const sessionId = `s${this.#nextSessionId++}`;
		// Always copy masterSecret before transferring so caller retains control over its own buffer.
		const secretCopy = params.masterSecret.slice().buffer;
		const payload = await this.#send(
			{
				id: 0,
				type: 'initSession',
				sessionId,
				transferId: params.transferId,
				masterSecret: secretCopy,
				usage: params.usage,
				passphrase: params.passphrase,
				pbkdf2Iterations: params.pbkdf2Iterations
			},
			[secretCopy],
			params.signal
		);
		if (payload.type !== 'initSession') {
			throw new Error(`Unexpected worker payload: ${payload.type}`);
		}
		return payload.session;
	}

	async encryptChunk(params: {
		sessionId: string;
		chunkIndex: number;
		isFinal: boolean;
		plaintext: Uint8Array;
		chunkSize?: number;
		/** When true and `plaintext` owns its full ArrayBuffer, transfers zero-copy. */
		transferInput?: boolean;
		signal?: AbortSignal;
	}): Promise<Uint8Array<ArrayBuffer>> {
		const buf = prepareTransferBuffer(params.plaintext, params.transferInput ?? false);
		const payload = await this.#send(
			{
				id: 0,
				type: 'encryptChunk',
				sessionId: params.sessionId,
				chunkIndex: params.chunkIndex,
				isFinal: params.isFinal,
				plaintext: buf,
				chunkSize: params.chunkSize
			},
			[buf],
			params.signal
		);
		if (payload.type !== 'encryptChunk') {
			throw new Error(`Unexpected worker payload: ${payload.type}`);
		}
		return new Uint8Array(payload.ciphertext);
	}

	async decryptChunk(params: {
		sessionId: string;
		chunkIndex: number;
		isFinal: boolean;
		ciphertext: Uint8Array;
		chunkSize?: number;
		transferInput?: boolean;
		signal?: AbortSignal;
	}): Promise<Uint8Array<ArrayBuffer>> {
		const buf = prepareTransferBuffer(params.ciphertext, params.transferInput ?? false);
		const payload = await this.#send(
			{
				id: 0,
				type: 'decryptChunk',
				sessionId: params.sessionId,
				chunkIndex: params.chunkIndex,
				isFinal: params.isFinal,
				ciphertext: buf,
				chunkSize: params.chunkSize
			},
			[buf],
			params.signal
		);
		if (payload.type !== 'decryptChunk') {
			throw new Error(`Unexpected worker payload: ${payload.type}`);
		}
		return new Uint8Array(payload.plaintext);
	}

	async encryptManifest(params: {
		sessionId: string;
		manifestBytes: Uint8Array;
		iv?: Uint8Array;
		signal?: AbortSignal;
	}): Promise<{ encryptedManifest: Uint8Array<ArrayBuffer>; manifestIv: Uint8Array<ArrayBuffer> }> {
		const manifestBuf = params.manifestBytes.slice().buffer;
		const ivBuf = params.iv ? params.iv.slice().buffer : undefined;
		const transfer: Transferable[] = ivBuf ? [manifestBuf, ivBuf] : [manifestBuf];
		const payload = await this.#send(
			{
				id: 0,
				type: 'encryptManifest',
				sessionId: params.sessionId,
				manifestBytes: manifestBuf,
				iv: ivBuf
			},
			transfer,
			params.signal
		);
		if (payload.type !== 'encryptManifest') {
			throw new Error(`Unexpected worker payload: ${payload.type}`);
		}
		return {
			encryptedManifest: new Uint8Array(payload.encryptedManifest),
			manifestIv: new Uint8Array(payload.manifestIv)
		};
	}

	async decryptManifest(params: {
		sessionId: string;
		encryptedManifest: Uint8Array;
		manifestIv: Uint8Array;
		signal?: AbortSignal;
	}): Promise<Uint8Array<ArrayBuffer>> {
		const encBuf = params.encryptedManifest.slice().buffer;
		const ivBuf = params.manifestIv.slice().buffer;
		const payload = await this.#send(
			{
				id: 0,
				type: 'decryptManifest',
				sessionId: params.sessionId,
				encryptedManifest: encBuf,
				manifestIv: ivBuf
			},
			[encBuf, ivBuf],
			params.signal
		);
		if (payload.type !== 'decryptManifest') {
			throw new Error(`Unexpected worker payload: ${payload.type}`);
		}
		return new Uint8Array(payload.manifestBytes);
	}

	async closeSession(sessionId: string): Promise<void> {
		if (this.#terminated) return;
		await this.#send({ id: 0, type: 'closeSession', sessionId }, []);
	}

	terminate(): void {
		if (this.#terminated) return;
		this.#terminated = true;
		this.#worker?.terminate();
		this.#inlineHost?.clear();
		this.#rejectAll(makeAbortError('Crypto worker terminated.'));
	}

	#send(
		request: WorkerRequest,
		transfer: Transferable[],
		signal?: AbortSignal
	): Promise<WorkerSuccessPayload> {
		if (this.#terminated) {
			return Promise.reject(makeAbortError('Crypto worker has been terminated.'));
		}
		if (signal?.aborted) {
			return Promise.reject(makeAbortError(signal.reason));
		}

		const id = this.#nextRequestId++;
		const stamped = { ...request, id } as WorkerRequest;

		return new Promise<WorkerSuccessPayload>((resolve, reject) => {
			let cleanupAbort: (() => void) | undefined;
			if (signal) {
				const onAbort = () => {
					const entry = this.#pending.get(id);
					if (!entry) return;
					this.#pending.delete(id);
					entry.cleanupAbort?.();
					reject(makeAbortError(signal.reason));
				};
				signal.addEventListener('abort', onAbort, { once: true });
				cleanupAbort = () => signal.removeEventListener('abort', onAbort);
			}

			this.#pending.set(id, { resolve, reject, cleanupAbort });

			if (this.#worker) {
				this.#worker.postMessage(stamped, transfer);
			} else {
				void this.#inlineHost!.handle(stamped).then(({ response }) => {
					this.#onResponse(response);
				});
			}
		});
	}

	#onResponse(res: WorkerResponse): void {
		const entry = this.#pending.get(res.id);
		if (!entry) return;
		this.#pending.delete(res.id);
		entry.cleanupAbort?.();

		if (res.ok) {
			entry.resolve(res.payload);
		} else {
			entry.reject(reviveWorkerError(res.error));
		}
	}

	#rejectAll(error: Error): void {
		for (const [id, entry] of this.#pending) {
			this.#pending.delete(id);
			entry.cleanupAbort?.();
			entry.reject(error);
		}
	}
}
