// 3-tier constant-memory streaming download sink for browsers (D-4, P1.4):
//   1. Chromium File System Access API (`showSaveFilePicker` -> `FileSystemWritableFileStream`)
//   2. Zero-cache Streaming Service Worker (`/_ff-stream/<token>` over `MessageChannel`)
//   3. Direct Blob download fallback for small files (`<= 64 MiB`) when SW is unavailable
//
// Atomic integrity guarantee: if the decrypted source stream throws (e.g. AES-GCM auth
// failure on chunk N or truncation), every tier aborts cleanly without silently saving a
// truncated or corrupted file.

import { encodeBase64Url } from '../crypto/base64url.ts';
import { sanitizeRelativePath } from '../crypto/manifest.ts';
import {
	type ClientToSwMessage,
	safeDownloadMime,
	SW_STREAM_PREFIX,
	type SwRegisterStreamMessage,
	type SwToClientMessage
} from './stream-protocol.ts';

export const BLOB_FALLBACK_MAX_BYTES = 64 * 1024 * 1024; // 64 MiB

export type SaveStrategy = 'fs-access' | 'service-worker' | 'blob';

export type SaveStreamErrorCode =
	'blob_fallback_too_large' | 'stream_aborted' | 'sw_timeout' | 'sw_unavailable' | 'user_cancelled';

export class SaveStreamError extends Error {
	readonly code: SaveStreamErrorCode;

	constructor(code: SaveStreamErrorCode, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = 'SaveStreamError';
		this.code = code;
	}
}

export interface FileSystemWritableLike {
	write(data: Uint8Array<ArrayBuffer>): Promise<void>;
	close(): Promise<void>;
	abort(reason?: unknown): Promise<void>;
}

export interface FileSystemFileHandleLike {
	createWritable(): Promise<FileSystemWritableLike>;
}

export interface SaveStreamEnvironment {
	showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandleLike>;
	getServiceWorkerController?: () => Promise<{
		postMessage(message: SwRegisterStreamMessage, transfer: Transferable[]): void;
	} | null>;
	triggerStreamDownload?: (url: string, filename: string) => () => void;
	triggerBlobDownload?: (blob: Blob, filename: string) => void;
	createChannel?: () => MessageChannel;
	swReadyTimeoutMs?: number;
}

export interface SaveStreamOptions {
	filename: string;
	mime?: string;
	/** Known exact output byte length (omit for streaming ZIP if not precomputed). */
	size?: number;
	/** Decrypted byte source (AsyncIterable, Iterable, or ReadableStream). */
	source: AsyncIterable<Uint8Array> | Iterable<Uint8Array> | ReadableStream<Uint8Array>;
	/** Optional preferred strategy override (mainly for testing). */
	preferredStrategy?: SaveStrategy;
	/** Called after each chunk is handed to the sink. */
	onProgress?: (bytesWritten: number) => void;
	signal?: AbortSignal;
	/** Dependency injection hooks for unit tests. */
	env?: SaveStreamEnvironment;
}

export interface SaveStreamResult {
	strategy: SaveStrategy;
	bytesWritten: number;
	filename: string;
}

function toLeafFilename(raw: string): string {
	const safe = sanitizeRelativePath(raw);
	return safe.split('/').pop() || 'download';
}

function toAsyncIterator(
	source: AsyncIterable<Uint8Array> | Iterable<Uint8Array> | ReadableStream<Uint8Array>
): AsyncIterator<Uint8Array> {
	if (typeof (source as ReadableStream<Uint8Array>).getReader === 'function') {
		const reader = (source as ReadableStream<Uint8Array>).getReader();
		return {
			async next() {
				const res = await reader.read();
				if (res.done) {
					reader.releaseLock();
					return { done: true, value: undefined };
				}
				return { done: false, value: res.value };
			},
			async return() {
				try {
					await reader.cancel();
				} catch {
					// Already cancelled.
				}
				reader.releaseLock();
				return { done: true, value: undefined };
			}
		};
	}
	if (Symbol.asyncIterator in source) {
		return (source as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();
	}
	const syncIter = (source as Iterable<Uint8Array>)[Symbol.iterator]();
	return {
		async next() {
			return syncIter.next();
		},
		async return() {
			syncIter.return?.();
			return { done: true, value: undefined };
		}
	};
}

function checkAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new SaveStreamError('user_cancelled', 'Download cancelled.');
	}
}

function randomStreamToken(): string {
	const bytes = new Uint8Array(16);
	globalThis.crypto.getRandomValues(bytes);
	return encodeBase64Url(bytes);
}

