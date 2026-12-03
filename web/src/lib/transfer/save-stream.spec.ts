import { describe, expect, it } from 'vitest';
import { utf8Encode } from '../crypto/constants.ts';
import { CryptoStreamError } from '../crypto/stream.ts';
import {
	BLOB_FALLBACK_MAX_BYTES,
	saveDecryptedStream,
	SaveStreamError,
	type FileSystemWritableLike
} from './save-stream.ts';
import {
	type ClientToSwMessage,
	formatContentDisposition,
	safeDownloadMime,
	type SwRegisterStreamMessage,
	type SwToClientMessage
} from './stream-protocol.ts';

function createMockSwHarness() {
	const receivedChunks: Uint8Array[] = [];
	let receivedError: string | null = null;
	let endedCleanly = false;
	let registered: SwRegisterStreamMessage | null = null;
	let swPort: MessagePort | null = null;

	const controller = {
		postMessage(msg: SwRegisterStreamMessage, transfer: Transferable[]) {
			registered = msg;
			swPort = transfer[0] as MessagePort;
			swPort.onmessage = (event: MessageEvent<ClientToSwMessage>) => {
				const data = event.data;
				if (data.type === 'ff:chunk') {
					receivedChunks.push(new Uint8Array(data.data));
					swPort?.postMessage({ type: 'ff:pull' } satisfies SwToClientMessage);
				} else if (data.type === 'ff:end') {
					endedCleanly = true;
					swPort?.postMessage({ type: 'ff:done' } satisfies SwToClientMessage);
					swPort?.close();
				} else if (data.type === 'ff:error') {
					receivedError = data.message;
					swPort?.postMessage({ type: 'ff:done' } satisfies SwToClientMessage);
					swPort?.close();
				}
			};
			swPort.postMessage({ type: 'ff:ready' } satisfies SwToClientMessage);
		}
	};

	const triggerStreamDownload = () => {
		// Simulate browser fetching `/_ff-stream/<token>` -> SW triggers initial pull.
		swPort?.postMessage({ type: 'ff:pull' } satisfies SwToClientMessage);
		return () => {};
	};

	return {
		controller,
		triggerStreamDownload,
		getState: () => ({
			registered,
			receivedChunks,
			receivedError,
			endedCleanly
		})
	};
}

