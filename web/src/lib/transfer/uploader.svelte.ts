// Svelte 5 rune-driven resumable parallel encrypted uploader (D-1, D-4, P3.1).
//
// Encrypts 5 MiB STREAM chunks in a dedicated Web Worker (`CryptoWorkerClient`),
// hashes files in O(1) RAM via `SequentialBundleHasher`, uploads up to 4 chunks
// concurrently with exponential backoff retries, and supports Pause/Resume (via
// `GET /api/transfers/:id/status`) and Cancel (via `DELETE /api/transfers/:id`).

import { encodeBase64Url } from '#lib/crypto/base64url.js';
import { CHUNK_SIZE, MASTER_KEY_BYTES } from '#lib/crypto/constants.js';
import { MAX_NOTE_LENGTH, serializeManifest } from '#lib/crypto/manifest.js';
import { canEncrypt } from '#lib/crypto/stream.js';
import { CryptoWorkerClient } from '#lib/crypto/worker-client.js';
import type {
	ApiConfig,
	ApiError,
	CompleteTransferRequest,
	CreateTransferRequest,
	CreateTransferResponse,
	PresignedChunkTarget,
	StorageUploadMode,
	TransferStatusResponse
} from '#lib/protocol-v1.js';
import {
	type PreparedBundle,
	prepareUploadBundle,
	readLogicalChunk,
	SequentialBundleHasher
} from './chunk-reader.js';
import type { StagedFileInput } from './format.js';

export const UPLOAD_CONCURRENCY = 4;
const MAX_CHUNK_RETRIES = 4;
const BASE_RETRY_DELAY_MS = 450;

export const DEFAULT_API_CONFIG: ApiConfig = {
	protocolVersion: 1,
	mode: 'hosted',
	storageMode: 'proxy',
	chunkSizeBytes: CHUNK_SIZE,
	features: {
		accounts: false,
		billing: false,
		directUpload: false
	},
	free: {
		maxTransferBytes: 2 * 1024 * 1024 * 1024,
		maxRetentionSeconds: 72 * 3600,
		defaultRetentionSeconds: 24 * 3600,
		allowedRetentionSeconds: [3600, 24 * 3600, 72 * 3600],
		maxDownloads: 10,
		defaultMaxDownloads: 1,
		activeStorageQuotaBytes: null
	},
	pro: {
		maxTransferBytes: 50 * 1024 * 1024 * 1024,
		maxRetentionSeconds: 30 * 24 * 3600,
		defaultRetentionSeconds: 7 * 24 * 3600,
		allowedRetentionSeconds: [
			3600,
			24 * 3600,
			72 * 3600,
			7 * 24 * 3600,
			14 * 24 * 3600,
			30 * 24 * 3600
		],
		maxDownloads: null,
		defaultMaxDownloads: 1,
		activeStorageQuotaBytes: 250 * 1024 * 1024 * 1024
	}
};

export interface StagedEntry {
	id: string;
	path: string;
	file: File;
	size: number;
	mime: string;
}

export type UploadPhase =
	'idle' | 'preparing' | 'uploading' | 'paused' | 'finalizing' | 'complete' | 'error';

export interface CompletedTransfer {
	transferId: string;
	ownerToken: string;
	shareSecret: string;
	verifyWords: readonly string[];
	expiresAt: string;
	maxDownloads: number | null;
	totalSize: number;
	totalCiphertextBytes: number;
	chunkCount: number;
	fileCount: number;
	primaryFilename: string;
	requiresPassphrase: boolean;
	storageMode: StorageUploadMode;
	createdAt: string;
}

interface ActiveUploadSession {
	transferId: string;
	ownerToken: string;
	storageMode: StorageUploadMode;
	expiresAt: string;
	maxDownloads: number | null;
	requiresPassphrase: boolean;
	masterSecret: Uint8Array<ArrayBuffer>;
	shareSecret: string;
	authHashHex: string;
	verifyWords: readonly string[];
	worker: CryptoWorkerClient;
	workerSessionId: string;
	bundle: PreparedBundle;
	hasher: SequentialBundleHasher;
	presignedUrls: Record<number, PresignedChunkTarget>;
	uploadedChunks: Record<number, true>;
	note: string;
	primaryFilename: string;
}

