// Svelte 5 rune-driven zero-knowledge recipient downloader (D-1, D-3, D-4, P3.3).
//
// Reads `#k=` strictly from `window.location.hash` (or manual key input), proves
// `K_auth` to fetch and decrypt the manifest in a Web Worker, claims an atomic
// download lease on user click, streams decrypted single files or multi-file ZIPs
// in O(1) RAM via `saveDecryptedStream`, and acknowledges completion (`POST /ack`).

import { decodeBase64Url } from '#lib/crypto/base64url.js';
import { EMPTY_SHA256_HEX, utf8Decode } from '#lib/crypto/constants.js';
import {
	ManifestError,
	type ManifestFileV1,
	type ManifestV1,
	parseManifest
} from '#lib/crypto/manifest.js';
import { computeFileChunkRange, extractFileFromChunks } from '#lib/crypto/range.js';
import { StreamingSha256 } from '#lib/crypto/sha256.js';
import { canEncrypt, CryptoStreamError } from '#lib/crypto/stream.js';
import { CryptoWorkerClient } from '#lib/crypto/worker-client.js';
import { createZipStream, type ZipStreamEntry } from '#lib/crypto/zip-stream.js';
import type {
	AckTransferResponse,
	ApiError,
	ClaimTransferResponse,
	PresignedChunkTarget,
	TransferMetaResponse
} from '#lib/protocol-v1.js';
import { extractMasterSecret } from './format.js';
import { saveDecryptedStream, SaveStreamError, type SaveStrategy } from './save-stream.js';
import { classifySafePreview, previewImageMime } from './tree.js';

export type DownloadPhase =
	| 'initializing'
	| 'missing_key'
	| 'passphrase_required'
	| 'loading_meta'
	| 'ready'
	| 'downloading'
	| 'downloaded'
	| 'wrong_key'
	| 'burned'
	| 'expired'
	| 'not_found'
	| 'tampered'
	| 'network_error';

export interface ActivePreview {
	kind: 'image' | 'text';
	file: ManifestFileV1;
	objectUrl: string | null;
	text: string | null;
	blob: Blob;
}

class TransferGoneError extends Error {
	readonly expired: boolean;

	constructor(message: string, expired = false) {
		super(message);
		this.name = 'TransferGoneError';
		this.expired = expired;
	}
}

class TamperedDataError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'TamperedDataError';
	}
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
	try {
		const body = (await res.json()) as Partial<ApiError>;
		if (body && typeof body.message === 'string' && body.message.trim().length > 0) {
			return body.message;
		}
	} catch {
		// Ignore non-JSON bodies.
	}
	return fallback;
}

function parseIntHeader(res: Response, name: string): number | null {
	const raw = res.headers.get(name);
	if (!raw) return null;
	const n = Number.parseInt(raw, 10);
	return Number.isFinite(n) && n >= 0 ? n : null;
}

function isAbortError(err: unknown): boolean {
	if (err instanceof SaveStreamError && err.code === 'user_cancelled') return true;
	return err instanceof Error && err.name === 'AbortError';
}

function isCryptoIntegrityError(err: unknown): boolean {
	if (err instanceof TamperedDataError) return true;
	if (err instanceof CryptoStreamError) return true;
	if (err instanceof ManifestError) return true;
	if (err instanceof SaveStreamError && err.code === 'stream_aborted') {
		return isCryptoIntegrityError(err.cause);
	}
	if (
		err instanceof Error &&
		(err.name === 'OperationError' || /SHA-256 mismatch/i.test(err.message))
	) {
		return true;
	}
	return false;
}

function defaultZipFilename(manifest: ManifestV1, transferId: string): string {
	// If every file shares one top-level folder, name the archive after that folder.
	let sharedFolder: string | null = null;
	for (const f of manifest.files) {
		const slash = f.path.indexOf('/');
		if (slash <= 0) {
			sharedFolder = null;
			break;
		}
		const top = f.path.slice(0, slash);
		if (sharedFolder === null) {
			sharedFolder = top;
		} else if (sharedFolder !== top) {
			sharedFolder = null;
			break;
		}
	}
	if (sharedFolder) {
		return `${sharedFolder}.zip`;
	}
	return `fileferry-${transferId.slice(0, 8)}.zip`;
}