async function defaultGetSwController(
	timeoutMs: number
): Promise<{ postMessage(msg: SwRegisterStreamMessage, transfer: Transferable[]): void } | null> {
	if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
		return null;
	}
	const sw = navigator.serviceWorker;
	if (sw.controller) {
		return sw.controller as unknown as {
			postMessage(msg: SwRegisterStreamMessage, transfer: Transferable[]): void;
		};
	}

	// Ensure registration exists and wait boundedly for activation + controller claim.
	let registration: ServiceWorkerRegistration;
	try {
		registration =
			(await sw.getRegistration('/')) ??
			(await sw.register('/service-worker.js', { type: 'module', scope: '/' }));
	} catch {
		return null;
	}

	const deadline = Date.now() + timeoutMs;
	await Promise.race([
		sw.ready,
		new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now())))
	]);

	if (sw.controller) {
		return sw.controller as unknown as {
			postMessage(msg: SwRegisterStreamMessage, transfer: Transferable[]): void;
		};
	}

	// Wait briefly for `controllerchange` after `clients.claim()`.
	const remaining = Math.max(0, deadline - Date.now());
	if (remaining > 0 && registration.active) {
		await new Promise<void>((resolve) => {
			const timer = setTimeout(() => {
				sw.removeEventListener('controllerchange', onChange);
				resolve();
			}, remaining);
			const onChange = () => {
				clearTimeout(timer);
				resolve();
			};
			sw.addEventListener('controllerchange', onChange, { once: true });
		});
	}

	return (
		(sw.controller as unknown as {
			postMessage(msg: SwRegisterStreamMessage, transfer: Transferable[]): void;
		} | null) ?? null
	);
}

function defaultTriggerStreamDownload(url: string): () => void {
	const iframe = document.createElement('iframe');
	iframe.className = 'ff-download-frame';
	iframe.setAttribute('aria-hidden', 'true');
	iframe.tabIndex = -1;
	iframe.src = url;
	document.body.appendChild(iframe);
	return () => {
		// Delay removal slightly so the browser commits the final descriptor bytes cleanly.
		setTimeout(() => {
			iframe.remove();
		}, 1_000);
	};
}

function defaultTriggerBlobDownload(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = filename;
	anchor.className = 'ff-download-frame';
	anchor.setAttribute('aria-hidden', 'true');
	anchor.tabIndex = -1;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => {
		URL.revokeObjectURL(url);
	}, 2_000);
}

async function saveViaFileSystemAccess(params: {
	picker: NonNullable<SaveStreamEnvironment['showSaveFilePicker']>;
	filename: string;
	source: AsyncIterable<Uint8Array> | Iterable<Uint8Array> | ReadableStream<Uint8Array>;
	onProgress?: (bytesWritten: number) => void;
	signal?: AbortSignal;
}): Promise<SaveStreamResult> {
	const { picker, filename, source, onProgress, signal } = params;
	checkAborted(signal);

	const handle = await picker({ suggestedName: filename });
	const writable = await handle.createWritable();
	const iterator = toAsyncIterator(source);
	let bytesWritten = 0;

	try {
		for (;;) {
			checkAborted(signal);
			const { done, value } = await iterator.next();
			if (done) break;
			if (value.byteLength === 0) continue;
			const buf =
				value.buffer instanceof ArrayBuffer
					? (value as Uint8Array<ArrayBuffer>)
					: new Uint8Array(value);
			await writable.write(buf);
			bytesWritten += buf.byteLength;
			onProgress?.(bytesWritten);
		}
		await writable.close();
		return { strategy: 'fs-access', bytesWritten, filename };
	} catch (error) {
		await iterator.return?.(undefined);
		try {
			await writable.abort(error);
		} catch {
			// Ignore secondary abort errors.
		}
		if (error instanceof SaveStreamError) throw error;
		throw new SaveStreamError(
			'stream_aborted',
			error instanceof Error
				? `Download aborted before completion: ${error.message}`
				: 'Download aborted before completion.',
			{ cause: error }
		);
	}
}

