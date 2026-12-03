/**
 * Atomic local-disk `BlobStore` for self-hosting and default `fileferry.app` storage.
 *
 * Layout: `<root>/<prefix>/<transferId>/<chunkIndex>.bin`
 * - Writes via `.tmp-<index>-<random>.bin` (mode 0600) + atomic `rename()`.
 * - Cleans up temp files on any error.
 * - Strictly confines every resolved path inside `<root>`.
 * - Streams reads with backpressure via `fs.createReadStream`.
 * - Removes chunk files, transfer directory, and empty prefix directory on delete.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, constants, mkdir, open, rename, rm, rmdir, stat } from 'node:fs/promises';
import { join, dirname, resolve, sep } from 'node:path';
import { MAX_CHUNK_CIPHERTEXT_BYTES } from '../../crypto/constants.ts';
import type { StorageUploadMode } from '../../protocol-v1.ts';
import type { StorageBackend } from '../db/schema.ts';
import {
	assertChunkByteLength,
	assertChunkRef,
	assertTransferBlobRef,
	BlobNotFoundError,
	BlobValidationError,
	type BlobStore,
	type ChunkRef,
	type ChunkStreamResult,
	type HealthCheckOptions,
	type StoredChunkInfo,
	type TransferBlobRef
} from './blob-store.ts';

export interface LocalDiskBlobStoreOptions {
	rootDir: string;
	maxChunkBytes?: number;
	allowMissingOnReadonly?: boolean;
}

export class LocalDiskBlobStore implements BlobStore {
	readonly backend: StorageBackend = 'local';
	readonly mode: StorageUploadMode = 'proxy';
	readonly rootDir: string;
	readonly #maxChunkBytes: number;
	readonly #allowMissingOnReadonly: boolean;

	constructor({
		rootDir,
		maxChunkBytes = MAX_CHUNK_CIPHERTEXT_BYTES,
		allowMissingOnReadonly = false
	}: LocalDiskBlobStoreOptions) {
		if (!rootDir || !rootDir.trim()) {
			throw new BlobValidationError('LocalDiskBlobStore requires a non-empty rootDir.');
		}
		this.rootDir = resolve(rootDir);
		this.#maxChunkBytes = maxChunkBytes;
		this.#allowMissingOnReadonly = allowMissingOnReadonly;
	}

	#confine(target: string): string {
		const resolved = resolve(target);
		const prefix = this.rootDir.endsWith(sep) ? this.rootDir : `${this.rootDir}${sep}`;
		if (!resolved.startsWith(prefix)) {
			throw new BlobValidationError('Path escapes blob storage root.');
		}
		return resolved;
	}

	#prefixDir(prefix: string): string {
		return this.#confine(join(this.rootDir, prefix));
	}

	#transferDir(ref: TransferBlobRef): string {
		assertTransferBlobRef(ref);
		return this.#confine(join(this.rootDir, ref.prefix, ref.transferId));
	}

	#chunkPath(ref: ChunkRef): string {
		assertChunkRef(ref);
		return this.#confine(join(this.rootDir, ref.prefix, ref.transferId, `${ref.chunkIndex}.bin`));
	}

	async putChunk(ref: ChunkRef, data: Uint8Array): Promise<StoredChunkInfo> {
		const finalPath = this.#chunkPath(ref);
		const transferDir = this.#transferDir(ref);
		assertChunkByteLength(data.byteLength, this.#maxChunkBytes);

		await mkdir(transferDir, { recursive: true, mode: 0o700 });
		const tmpName = `.tmp-${ref.chunkIndex}-${randomBytes(8).toString('hex')}.bin`;
		const tmpPath = this.#confine(join(transferDir, tmpName));
		const sha256 = createHash('sha256').update(data).digest('hex');

		let handle: Awaited<ReturnType<typeof open>> | null = null;
		try {
			handle = await open(tmpPath, 'wx', 0o600);
			let offset = 0;
			while (offset < data.byteLength) {
				const { bytesWritten } = await handle.write(data, offset, data.byteLength - offset);
				if (bytesWritten <= 0) {
					throw new Error('Short write while writing ciphertext chunk.');
				}
				offset += bytesWritten;
			}
			await handle.close();
			handle = null;
			await rename(tmpPath, finalPath);
			return { bytes: data.byteLength, sha256 };
		} catch (error) {
			if (handle) {
				await handle.close().catch(() => {});
			}
			await rm(tmpPath, { force: true }).catch(() => {});
			throw error;
		}
	}

	async getChunkStream(ref: ChunkRef): Promise<ChunkStreamResult> {
		const path = this.#chunkPath(ref);
		let bytes: number;
		try {
			const info = await stat(path);
			if (!info.isFile()) {
				throw new BlobNotFoundError();
			}
			bytes = info.size;
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
				throw new BlobNotFoundError();
			}
			throw error;
		}
		const stream = createReadStream(path, { highWaterMark: 64 * 1024 });
		return { stream, bytes };
	}

	async statChunk(ref: ChunkRef): Promise<{ bytes: number } | null> {
		const path = this.#chunkPath(ref);
		try {
			const info = await stat(path);
			return info.isFile() ? { bytes: info.size } : null;
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
				return null;
			}
			throw error;
		}
	}

	async deleteTransfer(ref: TransferBlobRef): Promise<void> {
		const transferDir = this.#transferDir(ref);
		await rm(transferDir, { recursive: true, force: true });
		// Clean up empty prefix directory without disturbing concurrent transfers.
		const prefixDir = this.#prefixDir(ref.prefix);
		await rmdir(prefixDir).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT' && error.code !== 'EEXIST') {
				throw error;
			}
		});
	}

	async healthCheck(options: HealthCheckOptions = {}): Promise<boolean> {
		const readonly = options.readonly ?? false;
		if (readonly) {
			try {
				await access(this.rootDir, constants.R_OK);
				return true;
			} catch (error) {
				if (this.#allowMissingOnReadonly && (error as NodeJS.ErrnoException)?.code === 'ENOENT') {
					try {
						await access(dirname(this.rootDir), constants.R_OK);
						return true;
					} catch {
						return false;
					}
				}
				return false;
			}
		}

		const probePath = this.#confine(
			join(this.rootDir, `.healthcheck-${randomBytes(8).toString('hex')}`)
		);
		let handle: Awaited<ReturnType<typeof open>> | null = null;
		try {
			await mkdir(this.rootDir, { recursive: true, mode: 0o700 });
			handle = await open(probePath, 'wx', 0o600);
			await handle.close();
			handle = null;
			await rm(probePath, { force: true });
			return true;
		} catch {
			if (handle) {
				await handle.close().catch(() => {});
			}
			await rm(probePath, { force: true }).catch(() => {});
			return false;
		}
	}
}