export class TransferDownloader {
	readonly transferId: string;

	phase = $state<DownloadPhase>('initializing');
	errorMessage = $state<string | null>(null);
	passphraseError = $state<string | null>(null);
	attemptsRemaining = $state<number | null>(null);

	meta = $state<TransferMetaResponse | null>(null);
	manifest = $state<ManifestV1 | null>(null);
	verifyWords = $state<readonly string[]>([]);

	downloadTargetLabel = $state('');
	downloadedBytes = $state(0);
	downloadTotalBytes = $state(0);
	completedChunks = $state(0);
	activeTotalChunks = $state(0);
	bytesPerSecond = $state(0);
	lastStrategy = $state<SaveStrategy | null>(null);
	burnedAfterDownload = $state(false);
	busyPreviewPath = $state<string | null>(null);
	activePreview = $state<ActivePreview | null>(null);

	readonly downloadProgressPercent = $derived.by(() => {
		if (this.phase === 'downloaded') return 100;
		if (this.downloadTotalBytes <= 0) {
			if (this.activeTotalChunks <= 0) return 0;
			return Math.min(100, Math.round((this.completedChunks / this.activeTotalChunks) * 100));
		}
		return Math.min(100, Math.round((this.downloadedBytes / this.downloadTotalBytes) * 100));
	});

	#masterSecretBytes: Uint8Array<ArrayBuffer> | null = null;
	#passphrase = '';
	#worker: CryptoWorkerClient | null = null;
	#workerSessionId: string | null = null;
	#authProofHeader: string | null = null;
	#downloadController: AbortController | null = null;
	#speedWindow: { timeMs: number; bytes: number }[] = [];

	constructor(transferId: string) {
		this.transferId = transferId;
	}

	async initFromHash(rawHash: string): Promise<void> {
		if (!canEncrypt()) {
			this.phase = 'network_error';
			this.errorMessage =
				'WebCrypto is unavailable in this browser context. Open FileFerry over HTTPS or localhost.';
			return;
		}
		const extracted = extractMasterSecret(rawHash);
		if (!extracted.bytes) {
			this.phase = 'missing_key';
			this.errorMessage = extracted.invalid
				? 'The key in the URL fragment is malformed. Paste the complete 43-character decryption key below.'
				: null;
			return;
		}
		this.#setMasterSecret(extracted.bytes);
		await this.#unlockWithCurrentKey(false);
	}

	async submitManualKey(rawInput: string): Promise<void> {
		const extracted = extractMasterSecret(rawInput);
		if (!extracted.bytes) {
			this.errorMessage =
				'Enter the 43-character decryption key (or paste the full share link including #k=).';
			return;
		}
		this.errorMessage = null;
		this.#setMasterSecret(extracted.bytes);
		this.#passphrase = '';
		await this.#unlockWithCurrentKey(false);
	}

	async submitPassphrase(passphrase: string): Promise<void> {
		if (!this.#masterSecretBytes) {
			this.phase = 'missing_key';
			return;
		}
		if (!passphrase) {
			this.passphraseError = 'Enter the transfer passphrase to unlock.';
			return;
		}
		this.passphraseError = null;
		this.#passphrase = passphrase;
		await this.#unlockWithCurrentKey(true);
	}

	async retryLoad(): Promise<void> {
		if (!this.#masterSecretBytes) {
			this.phase = 'missing_key';
			return;
		}
		await this.#unlockWithCurrentKey(this.#passphrase.length > 0);
	}

	cancelDownload(): void {
		this.#downloadController?.abort();
	}

	closePreview(): void {
		if (this.activePreview?.objectUrl) {
			URL.revokeObjectURL(this.activePreview.objectUrl);
		}
		this.activePreview = null;
	}