describe('P1.4 · Zero-RAM 3-tier save sink and stream protocol', () => {
	it('formats RFC 5987 Content-Disposition and neutralizes active web MIME types', () => {
		expect(safeDownloadMime('text/html')).toBe('application/octet-stream');
		expect(safeDownloadMime('image/svg+xml')).toBe('application/octet-stream');
		expect(safeDownloadMime('application/pdf; charset=utf-8')).toBe('application/pdf');
		expect(safeDownloadMime('bad\r\nmime')).toBe('application/octet-stream');

		const disp = formatContentDisposition('folder/café "report".pdf');
		expect(disp).toContain('attachment; filename="caf_ _report_.pdf"');
		expect(disp).toContain("filename*=UTF-8''caf%C3%A9%20%22report%22.pdf");
		expect(disp).not.toMatch(/[\r\n]/);
	});

	it('Tier 1 (File System Access API): writes chunks cleanly and aborts without closing on chunk N auth error', async () => {
		const written: Uint8Array[] = [];
		let closed = false;
		let aborted = false;

		const writable: FileSystemWritableLike = {
			async write(data) {
				written.push(new Uint8Array(data));
			},
			async close() {
				closed = true;
			},
			async abort() {
				aborted = true;
			}
		};

		const res = await saveDecryptedStream({
			filename: '../../report.txt',
			source: [utf8Encode('part-1-'), utf8Encode('part-2')],
			env: {
				showSaveFilePicker: async ({ suggestedName }) => {
					expect(suggestedName).toBe('report.txt');
					return { createWritable: async () => writable };
				}
			}
		});
		expect(res).toEqual({ strategy: 'fs-access', bytesWritten: 13, filename: 'report.txt' });
		expect(closed).toBe(true);
		expect(aborted).toBe(false);
		expect(Buffer.concat(written).toString('utf8')).toBe('part-1-part-2');

		// Auth failure on chunk 2 MUST call writable.abort() and NEVER writable.close()!
		let closedFail = false;
		let abortedFail = false;
		async function* failingSource(): AsyncGenerator<Uint8Array> {
			yield utf8Encode('chunk-0-ok');
			throw new CryptoStreamError('chunk_auth_failed', 'Chunk 1 failed AES-256-GCM auth');
		}

		await expect(
			saveDecryptedStream({
				filename: 'corrupt.bin',
				source: failingSource(),
				env: {
					showSaveFilePicker: async () => ({
						createWritable: async () => ({
							async write() {},
							async close() {
								closedFail = true;
							},
							async abort() {
								abortedFail = true;
							}
						})
					})
				}
			})
		).rejects.toSatisfy(
			(err: unknown) => err instanceof SaveStreamError && err.code === 'stream_aborted'
		);
		expect(closedFail).toBe(false);
		expect(abortedFail).toBe(true);
	});

	it('Tier 2 (Service Worker): falls back when picker is declined, streams chunks over MessageChannel, and aborts on chunk N auth error', async () => {
		const sw = createMockSwHarness();
		const progress: number[] = [];

		const res = await saveDecryptedStream({
			filename: 'archive.zip',
			mime: 'application/zip',
			size: 11,
			source: (async function* () {
				yield utf8Encode('hello ');
				yield utf8Encode('world');
			})(),
			onProgress: (n) => progress.push(n),
			env: {
				showSaveFilePicker: async () => {
					const err = new Error('User cancelled picker');
					err.name = 'AbortError';
					throw err;
				},
				getServiceWorkerController: async () => sw.controller,
				triggerStreamDownload: sw.triggerStreamDownload
			}
		});

		expect(res).toEqual({
			strategy: 'service-worker',
			bytesWritten: 11,
			filename: 'archive.zip'
		});
		expect(progress).toEqual([6, 11]);
		const state = sw.getState();
		expect(state.endedCleanly).toBe(true);
		expect(state.receivedError).toBeNull();
		expect(state.registered?.filename).toBe('archive.zip');
		expect(Buffer.concat(state.receivedChunks).toString('utf8')).toBe('hello world');

		// Auth failure on chunk 2 MUST send `ff:error` to SW and never `ff:end`.
		const swFail = createMockSwHarness();
		async function* failingSource(): AsyncGenerator<Uint8Array> {
			yield utf8Encode('chunk-0');
			throw new CryptoStreamError('chunk_auth_failed', 'Tampered chunk 1');
		}
		await expect(
			saveDecryptedStream({
				filename: 'bad.bin',
				source: failingSource(),
				env: {
					getServiceWorkerController: async () => swFail.controller,
					triggerStreamDownload: swFail.triggerStreamDownload
				}
			})
		).rejects.toSatisfy(
			(err: unknown) => err instanceof SaveStreamError && err.code === 'stream_aborted'
		);
		const failState = swFail.getState();
		expect(failState.endedCleanly).toBe(false);
		expect(failState.receivedError).toContain('Tampered chunk 1');
	});

	it('Tier 3 (Blob fallback): saves small files cleanly, rejects > 64 MiB, and never saves on chunk N auth error', async () => {
		let savedBlob: Blob | null = null;
		let savedName = '';

		const res = await saveDecryptedStream({
			filename: 'note.txt',
			mime: 'text/plain',
			size: 5,
			source: [utf8Encode('hello')],
			env: {
				getServiceWorkerController: async () => null,
				triggerBlobDownload: (blob, name) => {
					savedBlob = blob;
					savedName = name;
				}
			}
		});
		expect(res).toEqual({ strategy: 'blob', bytesWritten: 5, filename: 'note.txt' });
		expect(savedName).toBe('note.txt');
		expect(await savedBlob!.text()).toBe('hello');

		// Reject > 64 MiB when FS Access and SW are both unavailable.
		await expect(
			saveDecryptedStream({
				filename: 'huge.iso',
				size: BLOB_FALLBACK_MAX_BYTES + 1,
				source: [],
				env: {
					getServiceWorkerController: async () => null,
					triggerBlobDownload: () => {
						throw new Error('Must not trigger blob download');
					}
				}
			})
		).rejects.toSatisfy(
			(err: unknown) => err instanceof SaveStreamError && err.code === 'blob_fallback_too_large'
		);

		// Auth failure on chunk 2 MUST NOT trigger Blob download!
		let triggered = false;
		async function* failingSource(): AsyncGenerator<Uint8Array> {
			yield utf8Encode('first-ok');
			throw new CryptoStreamError('chunk_auth_failed', 'Auth failed on chunk 1');
		}
		await expect(
			saveDecryptedStream({
				filename: 'corrupt.txt',
				source: failingSource(),
				env: {
					getServiceWorkerController: async () => null,
					triggerBlobDownload: () => {
						triggered = true;
					}
				}
			})
		).rejects.toSatisfy(
			(err: unknown) => err instanceof SaveStreamError && err.code === 'stream_aborted'
		);
		expect(triggered).toBe(false);
	});
});