async function saveViaServiceWorker(params: {
	controller: { postMessage(msg: SwRegisterStreamMessage, transfer: Transferable[]): void };
	filename: string;
	mime: string;
	size?: number;
	source: AsyncIterable<Uint8Array> | Iterable<Uint8Array> | ReadableStream<Uint8Array>;
	triggerStreamDownload: (url: string, filename: string) => () => void;
	createChannel: () => MessageChannel;
	readyTimeoutMs: number;
	onProgress?: (bytesWritten: number) => void;
	signal?: AbortSignal;
}): Promise<SaveStreamResult> {
	const {
		controller,
		filename,
		mime,
		size,
		source,
		triggerStreamDownload,
		createChannel,
		readyTimeoutMs,
		onProgress,
		signal
	} = params;
	checkAborted(signal);

	const token = randomStreamToken();
	const channel = createChannel();
	const port = channel.port1;
	const iterator = toAsyncIterator(source);

	let bytesWritten = 0;
	let finished = false;
	let cleanupDownload: (() => void) | null = null;

	return new Promise<SaveStreamResult>((resolve, reject) => {
		const finish = (err: Error | null) => {
			if (finished) return;
			finished = true;
			clearTimeout(readyTimer);
			signal?.removeEventListener('abort', onAbort);
			try {
				port.close();
			} catch {
				// Already closed.
			}
			cleanupDownload?.();
			if (err) {
				void iterator.return?.(undefined);
				reject(err);
			} else {
				resolve({ strategy: 'service-worker', bytesWritten, filename });
			}
		};

		const onAbort = () => {
			if (finished) return;
			try {
				port.postMessage({
					type: 'ff:error',
					message: 'Download cancelled by user.'
				} satisfies ClientToSwMessage);
			} catch {
				// Port closed.
			}
			finish(new SaveStreamError('user_cancelled', 'Download cancelled.'));
		};
		signal?.addEventListener('abort', onAbort, { once: true });

		const readyTimer = setTimeout(() => {
			finish(
				new SaveStreamError('sw_timeout', 'Streaming download service worker did not respond.')
			);
		}, readyTimeoutMs);

		let pullInFlight = false;
		let pendingResultError: Error | null = null;
		let endSent = false;
		let doneFallbackTimer: ReturnType<typeof setTimeout> | null = null;

		const completeWithAck = (err: Error | null) => {
			endSent = true;
			pendingResultError = err;
			doneFallbackTimer = setTimeout(() => {
				finish(pendingResultError);
			}, 1_500);
		};

		port.onmessage = (event: MessageEvent<SwToClientMessage>) => {
			if (finished) return;
			const msg = event.data;
			if (!msg) return;

			if (msg.type === 'ff:ready') {
				clearTimeout(readyTimer);
				cleanupDownload = triggerStreamDownload(`${SW_STREAM_PREFIX}${token}`, filename);
			} else if (msg.type === 'ff:done') {
				if (doneFallbackTimer) clearTimeout(doneFallbackTimer);
				finish(pendingResultError);
			} else if (msg.type === 'ff:cancel') {
				if (doneFallbackTimer) clearTimeout(doneFallbackTimer);
				finish(new SaveStreamError('user_cancelled', 'Download cancelled by browser.'));
			} else if (msg.type === 'ff:pull') {
				if (pullInFlight || endSent) return;
				pullInFlight = true;

				void (async () => {
					try {
						for (;;) {
							checkAborted(signal);
							const { done, value } = await iterator.next();
							if (done) {
								port.postMessage({ type: 'ff:end' } satisfies ClientToSwMessage);
								completeWithAck(null);
								return;
							}
							if (value.byteLength === 0) continue;
							const transferable =
								value.buffer instanceof ArrayBuffer &&
								value.byteOffset === 0 &&
								value.byteLength === value.buffer.byteLength
									? value.buffer
									: value.slice().buffer;
							bytesWritten += value.byteLength;
							port.postMessage(
								{ type: 'ff:chunk', data: transferable } satisfies ClientToSwMessage,
								[transferable]
							);
							onProgress?.(bytesWritten);
							return;
						}
					} catch (error) {
						const message = error instanceof Error ? error.message : 'Stream decryption failed.';
						try {
							port.postMessage({ type: 'ff:error', message } satisfies ClientToSwMessage);
						} catch {
							// Port closed.
						}
						completeWithAck(
							error instanceof SaveStreamError
								? error
								: new SaveStreamError(
										'stream_aborted',
										`Download aborted before completion: ${message}`,
										{ cause: error }
									)
						);
					} finally {
						pullInFlight = false;
					}
				})();
			}
		};

		controller.postMessage(
			{
				type: 'ff:register-stream',
				token,
				filename,
				mime,
				size
			},
			[channel.port2]
		);
	});
}