	saveActivePreview(): void {
		const preview = this.activePreview;
		if (!preview) return;
		const url = URL.createObjectURL(preview.blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = preview.file.path.split('/').pop() || 'file';
		a.className = 'ff-download-frame';
		document.body.appendChild(a);
		a.click();
		setTimeout(() => {
			a.remove();
			URL.revokeObjectURL(url);
		}, 2_000);
	}

	destroy(): void {
		this.#downloadController?.abort();
		this.closePreview();
		this.#masterSecretBytes?.fill(0);
		this.#masterSecretBytes = null;
		this.#worker?.terminate();
		this.#worker = null;
		this.#workerSessionId = null;
		this.#authProofHeader = null;
	}

	#setMasterSecret(bytes: Uint8Array<ArrayBuffer>): void {
		this.#masterSecretBytes?.fill(0);
		this.#masterSecretBytes = new Uint8Array(bytes);
	}

	async #unlockWithCurrentKey(userSubmittedPassphrase: boolean): Promise<void> {
		if (!this.#masterSecretBytes) {
			this.phase = 'missing_key';
			return;
		}

		this.phase = 'loading_meta';
		this.errorMessage = null;

		this.#worker?.terminate();
		const worker = new CryptoWorkerClient();
		this.#worker = worker;

		try {
			const info = await worker.initSession({
				transferId: this.transferId,
				masterSecret: this.#masterSecretBytes,
				usage: 'decrypt',
				passphrase: this.#passphrase || undefined
			});
			this.#workerSessionId = info.sessionId;
			this.#authProofHeader = info.authProofBase64Url;
			this.verifyWords = [...info.verifyWords];

			let res: Response;
			try {
				res = await fetch(`/api/transfers/${this.transferId}/meta`, {
					method: 'GET',
					headers: { 'x-fileferry-auth': info.authProofBase64Url }
				});
			} catch {
				this.phase = 'network_error';
				this.errorMessage = 'Unable to reach the server. Check your connection and retry.';
				return;
			}

			if (res.status === 404) {
				this.phase = 'not_found';
				this.errorMessage = 'No active transfer exists at this link.';
				return;
			}

			if (res.status === 410) {
				const msg = await parseErrorMessage(res, 'This transfer is no longer available.');
				this.phase = /expired/i.test(msg) ? 'expired' : 'burned';
				this.errorMessage = msg;
				return;
			}

			if (res.status === 401) {
				const remaining = parseIntHeader(res, 'x-fileferry-attempts-remaining');
				const requiresPass = res.headers.get('x-fileferry-passphrase-required') === '1';
				this.attemptsRemaining = remaining;

				if (requiresPass) {
					this.phase = 'passphrase_required';
					this.passphraseError = userSubmittedPassphrase
						? 'Incorrect passphrase. Check your spelling and try again.'
						: null;
					return;
				}
				this.phase = 'wrong_key';
				this.errorMessage =
					'The decryption key does not match this transfer. Paste the complete key or ask the sender for the full link.';
				return;
			}

			if (res.status === 429) {
				this.phase = 'network_error';
				this.errorMessage = 'Too many attempts from this network. Wait a moment and try again.';
				return;
			}

			if (!res.ok) {
				this.phase = 'network_error';
				this.errorMessage = await parseErrorMessage(res, 'Unable to load transfer metadata.');
				return;
			}

			const metaBody = (await res.json()) as TransferMetaResponse;
			const encManifest = decodeBase64Url(metaBody.encryptedManifest);
			const manifestIv = decodeBase64Url(metaBody.manifestIv);
			const plainManifestBytes = await worker.decryptManifest({
				sessionId: info.sessionId,
				encryptedManifest: encManifest,
				manifestIv
			});
			const parsedManifest = parseManifest(plainManifestBytes);
			if (parsedManifest.totalChunks !== metaBody.chunkCount) {
				throw new TamperedDataError('Manifest chunk count does not match server chunk count.');
			}

			this.meta = metaBody;
			this.manifest = parsedManifest;
			this.attemptsRemaining = null;
			this.passphraseError = null;
			this.phase = 'ready';
		} catch (error) {
			if (isCryptoIntegrityError(error)) {
				this.phase = 'tampered';
				this.errorMessage =
					'Manifest authentication failed — ciphertext may have been modified or corrupted.';
				return;
			}
			this.phase = 'network_error';
			this.errorMessage =
				error instanceof Error ? error.message : 'Unable to unlock encrypted transfer.';
		}
	}

	async downloadPrimary(): Promise<void> {
		if (!this.manifest) return;
		if (this.manifest.files.length === 1) {
			await this.downloadSingleFile(this.manifest.files[0]!);
		} else {
			await this.downloadAllAsZip();
		}
	}

	async downloadSingleFile(file: ManifestFileV1): Promise<void> {
		if (
			!this.meta ||
			!this.manifest ||
			!this.#worker ||
			!this.#workerSessionId ||
			!this.#authProofHeader
		) {
			return;
		}
		if (this.phase === 'downloading') return;

		const meta = this.meta;
		const range = computeFileChunkRange(file, meta.chunkSize, meta.chunkCount);
		const controller = new AbortController();
		this.#downloadController = controller;

		this.phase = 'downloading';
		this.errorMessage = null;
		this.burnedAfterDownload = false;
		this.downloadTargetLabel = file.path.split('/').pop() || file.path;
		this.downloadedBytes = 0;
		this.downloadTotalBytes = file.size;
		this.completedChunks = 0;
		this.activeTotalChunks = Math.max(1, range.chunkIndices.length);
		this.bytesPerSecond = 0;
		this.#speedWindow = [];

		try {
			const claim = await this.#claimLease(controller.signal);
			this.#applyClaimUpdate(claim);

			const targetUrlMap: Record<number, PresignedChunkTarget> = {};
			if (claim.downloadUrls) {
				for (const target of claim.downloadUrls) {
					targetUrlMap[target.chunkIndex] = target;
				}
			}

			const decryptedChunks = this.#streamDecryptedChunkRange({
				chunkIndices: range.chunkIndices,
				claim,
				targetUrlMap,
				signal: controller.signal
			});

			const fileStream = extractFileFromChunks({
				file,
				chunkSize: meta.chunkSize,
				chunks: decryptedChunks
			});

			const saveResult = await saveDecryptedStream({
				filename: file.path.split('/').pop() || 'download',
				mime: file.mime,
				size: file.size,
				source: fileStream,
				signal: controller.signal,
				onProgress: (bytes) => {
					this.#updateDownloadProgress(bytes);
				}
			});

			this.lastStrategy = saveResult.strategy;
			const ack = await this.#ackLease(claim.leaseToken);
			this.#finishDownloadState(ack);
		} catch (error) {
			this.#handleDownloadError(error);
		} finally {
			this.#downloadController = null;
		}
	}

	async downloadAllAsZip(): Promise<void> {
		if (
			!this.meta ||
			!this.manifest ||
			!this.#worker ||
			!this.#workerSessionId ||
			!this.#authProofHeader
		) {
			return;
		}
		if (this.phase === 'downloading') return;

		const meta = this.meta;
		const manifest = this.manifest;
		const zipName = defaultZipFilename(manifest, this.transferId);
		const controller = new AbortController();
		this.#downloadController = controller;

		this.phase = 'downloading';
		this.errorMessage = null;
		this.burnedAfterDownload = false;
		this.downloadTargetLabel = zipName;
		this.downloadedBytes = 0;
		this.downloadTotalBytes = manifest.totalSize;
		this.completedChunks = 0;
		this.activeTotalChunks = meta.chunkCount;
		this.bytesPerSecond = 0;
		this.#speedWindow = [];

		try {
			const claim = await this.#claimLease(controller.signal);
			this.#applyClaimUpdate(claim);

			const targetUrlMap: Record<number, PresignedChunkTarget> = {};
			if (claim.downloadUrls) {
				for (const target of claim.downloadUrls) {
					targetUrlMap[target.chunkIndex] = target;
				}
			}

			// Single sequential O(1)-RAM chunk cursor shared across every ZIP entry.
			const bundleHash = new StreamingSha256();
			let nextChunkIdx = 0;
			let buffer: Uint8Array<ArrayBuffer> = new Uint8Array(0);
			let bufferOffset = 0;

			const pullNextChunk = async (): Promise<Uint8Array<ArrayBuffer>> => {
				if (nextChunkIdx >= meta.chunkCount) {
					throw new TamperedDataError('Unexpected end of encrypted transfer stream.');
				}
				const idx = nextChunkIdx;
				nextChunkIdx += 1;
				const plain = await this.#fetchAndDecryptChunk(idx, claim, targetUrlMap, controller.signal);
				this.completedChunks += 1;
				bundleHash.update(plain);
				return plain;
			};

			const files = manifest.files;
			const lastIndex = files.length - 1;
			const zipEntries: ZipStreamEntry[] = files.map((file, fileIdx) => ({
				path: file.path,
				size: file.size,
				stream: (async function* (): AsyncGenerator<Uint8Array<ArrayBuffer>> {
					if (file.size === 0) {
						if (file.sha256 !== EMPTY_SHA256_HEX) {
							throw new TamperedDataError(`Empty file SHA-256 mismatch for ${file.path}.`);
						}
					} else {
						const fileHash = new StreamingSha256();
						let remaining = file.size;
						while (remaining > 0) {
							if (bufferOffset >= buffer.byteLength) {
								buffer = await pullNextChunk();
								bufferOffset = 0;
								if (buffer.byteLength === 0) {
									throw new TamperedDataError('Truncated chunk in bundle stream.');
								}
							}
							const avail = buffer.byteLength - bufferOffset;
							const take = Math.min(remaining, avail);
							const slice = new Uint8Array(buffer.subarray(bufferOffset, bufferOffset + take));
							bufferOffset += take;
							remaining -= take;
							fileHash.update(slice);
							yield slice;
						}
						const actualFileSha = fileHash.digestHex();
						if (actualFileSha !== file.sha256) {
							throw new TamperedDataError(`File integrity mismatch for ${file.path}.`);
						}
					}

					// On the final file, verify empty-bundle chunk (if totalSize === 0) and bundleSha256.
					if (fileIdx === lastIndex) {
						if (manifest.totalSize === 0 && nextChunkIdx < meta.chunkCount) {
							await pullNextChunk();
						}
						if (manifest.bundleSha256) {
							const actualBundleSha = bundleHash.digestHex();
							if (actualBundleSha !== manifest.bundleSha256) {
								throw new TamperedDataError('Bundle SHA-256 verification failed.');
							}
						}
					}
				})()
			}));

			const zipStream = createZipStream(zipEntries);
			const saveResult = await saveDecryptedStream({
				filename: zipName,
				mime: 'application/zip',
				source: zipStream,
				signal: controller.signal,
				onProgress: (bytes) => {
					this.#updateDownloadProgress(bytes);
				}
			});

			this.lastStrategy = saveResult.strategy;
			const ack = await this.#ackLease(claim.leaseToken);
			this.#finishDownloadState(ack);
		} catch (error) {
			this.#handleDownloadError(error);
		} finally {
			this.#downloadController = null;
		}
	}

	async previewFile(file: ManifestFileV1): Promise<void> {
		const kind = classifySafePreview(file);
		if (
			!kind ||
			!this.meta ||
			!this.manifest ||
			!this.#worker ||
			!this.#workerSessionId ||
			!this.#authProofHeader
		) {
			return;
		}
		if (this.phase === 'downloading' || this.busyPreviewPath) return;

		this.closePreview();
		this.busyPreviewPath = file.path;
		this.errorMessage = null;
		const controller = new AbortController();
		this.#downloadController = controller;

		try {
			const meta = this.meta;
			const range = computeFileChunkRange(file, meta.chunkSize, meta.chunkCount);
			const claim = await this.#claimLease(controller.signal);
			this.#applyClaimUpdate(claim);

			const targetUrlMap: Record<number, PresignedChunkTarget> = {};
			if (claim.downloadUrls) {
				for (const target of claim.downloadUrls) {
					targetUrlMap[target.chunkIndex] = target;
				}
			}

			const decryptedChunks = this.#streamDecryptedChunkRange({
				chunkIndices: range.chunkIndices,
				claim,
				targetUrlMap,
				signal: controller.signal
			});

			const parts: Uint8Array<ArrayBuffer>[] = [];
			for await (const slice of extractFileFromChunks({
				file,
				chunkSize: meta.chunkSize,
				chunks: decryptedChunks
			})) {
				parts.push(slice);
			}

			const ack = await this.#ackLease(claim.leaseToken);
			if (ack?.burned) {
				this.burnedAfterDownload = true;
			}

			if (kind === 'image') {
				const mime = previewImageMime(file);
				const blob = new Blob(parts, { type: mime });
				const objectUrl = URL.createObjectURL(blob);
				this.activePreview = { kind: 'image', file, objectUrl, text: null, blob };
			} else {
				const totalLen = parts.reduce((sum, p) => sum + p.byteLength, 0);
				const merged = new Uint8Array(totalLen);
				let pos = 0;
				for (const p of parts) {
					merged.set(p, pos);
					pos += p.byteLength;
				}
				const text = utf8Decode(merged);
				const blob = new Blob([merged], { type: 'text/plain; charset=utf-8' });
				this.activePreview = { kind: 'text', file, objectUrl: null, text, blob };
			}
		} catch (error) {
			this.#handleDownloadError(error);
		} finally {
			this.busyPreviewPath = null;
			this.#downloadController = null;
		}
	}

	async *#streamDecryptedChunkRange(params: {
		chunkIndices: readonly number[];
		claim: ClaimTransferResponse;
		targetUrlMap: Record<number, PresignedChunkTarget>;
		signal: AbortSignal;
	}): AsyncGenerator<{ index: number; plaintext: Uint8Array<ArrayBuffer> }> {
		for (const idx of params.chunkIndices) {
			const plaintext = await this.#fetchAndDecryptChunk(
				idx,
				params.claim,
				params.targetUrlMap,
				params.signal
			);
			this.completedChunks += 1;
			yield { index: idx, plaintext };
		}
	}

	async #claimLease(signal: AbortSignal): Promise<ClaimTransferResponse> {
		if (!this.#authProofHeader) {
			throw new Error('Missing transfer authorization proof.');
		}
		let res: Response;
		try {
			res = await fetch(`/api/transfers/${this.transferId}/claim`, {
				method: 'POST',
				headers: { 'x-fileferry-auth': this.#authProofHeader },
				signal
			});
		} catch (err) {
			if (isAbortError(err)) throw err;
			throw new Error('Network error while reserving download slot.', { cause: err });
		}

		if (res.status === 410) {
			const msg = await parseErrorMessage(res, 'Transfer is no longer available.');
			throw new TransferGoneError(msg, /expired/i.test(msg));
		}
		if (res.status === 404) {
			throw new TransferGoneError('Transfer not found.');
		}
		if (!res.ok) {
			throw new Error(await parseErrorMessage(res, 'Unable to start download.'));
		}
		return (await res.json()) as ClaimTransferResponse;
	}

	async #fetchAndDecryptChunk(
		chunkIndex: number,
		claim: ClaimTransferResponse,
		targetUrlMap: Record<number, PresignedChunkTarget>,
		signal: AbortSignal
	): Promise<Uint8Array<ArrayBuffer>> {
		if (!this.meta || !this.#worker || !this.#workerSessionId) {
			throw new Error('Decryption session is not initialized.');
		}

		let res: Response;
		if (claim.storageMode === 'direct') {
			let target = targetUrlMap[chunkIndex];
			if (!target || Date.parse(target.expiresAt) - Date.now() < 15_000) {
				const signRes = await fetch(
					`/api/transfers/${this.transferId}/chunks/${chunkIndex}/download-url`,
					{
						method: 'POST',
						headers: { 'x-fileferry-lease': claim.leaseToken },
						signal
					}
				);
				if (signRes.status === 410) {
					const msg = await parseErrorMessage(signRes, 'Transfer was burned during download.');
					throw new TransferGoneError(msg, /expired/i.test(msg));
				}
				if (!signRes.ok) {
					throw new Error(await parseErrorMessage(signRes, `Failed to sign chunk ${chunkIndex}.`));
				}
				target = (await signRes.json()) as PresignedChunkTarget;
				targetUrlMap[chunkIndex] = target;
			}
			try {
				res = await fetch(target.url, { method: 'GET', headers: target.headers, signal });
			} catch (err) {
				if (isAbortError(err)) throw err;
				throw new Error(`Network dropped while downloading chunk ${chunkIndex}.`, { cause: err });
			}
		} else {
			try {
				res = await fetch(`/api/transfers/${this.transferId}/chunks/${chunkIndex}`, {
					method: 'GET',
					headers: { 'x-fileferry-lease': claim.leaseToken },
					signal
				});
			} catch (err) {
				if (isAbortError(err)) throw err;
				throw new Error(`Network dropped while downloading chunk ${chunkIndex}.`, { cause: err });
			}
		}

		if (res.status === 410) {
			const msg = await parseErrorMessage(res, 'Transfer was burned or expired during download.');
			throw new TransferGoneError(msg, /expired/i.test(msg));
		}
		if (!res.ok) {
			throw new Error(await parseErrorMessage(res, `Failed to download chunk ${chunkIndex}.`));
		}

		const cipherBuf = await res.arrayBuffer();
		const ciphertext = new Uint8Array(cipherBuf);
		const isFinal = chunkIndex === this.meta.chunkCount - 1;

		try {
			return await this.#worker.decryptChunk({
				sessionId: this.#workerSessionId,
				chunkIndex,
				isFinal,
				ciphertext,
				chunkSize: this.meta.chunkSize,
				transferInput: true,
				signal
			});
		} catch (err) {
			if (isAbortError(err)) throw err;
			throw new TamperedDataError(
				err instanceof Error ? err.message : `Chunk ${chunkIndex} authentication failed.`
			);
		}
	}

	async #ackLease(leaseToken: string): Promise<AckTransferResponse | null> {
		try {
			const res = await fetch(`/api/transfers/${this.transferId}/ack`, {
				method: 'POST',
				headers: { 'x-fileferry-lease': leaseToken }
			});
			if (!res.ok) return null;
			return (await res.json()) as AckTransferResponse;
		} catch {
			return null;
		}
	}

	#applyClaimUpdate(claim: ClaimTransferResponse): void {
		if (!this.meta) return;
		this.meta = {
			...this.meta,
			downloadsUsed: claim.downloadsUsed,
			downloadsRemaining: claim.downloadsRemaining
		};
	}

	#updateDownloadProgress(bytesWritten: number): void {
		const delta = Math.max(0, bytesWritten - this.downloadedBytes);
		this.downloadedBytes = bytesWritten;
		const now = Date.now();
		this.#speedWindow.push({ timeMs: now, bytes: delta });
		const cutoff = now - 5_000;
		while (this.#speedWindow.length > 0 && this.#speedWindow[0]!.timeMs < cutoff) {
			this.#speedWindow.shift();
		}
		const sum = this.#speedWindow.reduce((acc, s) => acc + s.bytes, 0);
		const oldest = this.#speedWindow[0]?.timeMs ?? now;
		this.bytesPerSecond = sum / Math.max(0.25, (now - oldest) / 1000);
	}

	#finishDownloadState(ack: AckTransferResponse | null): void {
		const isExhausted =
			ack?.burned === true ||
			(this.meta?.downloadsRemaining !== null && (this.meta?.downloadsRemaining ?? 1) <= 0);
		this.burnedAfterDownload = isExhausted;
		this.phase = 'downloaded';
	}

	#handleDownloadError(error: unknown): void {
		if (isAbortError(error)) {
			this.phase = this.manifest ? 'ready' : 'network_error';
			this.errorMessage = null;
			return;
		}
		if (error instanceof TransferGoneError) {
			this.phase = error.expired ? 'expired' : 'burned';
			this.errorMessage = error.message;
			return;
		}
		if (isCryptoIntegrityError(error)) {
			this.phase = 'tampered';
			this.errorMessage =
				'Integrity check failed — encrypted data was tampered with or truncated. Download aborted before saving.';
			return;
		}
		this.phase = 'network_error';
		this.errorMessage =
			error instanceof Error ? error.message : 'Download interrupted by a network error.';
	}
}