class RetryableUploadError extends Error {
	readonly retryAfterMs?: number;

	constructor(message: string, retryAfterMs?: number) {
		super(message);
		this.name = 'RetryableUploadError';
		this.retryAfterMs = retryAfterMs;
	}
}

async function parseApiError(res: Response, fallback: string): Promise<string> {
	try {
		const data = (await res.json()) as Partial<ApiError>;
		if (data && typeof data.message === 'string' && data.message.trim().length > 0) {
			return data.message;
		}
	} catch {
		// Ignore non-JSON error bodies.
	}
	return fallback;
}

async function sha256HexBytes(data: Uint8Array<ArrayBuffer>): Promise<string> {
	const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
	const bytes = new Uint8Array(digest);
	let hex = '';
	for (let i = 0; i < bytes.byteLength; i += 1) {
		hex += bytes[i]!.toString(16).padStart(2, '0');
	}
	return hex;
}

function isAbortError(err: unknown): boolean {
	return err instanceof Error && err.name === 'AbortError';
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
	if (signal.aborted) {
		return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
	}
	return new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
		};
		signal.addEventListener('abort', onAbort, { once: true });
	});
}

export class TransferUploader {
	config = $state<ApiConfig>(DEFAULT_API_CONFIG);
	configLoaded = $state(false);

	entries = $state<StagedEntry[]>([]);
	note = $state('');
	retentionSeconds = $state(24 * 3600);
	maxDownloads = $state<number | null>(1);
	usePassphrase = $state(false);
	passphrase = $state('');

	phase = $state<UploadPhase>('idle');
	statusDetail = $state('Ready to encrypt locally');
	errorMessage = $state<string | null>(null);

	completedChunks = $state(0);
	totalChunks = $state(0);
	uploadedBytes = $state(0);
	totalBytes = $state(0);
	bytesPerSecond = $state(0);
	etaSeconds = $state<number | null>(null);

	completed = $state<CompletedTransfer | null>(null);

	readonly totalStagedBytes = $derived(this.entries.reduce((sum, item) => sum + item.size, 0));
	readonly maxAllowedBytes = $derived(this.config.free.maxTransferBytes);
	readonly isOverSizeLimit = $derived(
		this.entries.length > 0 && this.totalStagedBytes > this.maxAllowedBytes
	);
	readonly progressPercent = $derived.by(() => {
		if (this.phase === 'complete') return 100;
		if (this.totalChunks <= 0) return 0;
		if (this.totalBytes === 0) {
			return Math.min(100, Math.round((this.completedChunks / this.totalChunks) * 100));
		}
		return Math.min(100, Math.round((this.uploadedBytes / this.totalBytes) * 100));
	});
	readonly canStart = $derived(
		this.entries.length > 0 &&
			!this.isOverSizeLimit &&
			(!this.usePassphrase || this.passphrase.length > 0) &&
			(this.phase === 'idle' || this.phase === 'error')
	);

	#nextEntryId = 1;
	#configPromise: Promise<void> | null = null;
	#session: ActiveUploadSession | null = null;
	#runController: AbortController | null = null;
	#pauseRequested = false;
	#cancelRequested = false;
	#speedWindow: { timeMs: number; bytes: number }[] = [];

	async loadConfig(): Promise<void> {
		if (this.configLoaded) return;
		if (this.#configPromise) return this.#configPromise;

		this.#configPromise = (async () => {
			try {
				const res = await fetch('/api/config', {
					headers: { accept: 'application/json' }
				});
				if (!res.ok) return;
				const parsed = (await res.json()) as ApiConfig;
				if (parsed && parsed.protocolVersion === 1) {
					this.config = parsed;
					this.configLoaded = true;
					// Ensure defaults align with the server's active tier policy.
					if (this.retentionSeconds > parsed.free.maxRetentionSeconds) {
						this.retentionSeconds = parsed.free.defaultRetentionSeconds;
					}
					if (
						parsed.free.maxDownloads !== null &&
						(this.maxDownloads === null || this.maxDownloads > parsed.free.maxDownloads)
					) {
						this.maxDownloads = parsed.free.defaultMaxDownloads;
					}
				}
			} catch {
				// Keep sensible defaults; upload will surface network errors if offline.
			} finally {
				this.#configPromise = null;
			}
		})();

