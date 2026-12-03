/**
 * Pluggable ciphertext blob storage contract (`LocalDiskBlobStore` and pure-Node
 * SigV4 `S3BlobStore`), plus strict chunk-reference validation shared across backends.
 *
 * Zero-knowledge invariant: backends store opaque AES-256-GCM ciphertext chunks only
 * (`<prefix>/<transferId>/<chunkIndex>.bin`) and never receive filenames or keys.
 */
import type { Readable } from 'node:stream';
import { MAX_CHUNK_CIPHERTEXT_BYTES } from '../../crypto/constants.ts';
import type { StorageUploadMode } from '../../protocol-v1.ts';
import type { StorageBackend } from '../db/schema.ts';

export const DEFAULT_STORAGE_PREFIX = 'v1';
export const MAX_CHUNK_INDEX = 1_000_000;

const PREFIX_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const TRANSFER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export interface TransferBlobRef {
	prefix: string;
	transferId: string;
}

export interface ChunkRef extends TransferBlobRef {
	chunkIndex: number;
}

export interface StoredChunkInfo {
	bytes: number;
	sha256: string;
}

export interface ChunkStreamResult {
	stream: Readable;
	bytes: number;
}

export interface PresignUploadOptions {
	/** Exact ciphertext byte length signed into the presigned PUT request. */
	contentLength: number;
	/** URL lifetime in seconds (default 900). */
	expiresInSeconds?: number;
}

export interface PresignDownloadOptions {
	/** URL lifetime in seconds (default 900). */
	expiresInSeconds?: number;
}

export interface PresignedUrl {
	url: string;
	method: 'PUT' | 'GET';
	headers: Record<string, string>;
	expiresAt: string;
}

export interface HealthCheckOptions {
	readonly?: boolean;
}

export interface BlobStore {
	readonly backend: StorageBackend;
	readonly mode: StorageUploadMode;
	putChunk(ref: ChunkRef, data: Uint8Array): Promise<StoredChunkInfo>;
	getChunkStream(ref: ChunkRef): Promise<ChunkStreamResult>;
	statChunk(ref: ChunkRef): Promise<{ bytes: number } | null>;
	deleteTransfer(ref: TransferBlobRef): Promise<void>;
	presignUploadChunk?(ref: ChunkRef, options: PresignUploadOptions): Promise<PresignedUrl>;
	presignDownloadChunk?(ref: ChunkRef, options?: PresignDownloadOptions): Promise<PresignedUrl>;
	healthCheck(options?: HealthCheckOptions): Promise<boolean>;
}

export class BlobValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'BlobValidationError';
	}
}

export class BlobTooLargeError extends Error {
	readonly maxBytes: number;
	constructor(actualBytes: number, maxBytes: number = MAX_CHUNK_CIPHERTEXT_BYTES) {
		super(`Chunk ciphertext (${actualBytes} B) exceeds maximum allowed (${maxBytes} B).`);
		this.name = 'BlobTooLargeError';
		this.maxBytes = maxBytes;
	}
}

export class BlobNotFoundError extends Error {
	constructor(message = 'Chunk blob not found.') {
		super(message);
		this.name = 'BlobNotFoundError';
	}
}

export function assertSafePrefix(prefix: string): string {
	if (!PREFIX_PATTERN.test(prefix)) {
		throw new BlobValidationError('Invalid storage prefix.');
	}
	return prefix;
}

export function assertSafeTransferId(transferId: string): string {
	if (!TRANSFER_ID_PATTERN.test(transferId)) {
		throw new BlobValidationError('Invalid transferId.');
	}
	return transferId;
}

export function assertSafeChunkIndex(chunkIndex: number): number {
	if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex > MAX_CHUNK_INDEX) {
		throw new BlobValidationError(`Invalid chunkIndex: ${chunkIndex}`);
	}
	return chunkIndex;
}

export function assertChunkByteLength(
	bytes: number,
	maxBytes: number = MAX_CHUNK_CIPHERTEXT_BYTES
): number {
	if (!Number.isSafeInteger(bytes) || bytes < 0) {
		throw new BlobValidationError(`Invalid chunk byte length: ${bytes}`);
	}
	if (bytes > maxBytes) {
		throw new BlobTooLargeError(bytes, maxBytes);
	}
	return bytes;
}

export function assertTransferBlobRef(ref: TransferBlobRef): TransferBlobRef {
	assertSafePrefix(ref.prefix);
	assertSafeTransferId(ref.transferId);
	return ref;
}

export function assertChunkRef(ref: ChunkRef): ChunkRef {
	assertTransferBlobRef(ref);
	assertSafeChunkIndex(ref.chunkIndex);
	return ref;
}