async function saveViaBlobFallback(params: {
	filename: string;
	mime: string;
	size?: number;
	source: AsyncIterable<Uint8Array> | Iterable<Uint8Array> | ReadableStream<Uint8Array>;
	triggerBlobDownload: (blob: Blob, filename: string) => void;
	onProgress?: (bytesWritten: number) => void;
	signal?: AbortSignal;
}): Promise<SaveStreamResult> {
	const { filename, mime, size, source, triggerBlobDownload, onProgress, signal } = params;
	if (size !== undefined && size > BLOB_FALLBACK_MAX_BYTES) {
		throw new SaveStreamError(
			'blob_fallback_too_large',
			`File exceeds the 64 MiB fallback limit and streaming downloads are unavailable in this browser context.`
		);
	}

	const iterator = toAsyncIterator(source);
	const parts: Uint8Array<ArrayBuffer>[] = [];
	let bytesWritten = 0;

	try {
		for (;;) {
			checkAborted(signal);
			const { done, value } = await iterator.next();
			if (done) break;
			if (value.byteLength === 0) continue;
			if (bytesWritten + value.byteLength > BLOB_FALLBACK_MAX_BYTES) {
				throw new SaveStreamError(
					'blob_fallback_too_large',
					'Download exceeded the 64 MiB Blob fallback limit.'
				);
			}
			const copy = new Uint8Array(value.byteLength);
			copy.set(value);
			parts.push(copy);
			bytesWritten += copy.byteLength;
			onProgress?.(bytesWritten);
		}
	} catch (error) {
		await iterator.return?.(undefined);
		if (error instanceof SaveStreamError) throw error;
		throw new SaveStreamError(
			'stream_aborted',
			error instanceof Error
				? `Download aborted before completion: ${error.message}`
				: 'Download aborted before completion.',
			{ cause: error }
		);
	}

	const blob = new Blob(parts, { type: mime });
	triggerBlobDownload(blob, filename);
	return { strategy: 'blob', bytesWritten, filename };
}

/**
 * Streams a decrypted byte source to the user's device using the best available zero-RAM sink:
 * 1. File System Access API (`showSaveFilePicker`)
 * 2. Zero-cache Streaming Service Worker (`/_ff-stream/<token>`)
 * 3. Direct Blob download fallback (`<= 64 MiB`)
 */
export async function saveDecryptedStream(options: SaveStreamOptions): Promise<SaveStreamResult> {
	const filename = toLeafFilename(options.filename);
	const mime = safeDownloadMime(options.mime);
	const env = options.env ?? {};
	const swReadyTimeoutMs = env.swReadyTimeoutMs ?? 5_000;

	const win =
		typeof globalThis !== 'undefined'
			? (globalThis as unknown as {
					showSaveFilePicker?: SaveStreamEnvironment['showSaveFilePicker'];
				})
			: {};

	const picker = env.showSaveFilePicker ?? win.showSaveFilePicker;
	const getSwController =
		env.getServiceWorkerController ?? (() => defaultGetSwController(swReadyTimeoutMs));
	const triggerStreamDownload = env.triggerStreamDownload ?? defaultTriggerStreamDownload;
	const triggerBlobDownload = env.triggerBlobDownload ?? defaultTriggerBlobDownload;
	const createChannel = env.createChannel ?? (() => new MessageChannel());

	// Tier 1: File System Access API (Chromium).
	if (
		picker &&
		(options.preferredStrategy === undefined || options.preferredStrategy === 'fs-access')
	) {
		try {
			return await saveViaFileSystemAccess({
				picker,
				filename,
				source: options.source,
				onProgress: options.onProgress,
				signal: options.signal
			});
		} catch (error) {
			// If the user explicitly declined the save picker or browser disallowed it,
			// fall through to Service Worker streaming unless a stream/crypto error occurred.
			const isPickerDeclined =
				!(error instanceof SaveStreamError) &&
				error instanceof Error &&
				(error.name === 'AbortError' ||
					error.name === 'SecurityError' ||
					error.name === 'NotAllowedError');
			if (!isPickerDeclined || options.preferredStrategy === 'fs-access') {
				throw error;
			}
		}
	}

	// Tier 2: Zero-cache Streaming Service Worker (Firefox, Safari, or picker fallback).
	if (options.preferredStrategy === undefined || options.preferredStrategy === 'service-worker') {
		const controller = await getSwController();
		if (controller) {
			return await saveViaServiceWorker({
				controller,
				filename,
				mime,
				size: options.size,
				source: options.source,
				triggerStreamDownload,
				createChannel,
				readyTimeoutMs: swReadyTimeoutMs,
				onProgress: options.onProgress,
				signal: options.signal
			});
		}
		if (options.preferredStrategy === 'service-worker') {
			throw new SaveStreamError(
				'sw_unavailable',
				'Streaming download Service Worker is unavailable.'
			);
		}
	}

	// Tier 3: Direct Blob fallback (`<= 64 MiB`).
	return await saveViaBlobFallback({
		filename,
		mime,
		size: options.size,
		source: options.source,
		triggerBlobDownload,
		onProgress: options.onProgress,
		signal: options.signal
	});
}