		return this.#configPromise;
	}

	addFiles(inputs: readonly StagedFileInput[]): void {
		if (this.phase !== 'idle' && this.phase !== 'error') return;
		this.errorMessage = null;
		const next: StagedEntry[] = [...this.entries];
		for (const item of inputs) {
			next.push({
				id: `f-${this.#nextEntryId++}`,
				path: item.path || item.file.name || 'file',
				file: item.file,
				size: item.file.size,
				mime: item.file.type || 'application/octet-stream'
			});
		}
		this.entries = next;
		if (this.phase === 'error') {
			this.phase = 'idle';
		}
	}

	removeFile(id: string): void {
		if (this.phase !== 'idle' && this.phase !== 'error') return;
		this.entries = this.entries.filter((entry) => entry.id !== id);
		this.errorMessage = null;
		if (this.entries.length === 0 && this.phase === 'error') {
			this.phase = 'idle';
		}
	}

	clearFiles(): void {
		if (this.phase !== 'idle' && this.phase !== 'error') return;
		this.entries = [];
		this.errorMessage = null;
		this.phase = 'idle';
	}

	reset(): void {
		this.#cleanupSession();
		this.entries = [];
		this.note = '';
		this.usePassphrase = false;
		this.passphrase = '';
		this.phase = 'idle';
		this.statusDetail = 'Ready to encrypt locally';
		this.errorMessage = null;
		this.completedChunks = 0;
		this.totalChunks = 0;
		this.uploadedBytes = 0;
		this.totalBytes = 0;
		this.bytesPerSecond = 0;
		this.etaSeconds = null;
		this.completed = null;
	}

	async start(): Promise<void> {
		if (!this.canStart) return;
		if (!canEncrypt()) {
			this.phase = 'error';
			this.errorMessage =
				'WebCrypto is unavailable in this browser context. Open FileFerry over HTTPS or localhost.';
			return;
		}

		await this.loadConfig();

		if (this.totalStagedBytes > this.config.free.maxTransferBytes) {
			this.phase = 'error';
			this.errorMessage = `Selected files exceed the current tier limit.`;
			return;
		}

		const activePassphrase = this.usePassphrase ? this.passphrase : '';
		if (this.usePassphrase && activePassphrase.length === 0) {
			this.phase = 'error';
			this.errorMessage = 'Enter a passphrase or disable passphrase protection.';
			return;
		}

		this.#cleanupSession();
		this.errorMessage = null;
		this.completed = null;
		this.#pauseRequested = false;
		this.#cancelRequested = false;
		this.#speedWindow = [];
		this.bytesPerSecond = 0;
		this.etaSeconds = null;

		const chunkSize = this.config.chunkSizeBytes || CHUNK_SIZE;
		const bundle = prepareUploadBundle(
			this.entries.map((entry) => ({
				path: entry.path,
				mime: entry.mime,
				size: entry.size,
				blob: entry.file
			})),
			chunkSize
		);

		this.phase = 'preparing';
		this.totalChunks = bundle.chunkCount;
		this.completedChunks = 0;
		this.totalBytes = bundle.totalPlaintextBytes;
		this.uploadedBytes = 0;
		this.statusDetail = activePassphrase
			? 'Deriving passphrase key (PBKDF2-SHA-256) in worker…'
			: 'Creating encrypted upload session…';

		const controller = new AbortController();
		this.#runController = controller;

		const masterSecret = new Uint8Array(MASTER_KEY_BYTES);
		globalThis.crypto.getRandomValues(masterSecret);
		const shareSecret = encodeBase64Url(masterSecret);
		const worker = new CryptoWorkerClient();

		try {
			const createBody: CreateTransferRequest = {
				chunkSize: bundle.chunkSize,
				chunkCount: bundle.chunkCount,
				totalCiphertextBytes: bundle.totalCiphertextBytes,
				retentionSeconds: this.retentionSeconds,
				maxDownloads: this.maxDownloads,
				requiresPassphrase: activePassphrase.length > 0
			};

			const createRes = await fetch('/api/transfers', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(createBody),
				signal: controller.signal
			});
			if (!createRes.ok) {
				throw new Error(await parseApiError(createRes, 'Unable to start encrypted upload.'));
			}
			const created = (await createRes.json()) as CreateTransferResponse;

			const workerInfo = await worker.initSession({
				transferId: created.transferId,
				masterSecret,
				usage: 'encrypt',
				passphrase: activePassphrase || undefined,
				signal: controller.signal
			});

			const presignedUrls: Record<number, PresignedChunkTarget> = {};
			if (created.uploadUrls) {
				for (const target of created.uploadUrls) {
					presignedUrls[target.chunkIndex] = target;
				}
			}

			const primaryFilename =
				bundle.files.length === 1
					? bundle.files[0]!.path
					: `${bundle.files.length} files (${bundle.files[0]!.path})`;

			this.#session = {
				transferId: created.transferId,
				ownerToken: created.ownerToken,
				storageMode: created.storageMode,
				expiresAt: created.expiresAt,
				maxDownloads: created.maxDownloads,
				requiresPassphrase: activePassphrase.length > 0,
				masterSecret,
				shareSecret,
				authHashHex: workerInfo.authHashHex,
				verifyWords: workerInfo.verifyWords,
				worker,
				workerSessionId: workerInfo.sessionId,
				bundle,
				hasher: new SequentialBundleHasher(bundle),
				presignedUrls,
				uploadedChunks: {},
				note: this.note.trim().slice(0, MAX_NOTE_LENGTH),
				primaryFilename
			};

			await this.#runUploadLoop();
		} catch (error) {
			if (this.#cancelRequested) {
				masterSecret.fill(0);
				worker.terminate();
				this.#cleanupSession();
				return;
			}
			if (this.#pauseRequested && this.#session) {
				this.phase = 'paused';
				this.statusDetail = 'Upload paused — resume any time';
				this.bytesPerSecond = 0;
				this.etaSeconds = null;
				return;
			}
			masterSecret.fill(0);
			worker.terminate();
			this.#cleanupSession();
			this.phase = 'error';
			this.statusDetail = 'Upload failed';
			this.errorMessage =
				error instanceof Error ? error.message : 'Unable to complete encrypted upload.';
		}
	}

	pause(): void {
		if (this.phase !== 'uploading' && this.phase !== 'preparing') return;
		if (!this.#session) return;
		this.#pauseRequested = true;
		this.phase = 'paused';
		this.statusDetail = 'Upload paused — resume any time';
		this.bytesPerSecond = 0;
		this.etaSeconds = null;
		this.#runController?.abort();
	}

	async resume(): Promise<void> {
		if (this.phase !== 'paused' || !this.#session) return;
		const session = this.#session;
		this.#pauseRequested = false;
		this.#cancelRequested = false;
		this.errorMessage = null;
		this.phase = 'uploading';
		this.statusDetail = 'Checking uploaded chunks for resume…';
		this.#speedWindow = [];

		const controller = new AbortController();
		this.#runController = controller;

		try {
			// Reconcile server-stored chunks so resumed uploads skip already committed parts.
			const statusRes = await fetch(`/api/transfers/${session.transferId}/status`, {
				headers: { 'x-fileferry-owner': session.ownerToken },
				signal: controller.signal
			});
			if (!statusRes.ok) {
				throw new Error(await parseApiError(statusRes, 'Unable to resume upload session.'));
			}
			const statusBody = (await statusRes.json()) as TransferStatusResponse;
			const nextUploaded: Record<number, true> = {};
			for (const idx of statusBody.uploadedChunkIndices) {
				nextUploaded[idx] = true;
			}
			session.uploadedChunks = nextUploaded;
			this.#recomputeProgressFromSession(session);
			await this.#runUploadLoop();
		} catch (error) {
			if (this.#cancelRequested) return;
			if (this.#pauseRequested) {
				this.phase = 'paused';
				this.statusDetail = 'Upload paused — resume any time';
				this.bytesPerSecond = 0;
				this.etaSeconds = null;
				return;
			}
			this.phase = 'error';
			this.statusDetail = 'Resume failed';
			this.errorMessage =
				error instanceof Error ? error.message : 'Unable to resume encrypted upload.';
		}
	}

	async cancel(): Promise<void> {
		const session = this.#session;
		this.#cancelRequested = true;
		this.#pauseRequested = false;
		this.#runController?.abort();
		this.#runController = null;

		if (session) {
			const { transferId, ownerToken } = session;
			this.#cleanupSession();
			try {
				await fetch(`/api/transfers/${transferId}`, {
					method: 'DELETE',
					headers: { 'x-fileferry-owner': ownerToken }
				});
			} catch {
				// Best-effort cleanup; server reaper also purges abandoned uploads.
			}
		}

		this.phase = 'idle';
		this.statusDetail = 'Upload cancelled — partial ciphertext removed';
		this.errorMessage = null;
		this.completedChunks = 0;
		this.totalChunks = 0;
		this.uploadedBytes = 0;
		this.totalBytes = 0;
		this.bytesPerSecond = 0;
		this.etaSeconds = null;
	}

	#recomputeProgressFromSession(session: ActiveUploadSession): void {
		let bytes = 0;
		const indices = Object.keys(session.uploadedChunks);
		for (const raw of indices) {
			bytes += this.#plainBytesForChunk(session.bundle, Number(raw));
		}
		this.completedChunks = indices.length;
		this.uploadedBytes = bytes;
	}

	#plainBytesForChunk(bundle: PreparedBundle, chunkIndex: number): number {
		if (bundle.totalPlaintextBytes === 0) return 0;
		const start = chunkIndex * bundle.chunkSize;
		const end = Math.min(bundle.totalPlaintextBytes, start + bundle.chunkSize);
		return Math.max(0, end - start);
	}

	#recordProgressSample(deltaBytes: number): void {
		const now = Date.now();
		this.#speedWindow.push({ timeMs: now, bytes: deltaBytes });
		const cutoff = now - 5_000;
		while (this.#speedWindow.length > 0 && this.#speedWindow[0]!.timeMs < cutoff) {
			this.#speedWindow.shift();
		}
		const sumBytes = this.#speedWindow.reduce((sum, s) => sum + s.bytes, 0);
		const oldest = this.#speedWindow[0]?.timeMs ?? now;
		const elapsedSec = Math.max(0.25, (now - oldest) / 1000);
		const speed = sumBytes / elapsedSec;
		this.bytesPerSecond = speed;
		const remaining = Math.max(0, this.totalBytes - this.uploadedBytes);
		this.etaSeconds = speed > 0 && remaining > 0 ? remaining / speed : null;
	}

	async #runUploadLoop(): Promise<void> {
		const session = this.#session;
		if (!session) return;

		const controller = new AbortController();
		this.#runController = controller;
		const signal = controller.signal;

		this.phase = 'uploading';
		this.statusDetail = 'Encrypting & streaming 5 MiB chunks…';

		const { bundle, hasher } = session;
		let nextChunkCursor = 0;
		let fatalError: Error | null = null;

		// Pull chunks sequentially so SequentialBundleHasher receives 0, 1, ..., N-1 in exact order,
		// while up to UPLOAD_CONCURRENCY chunks encrypt and upload in parallel.
		let readLock: Promise<void> = Promise.resolve();
		const acquireNextWork = (): Promise<{
			chunkIndex: number;
			plaintext: Uint8Array<ArrayBuffer>;
		} | null> => {
			const job = readLock.then(async () => {
				while (nextChunkCursor < bundle.chunkCount) {
					if (signal.aborted || this.#pauseRequested || this.#cancelRequested || fatalError) {
						return null;
					}
					const chunkIndex = nextChunkCursor;
					nextChunkCursor += 1;

					const alreadyUploaded = session.uploadedChunks[chunkIndex] === true;
					const needsHash = chunkIndex >= hasher.hashedChunkCount;
					if (alreadyUploaded && !needsHash) {
						continue;
					}

					const plaintext = await readLogicalChunk(bundle, chunkIndex);
					if (needsHash) {
						hasher.updateChunk(chunkIndex, plaintext);
					}
					if (alreadyUploaded) {
						continue;
					}
					return { chunkIndex, plaintext };
				}
				return null;
			});
			readLock = job.then(
				() => undefined,
				() => undefined
			);
			return job;
		};

		const workerCount = Math.min(UPLOAD_CONCURRENCY, bundle.chunkCount);
		const runners: Promise<void>[] = [];

		for (let w = 0; w < workerCount; w += 1) {
			runners.push(
				(async () => {
					for (;;) {
						const work = await acquireNextWork();
						if (!work) return;
						try {
							await this.#encryptAndUploadChunk(session, work.chunkIndex, work.plaintext, signal);
							session.uploadedChunks[work.chunkIndex] = true;
							const chunkPlain = this.#plainBytesForChunk(bundle, work.chunkIndex);
							this.completedChunks = Object.keys(session.uploadedChunks).length;
							this.uploadedBytes = Math.min(this.totalBytes, this.uploadedBytes + chunkPlain);
							this.#recordProgressSample(Math.max(1, chunkPlain));
						} catch (err) {
							if (isAbortError(err) || this.#pauseRequested || this.#cancelRequested) {
								return;
							}
							fatalError = err instanceof Error ? err : new Error('Chunk upload failed.');
							controller.abort();
							return;
						}
					}
				})()
			);
		}

		await Promise.all(runners);

		if (this.#cancelRequested) return;
		if (this.#pauseRequested) {
			this.phase = 'paused';
			this.statusDetail = 'Upload paused — resume any time';
			this.bytesPerSecond = 0;
			this.etaSeconds = null;
			return;
		}
		if (fatalError) {
			throw fatalError;
		}

		// All chunks committed — encrypt manifest and mark transfer ready.
		this.phase = 'finalizing';
		this.statusDetail = 'Encrypting manifest & sealing vault…';

		const manifest = hasher.finalizeManifest(session.note || undefined);
		const manifestBytes = serializeManifest(manifest);
		const encryptedManifest = await session.worker.encryptManifest({
			sessionId: session.workerSessionId,
			manifestBytes,
			signal
		});

		const completeBody: CompleteTransferRequest = {
			authHash: session.authHashHex,
			encryptedManifest: encodeBase64Url(encryptedManifest.encryptedManifest),
			manifestIv: encodeBase64Url(encryptedManifest.manifestIv)
		};

		const completeRes = await fetch(`/api/transfers/${session.transferId}/complete`, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-fileferry-owner': session.ownerToken
			},
			body: JSON.stringify(completeBody),
			signal
		});
		if (!completeRes.ok) {
			throw new Error(await parseApiError(completeRes, 'Failed to finalize transfer.'));
		}

		const result: CompletedTransfer = {
			transferId: session.transferId,
			ownerToken: session.ownerToken,
			shareSecret: session.shareSecret,
			verifyWords: [...session.verifyWords],
			expiresAt: session.expiresAt,
			maxDownloads: session.maxDownloads,
			totalSize: bundle.totalPlaintextBytes,
			totalCiphertextBytes: bundle.totalCiphertextBytes,
			chunkCount: bundle.chunkCount,
			fileCount: bundle.files.length,
			primaryFilename: session.primaryFilename,
			requiresPassphrase: session.requiresPassphrase,
			storageMode: session.storageMode,
			createdAt: manifest.createdAt
		};

		this.#cleanupSession();
		this.completed = result;
		this.phase = 'complete';
		this.statusDetail = 'Encrypted transfer ready to share';
		this.etaSeconds = 0;
		this.passphrase = '';
	}

	async #encryptAndUploadChunk(
		session: ActiveUploadSession,
		chunkIndex: number,
		initialPlaintext: Uint8Array<ArrayBuffer>,
		signal: AbortSignal
	): Promise<void> {
		const isFinal = chunkIndex === session.bundle.chunkCount - 1;
		// Encrypt once per chunk; keep ciphertext buffer for retries without re-encrypting.
		const ciphertext = await session.worker.encryptChunk({
			sessionId: session.workerSessionId,
			chunkIndex,
			isFinal,
			plaintext: initialPlaintext,
			chunkSize: session.bundle.chunkSize,
			transferInput: true,
			signal
		});

		let attempt = 0;
		for (;;) {
			try {
				if (session.storageMode === 'direct') {
					await this.#uploadDirectChunk(session, chunkIndex, ciphertext, signal);
				} else {
					await this.#uploadProxyChunk(session, chunkIndex, ciphertext, signal);
				}
				return;
			} catch (err) {
				if (isAbortError(err) || this.#pauseRequested || this.#cancelRequested) {
					throw err;
				}
				attempt += 1;
				if (!(err instanceof RetryableUploadError) || attempt > MAX_CHUNK_RETRIES) {
					throw err;
				}
				const backoffMs = err.retryAfterMs ?? BASE_RETRY_DELAY_MS * 2 ** (attempt - 1);
				await sleepWithAbort(Math.min(backoffMs, 10_000), signal);
			}
		}
	}

	async #uploadProxyChunk(
		session: ActiveUploadSession,
		chunkIndex: number,
		ciphertext: Uint8Array<ArrayBuffer>,
		signal: AbortSignal
	): Promise<void> {
		let res: Response;
		try {
			res = await fetch(`/api/transfers/${session.transferId}/chunks/${chunkIndex}`, {
				method: 'PUT',
				headers: {
					'content-type': 'application/octet-stream',
					'x-fileferry-owner': session.ownerToken
				},
				body: ciphertext,
				signal
			});
		} catch (err) {
			if (isAbortError(err)) throw err;
			throw new RetryableUploadError('Network error while uploading chunk.');
		}

		if (res.ok) return;
		if (res.status === 429 || res.status === 408 || res.status >= 500) {
			const retryHeader = Number(res.headers.get('retry-after'));
			const retryMs =
				Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader * 1000 : undefined;
			throw new RetryableUploadError(
				await parseApiError(res, `Transient error (${res.status}) uploading chunk ${chunkIndex}.`),
				retryMs
			);
		}
		throw new Error(
			await parseApiError(res, `Server rejected chunk ${chunkIndex} (${res.status}).`)
		);
	}

	async #uploadDirectChunk(
		session: ActiveUploadSession,
		chunkIndex: number,
		ciphertext: Uint8Array<ArrayBuffer>,
		signal: AbortSignal
	): Promise<void> {
		let target = session.presignedUrls[chunkIndex];
		if (!target || Date.parse(target.expiresAt) - Date.now() < 15_000) {
			const presignRes = await fetch(
				`/api/transfers/${session.transferId}/chunks/${chunkIndex}/presign`,
				{
					method: 'POST',
					headers: { 'x-fileferry-owner': session.ownerToken },
					signal
				}
			);
			if (!presignRes.ok) {
				if (presignRes.status >= 500 || presignRes.status === 429) {
					throw new RetryableUploadError('Unable to obtain presigned chunk URL.');
				}
				throw new Error(await parseApiError(presignRes, 'Failed to presign direct chunk upload.'));
			}
			target = (await presignRes.json()) as PresignedChunkTarget;
			session.presignedUrls[chunkIndex] = target;
		}

		let putRes: Response;
		try {
			putRes = await fetch(target.url, {
				method: 'PUT',
				headers: target.headers,
				body: ciphertext,
				signal
			});
		} catch (err) {
			if (isAbortError(err)) throw err;
			throw new RetryableUploadError('Network error uploading chunk to object storage.');
		}
		if (!putRes.ok) {
			delete session.presignedUrls[chunkIndex];
			if (putRes.status >= 500 || putRes.status === 429 || putRes.status === 403) {
				throw new RetryableUploadError(`Direct storage upload failed (${putRes.status}).`);
			}
			throw new Error(`Direct storage rejected chunk ${chunkIndex} (${putRes.status}).`);
		}

		const sha256 = await sha256HexBytes(ciphertext);
		const confirmRes = await fetch(
			`/api/transfers/${session.transferId}/chunks/${chunkIndex}/confirm`,
			{
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					'x-fileferry-owner': session.ownerToken
				},
				body: JSON.stringify({ ciphertextBytes: ciphertext.byteLength, sha256 }),
				signal
			}
		);
		if (!confirmRes.ok) {
			if (confirmRes.status >= 500 || confirmRes.status === 429) {
				throw new RetryableUploadError('Transient error confirming uploaded chunk.');
			}
			throw new Error(await parseApiError(confirmRes, 'Failed to confirm uploaded chunk.'));
		}
	}

	#cleanupSession(): void {
		if (!this.#session) return;
		this.#session.masterSecret.fill(0);
		this.#session.worker.terminate();
		this.#session = null;
	}
}
