/**
 * Authoritative PostgreSQL + BlobStore transfer lifecycle service (Protocol v1).
 *
 * Enforces:
 * - Zero-knowledge storage (only opaque ciphertext, encrypted manifest, and SHA-256 hashes).
 * - Tier limit validation (size, chunk geometry, retention, max downloads).
 * - Owner-authenticated resumable chunk uploads (idempotent proxy PUT & direct S3 confirm).
 * - Constant-time `K_auth` proof verification with 10-failure lockout & immediate burn.
 * - Safe metadata reads (`getMeta` NEVER decrements `downloads_used`).
 * - Immediate early burn invalidating active leases and wiping blobs.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Readable } from 'node:stream';
import { and, asc, eq, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { decodeBase64Url, encodeBase64Url } from '../../crypto/base64url.ts';
import {
	AUTH_HASH_PREFIX,
	AUTH_PROOF_BYTES,
	CHUNK_SIZE,
	GCM_IV_BYTES,
	GCM_TAG_BYTES
} from '../../crypto/constants.ts';
import type {
	AckTransferResponse,
	ApiError,
	BurnTransferResponse,
	ChunkUploadResponse,
	ClaimTransferResponse,
	CompleteTransferRequest,
	CompleteTransferResponse,
	ConfirmChunkRequest,
	CreateTransferRequest,
	CreateTransferResponse,
	PresignedChunkTarget,
	TierLimits,
	TransferMetaResponse,
	TransferStatusResponse
} from '../../protocol-v1.ts';
import { downloadLeases, transferChunks, transfers, type TransferRow } from '../db/schema.ts';
import type { Site } from '../api/site.ts';
import {
	BlobNotFoundError,
	BlobTooLargeError,
	DEFAULT_STORAGE_PREFIX,
	type BlobStore
} from '../storage/blob-store.ts';
import { issueLeaseToken, verifyLeaseToken } from './leases.ts';
import { checkAnonymousQuota } from './quotas.ts';

export const OWNER_TOKEN_HASH_PREFIX = 'fileferry-v1-owner:';
export const MAX_AUTH_FAILURES = 10;
export const DIRECT_INITIAL_PRESIGN_CAP = 64;
export const UPLOAD_PRESIGN_TTL_SECONDS = 900;

export type ServiceResult<T> =
	| { ok: true; status: number; body: T; headers?: Record<string, string> }
	| { ok: false; status: number; error: ApiError; headers?: Record<string, string> };

export type StreamServiceResult =
	| {
			ok: true;
			status: number;
			stream: Readable;
			contentLength: number;
			headers?: Record<string, string>;
	  }
	| { ok: false; status: number; error: ApiError; headers?: Record<string, string> };

export function hashOwnerToken(token: string): string {
	return createHash('sha256')
		.update(OWNER_TOKEN_HASH_PREFIX, 'utf8')
		.update(token, 'utf8')
		.digest('hex');
}

export function hashAuthProof(kAuthBytes: Uint8Array): string {
	return createHash('sha256').update(AUTH_HASH_PREFIX, 'utf8').update(kAuthBytes).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
	if (a.length !== b.length || a.length === 0) return false;
	const bufA = Buffer.from(a, 'utf8');
	const bufB = Buffer.from(b, 'utf8');
	if (bufA.byteLength !== bufB.byteLength) return false;
	return timingSafeEqual(bufA, bufB);
}

/**
 * Validates chunk geometry and returns total logical plaintext bytes, or an error message.
 */
export function validateChunkGeometry(
	chunkSize: number,
	chunkCount: number,
	totalCiphertextBytes: number
): { ok: true; totalPlaintextBytes: number } | { ok: false; message: string } {
	if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > CHUNK_SIZE) {
		return { ok: false, message: `chunkSize must be between 1 and ${CHUNK_SIZE} bytes.` };
	}
	if (!Number.isSafeInteger(chunkCount) || chunkCount < 1) {
		return { ok: false, message: 'chunkCount must be at least 1.' };
	}
	const overhead = chunkCount * GCM_TAG_BYTES;
	const totalPlaintextBytes = totalCiphertextBytes - overhead;
	if (!Number.isSafeInteger(totalPlaintextBytes) || totalPlaintextBytes < 0) {
		return { ok: false, message: 'totalCiphertextBytes is smaller than AEAD tag overhead.' };
	}
	if (chunkCount === 1) {
		if (totalPlaintextBytes > chunkSize) {
			return { ok: false, message: 'totalCiphertextBytes exceeds a single chunk.' };
		}
	} else {
		const minPlaintext = (chunkCount - 1) * chunkSize + 1;
		const maxPlaintext = chunkCount * chunkSize;
		if (totalPlaintextBytes < minPlaintext || totalPlaintextBytes > maxPlaintext) {
			return {
				ok: false,
				message: 'totalCiphertextBytes does not match chunkCount and chunkSize.'
			};
		}
	}
	return { ok: true, totalPlaintextBytes };
}

export function expectedChunkCiphertextBytes(
	chunkSize: number,
	chunkCount: number,
	totalCiphertextBytes: number,
	chunkIndex: number
): number {
	const fullChunkCiphertext = chunkSize + GCM_TAG_BYTES;
	if (chunkIndex < chunkCount - 1) {
		return fullChunkCiphertext;
	}
	return totalCiphertextBytes - (chunkCount - 1) * fullChunkCiphertext;
}

export interface TransferServiceOptions {
	pool: pg.Pool;
	blobStore: BlobStore;
	site: Site;
	now?: () => Date;
	storagePrefix?: string;
}

export interface CreateTransferContext {
	networkHash: string;
	ownerUserId?: string | null;
	limits?: TierLimits;
}

export class TransferService {
	readonly db: NodePgDatabase;
	readonly pool: pg.Pool;
	readonly blobStore: BlobStore;
	readonly site: Site;
	readonly #now: () => Date;
	readonly #storagePrefix: string;

	constructor({
		pool,
		blobStore,
		site,
		now = () => new Date(),
		storagePrefix = DEFAULT_STORAGE_PREFIX
	}: TransferServiceOptions) {
		this.pool = pool;
		this.db = drizzle(pool);
		this.blobStore = blobStore;
		this.site = site;
		this.#now = now;
		this.#storagePrefix = storagePrefix;
	}

	#verifyOwner(row: TransferRow, ownerToken: string | undefined): boolean {
		if (!ownerToken || ownerToken.length < 16 || ownerToken.length > 256) {
			return false;
		}
		return safeEqualHex(hashOwnerToken(ownerToken), row.ownerTokenHash);
	}

	async createTransfer(
		input: CreateTransferRequest,
		ctx: CreateTransferContext
	): Promise<ServiceResult<CreateTransferResponse>> {
		const limits = ctx.limits ?? this.site.freeLimits;
		const geometry = validateChunkGeometry(
			input.chunkSize,
			input.chunkCount,
			input.totalCiphertextBytes
		);
		if (!geometry.ok) {
			return { ok: false, status: 400, error: { code: 'bad_request', message: geometry.message } };
		}
		if (geometry.totalPlaintextBytes > limits.maxTransferBytes) {
			return {
				ok: false,
				status: 413,
				error: {
					code: 'payload_too_large',
					message: `Transfer size exceeds tier limit of ${limits.maxTransferBytes} bytes.`
				}
			};
		}
		if (input.retentionSeconds > limits.maxRetentionSeconds) {
			return {
				ok: false,
				status: 400,
				error: {
					code: 'bad_request',
					message: `Retention exceeds tier limit of ${limits.maxRetentionSeconds} seconds.`
				}
			};
		}
		if (limits.maxDownloads !== null) {
			if (input.maxDownloads === null || input.maxDownloads > limits.maxDownloads) {
				return {
					ok: false,
					status: 400,
					error: {
						code: 'bad_request',
						message: `maxDownloads must be between 1 and ${limits.maxDownloads} for this tier.`
					}
				};
			}
		}

		const now = this.#now();

		// Enforce per-network anonymous daily transfer & active-byte quotas (P2.4).
		if (!ctx.ownerUserId) {
			const quota = await checkAnonymousQuota(
				this.db,
				ctx.networkHash,
				input.totalCiphertextBytes,
				this.site.anonymousQuotas,
				now
			);
			if (!quota.ok) {
				return quota;
			}
		}

		const transferId = encodeBase64Url(randomBytes(16));
		const ownerToken = encodeBase64Url(randomBytes(32));
		const ownerTokenHash = hashOwnerToken(ownerToken);
		const expiresAt = new Date(now.getTime() + input.retentionSeconds * 1000);

		await this.db.insert(transfers).values({
			id: transferId,
			ownerUserId: ctx.ownerUserId ?? null,
			status: 'uploading',
			authHash: input.authHash ?? '',
			ownerTokenHash,
			encryptedManifest: null,
			manifestIv: null,
			requiresPassphrase: input.requiresPassphrase,
			failedAuthAttempts: 0,
			chunkSize: input.chunkSize,
			chunkCount: input.chunkCount,
			uploadedChunks: 0,
			totalCiphertextBytes: input.totalCiphertextBytes,
			maxDownloads: input.maxDownloads,
			downloadsUsed: 0,
			storageBackend: this.blobStore.backend,
			storagePrefix: this.#storagePrefix,
			uploaderNetworkHash: ctx.networkHash,
			expiresAt,
			createdAt: now
		});

		let uploadUrls: PresignedChunkTarget[] | null = null;
		if (
			this.blobStore.mode === 'direct' &&
			this.blobStore.presignUploadChunk &&
			input.chunkCount <= DIRECT_INITIAL_PRESIGN_CAP
		) {
			uploadUrls = [];
			for (let idx = 0; idx < input.chunkCount; idx += 1) {
				const expectedBytes = expectedChunkCiphertextBytes(
					input.chunkSize,
					input.chunkCount,
					input.totalCiphertextBytes,
					idx
				);
				const signed = await this.blobStore.presignUploadChunk(
					{ prefix: this.#storagePrefix, transferId, chunkIndex: idx },
					{ contentLength: expectedBytes, expiresInSeconds: UPLOAD_PRESIGN_TTL_SECONDS }
				);
				uploadUrls.push({
					chunkIndex: idx,
					url: signed.url,
					method: 'PUT',
					headers: signed.headers,
					expiresAt: signed.expiresAt
				});
			}
		}

		return {
			ok: true,
			status: 201,
			body: {
				transferId,
				ownerToken,
				storageMode: this.blobStore.mode,
				chunkSize: input.chunkSize,
				chunkCount: input.chunkCount,
				maxDownloads: input.maxDownloads,
				expiresAt: expiresAt.toISOString(),
				uploadUrls
			}
		};
	}

	async presignUploadChunk(
		transferId: string,
		chunkIndex: number,
		ownerToken: string | undefined
	): Promise<ServiceResult<PresignedChunkTarget>> {
		if (this.blobStore.mode !== 'direct' || !this.blobStore.presignUploadChunk) {
			return {
				ok: false,
				status: 400,
				error: {
					code: 'bad_request',
					message: 'Direct chunk presigning is only available in direct storage mode.'
				}
			};
		}

		const [row] = await this.db.select().from(transfers).where(eq(transfers.id, transferId));
		if (!row) {
			return {
				ok: false,
				status: 404,
				error: { code: 'not_found', message: 'Transfer not found.' }
			};
		}
		if (!this.#verifyOwner(row, ownerToken)) {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Invalid or missing owner token.' }
			};
		}
		if (row.status !== 'uploading') {
			return {
				ok: false,
				status: 409,
				error: { code: 'conflict', message: `Transfer is ${row.status} and cannot accept chunks.` }
			};
		}
		if (row.expiresAt <= this.#now()) {
			return { ok: false, status: 410, error: { code: 'gone', message: 'Transfer has expired.' } };
		}
		if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= row.chunkCount) {
			return {
				ok: false,
				status: 400,
				error: { code: 'bad_request', message: 'chunkIndex out of bounds.' }
			};
		}

		const expectedBytes = expectedChunkCiphertextBytes(
			row.chunkSize,
			row.chunkCount,
			row.totalCiphertextBytes,
			chunkIndex
		);
		const signed = await this.blobStore.presignUploadChunk(
			{ prefix: row.storagePrefix, transferId: row.id, chunkIndex },
			{ contentLength: expectedBytes, expiresInSeconds: UPLOAD_PRESIGN_TTL_SECONDS }
		);

		return {
			ok: true,
			status: 200,
			body: {
				chunkIndex,
				url: signed.url,
				method: 'PUT',
				headers: signed.headers,
				expiresAt: signed.expiresAt
			}
		};
	}

	async uploadChunk(
		transferId: string,
		chunkIndex: number,
		ownerToken: string | undefined,
		body: Uint8Array
	): Promise<ServiceResult<ChunkUploadResponse>> {
		const [row] = await this.db.select().from(transfers).where(eq(transfers.id, transferId));
		if (!row) {
			return {
				ok: false,
				status: 404,
				error: { code: 'not_found', message: 'Transfer not found.' }
			};
		}
		if (!this.#verifyOwner(row, ownerToken)) {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Invalid or missing owner token.' }
			};
		}
		if (row.status !== 'uploading') {
			return {
				ok: false,
				status: 409,
				error: { code: 'conflict', message: `Transfer is ${row.status} and cannot accept chunks.` }
			};
		}
		if (row.expiresAt <= this.#now()) {
			return { ok: false, status: 410, error: { code: 'gone', message: 'Transfer has expired.' } };
		}
		if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= row.chunkCount) {
			return {
				ok: false,
				status: 400,
				error: { code: 'bad_request', message: 'chunkIndex out of bounds.' }
			};
		}

		const expectedBytes = expectedChunkCiphertextBytes(
			row.chunkSize,
			row.chunkCount,
			row.totalCiphertextBytes,
			chunkIndex
		);
		if (body.byteLength !== expectedBytes) {
			return {
				ok: false,
				status: body.byteLength > row.chunkSize + GCM_TAG_BYTES ? 413 : 400,
				error: {
					code:
						body.byteLength > row.chunkSize + GCM_TAG_BYTES ? 'payload_too_large' : 'bad_request',
					message: `Chunk ${chunkIndex} must be exactly ${expectedBytes} ciphertext bytes, got ${body.byteLength}.`
				}
			};
		}

		let stored;
		try {
			stored = await this.blobStore.putChunk(
				{ prefix: row.storagePrefix, transferId: row.id, chunkIndex },
				body
			);
		} catch (error) {
			if (error instanceof BlobTooLargeError) {
				return {
					ok: false,
					status: 413,
					error: { code: 'payload_too_large', message: error.message }
				};
			}
			throw error;
		}

		return this.#recordChunk(row, chunkIndex, stored.bytes, stored.sha256);
	}

	async confirmChunk(
		transferId: string,
		chunkIndex: number,
		ownerToken: string | undefined,
		input: ConfirmChunkRequest
	): Promise<ServiceResult<ChunkUploadResponse>> {
		const [row] = await this.db.select().from(transfers).where(eq(transfers.id, transferId));
		if (!row) {
			return {
				ok: false,
				status: 404,
				error: { code: 'not_found', message: 'Transfer not found.' }
			};
		}
		if (!this.#verifyOwner(row, ownerToken)) {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Invalid or missing owner token.' }
			};
		}
		if (row.status !== 'uploading') {
			return {
				ok: false,
				status: 409,
				error: { code: 'conflict', message: `Transfer is ${row.status} and cannot confirm chunks.` }
			};
		}
		if (row.expiresAt <= this.#now()) {
			return { ok: false, status: 410, error: { code: 'gone', message: 'Transfer has expired.' } };
		}
		if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= row.chunkCount) {
			return {
				ok: false,
				status: 400,
				error: { code: 'bad_request', message: 'chunkIndex out of bounds.' }
			};
		}

		const expectedBytes = expectedChunkCiphertextBytes(
			row.chunkSize,
			row.chunkCount,
			row.totalCiphertextBytes,
			chunkIndex
		);
		if (input.ciphertextBytes !== expectedBytes) {
			return {
				ok: false,
				status: 400,
				error: {
					code: 'bad_request',
					message: `Chunk ${chunkIndex} must be exactly ${expectedBytes} ciphertext bytes.`
				}
			};
		}

		const stat = await this.blobStore.statChunk({
			prefix: row.storagePrefix,
			transferId: row.id,
			chunkIndex
		});
		if (!stat) {
			return {
				ok: false,
				status: 400,
				error: {
					code: 'bad_request',
					message: `Chunk ${chunkIndex} not found in object storage.`
				}
			};
		}
		if (stat.bytes !== expectedBytes) {
			return {
				ok: false,
				status: 400,
				error: {
					code: 'bad_request',
					message: `Stored chunk ${chunkIndex} size (${stat.bytes}) does not match expected ${expectedBytes}.`
				}
			};
		}

		return this.#recordChunk(row, chunkIndex, stat.bytes, input.sha256);
	}

	async #recordChunk(
		row: TransferRow,
		chunkIndex: number,
		ciphertextBytes: number,
		sha256: string
	): Promise<ServiceResult<ChunkUploadResponse>> {
		const now = this.#now();
		const updatedCount = await this.db.transaction(async (tx) => {
			// Re-verify transfer is still uploading under row lock so concurrent burn/complete wins.
			const locked = await tx.execute<{ status: string }>(
				sql`SELECT status FROM transfers WHERE id = ${row.id} FOR UPDATE`
			);
			const currentStatus = locked.rows[0]?.status;
			if (currentStatus !== 'uploading') {
				return null;
			}

			await tx
				.insert(transferChunks)
				.values({
					transferId: row.id,
					chunkIndex,
					ciphertextBytes,
					sha256,
					uploadedAt: now
				})
				.onConflictDoUpdate({
					target: [transferChunks.transferId, transferChunks.chunkIndex],
					set: {
						ciphertextBytes,
						sha256,
						uploadedAt: now
					}
				});

			const countRes = await tx.execute<{ cnt: number }>(
				sql`SELECT count(*)::int AS cnt FROM transfer_chunks WHERE transfer_id = ${row.id}`
			);
			const cnt = countRes.rows[0]?.cnt ?? 0;

			await tx.update(transfers).set({ uploadedChunks: cnt }).where(eq(transfers.id, row.id));

			return cnt;
		});

		if (updatedCount === null) {
			return {
				ok: false,
				status: 409,
				error: { code: 'conflict', message: 'Transfer is no longer accepting chunks.' }
			};
		}

		return {
			ok: true,
			status: 200,
			body: {
				chunkIndex,
				ciphertextBytes,
				sha256,
				uploadedChunks: updatedCount,
				chunkCount: row.chunkCount
			}
		};
	}

	async getStatus(
		transferId: string,
		ownerToken: string | undefined
	): Promise<ServiceResult<TransferStatusResponse>> {
		const [row] = await this.db.select().from(transfers).where(eq(transfers.id, transferId));
		if (!row) {
			return {
				ok: false,
				status: 404,
				error: { code: 'not_found', message: 'Transfer not found.' }
			};
		}
		if (!this.#verifyOwner(row, ownerToken)) {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Invalid or missing owner token.' }
			};
		}

		const chunkRows = await this.db
			.select({ chunkIndex: transferChunks.chunkIndex })
			.from(transferChunks)
			.where(eq(transferChunks.transferId, row.id))
			.orderBy(asc(transferChunks.chunkIndex));

		return {
			ok: true,
			status: 200,
			body: {
				transferId: row.id,
				status: row.status,
				storageMode: this.blobStore.mode,
				chunkSize: row.chunkSize,
				chunkCount: row.chunkCount,
				uploadedChunks: chunkRows.length,
				uploadedChunkIndices: chunkRows.map((c) => c.chunkIndex),
				totalCiphertextBytes: row.totalCiphertextBytes,
				downloadsUsed: row.downloadsUsed,
				maxDownloads: row.maxDownloads,
				expiresAt: row.expiresAt.toISOString(),
				completedAt: row.completedAt ? row.completedAt.toISOString() : null
			}
		};
	}

	async completeTransfer(
		transferId: string,
		ownerToken: string | undefined,
		input: CompleteTransferRequest
	): Promise<ServiceResult<CompleteTransferResponse>> {
		let manifestBytes: Uint8Array;
		let manifestIvBytes: Uint8Array;
		try {
			manifestBytes = decodeBase64Url(input.encryptedManifest);
			manifestIvBytes = decodeBase64Url(input.manifestIv);
		} catch {
			return {
				ok: false,
				status: 400,
				error: { code: 'bad_request', message: 'Invalid base64url encoding in manifest payload.' }
			};
		}
		if (manifestBytes.byteLength < GCM_TAG_BYTES) {
			return {
				ok: false,
				status: 400,
				error: { code: 'bad_request', message: 'encryptedManifest is shorter than GCM tag.' }
			};
		}
		if (manifestIvBytes.byteLength !== GCM_IV_BYTES) {
			return {
				ok: false,
				status: 400,
				error: { code: 'bad_request', message: 'manifestIv must decode to exactly 12 bytes.' }
			};
		}

		const now = this.#now();
		return this.db.transaction(async (tx): Promise<ServiceResult<CompleteTransferResponse>> => {
			const locked = await tx.execute<{
				id: string;
				status: string;
				owner_token_hash: string;
				auth_hash: string;
				chunk_count: number;
				total_ciphertext_bytes: string;
				expires_at: Date;
			}>(
				sql`SELECT id, status, owner_token_hash, auth_hash, chunk_count, total_ciphertext_bytes, expires_at
				    FROM transfers WHERE id = ${transferId} FOR UPDATE`
			);
			const row = locked.rows[0];
			if (!row) {
				return {
					ok: false,
					status: 404,
					error: { code: 'not_found', message: 'Transfer not found.' }
				};
			}
			if (
				!ownerToken ||
				ownerToken.length < 16 ||
				!safeEqualHex(hashOwnerToken(ownerToken), row.owner_token_hash)
			) {
				return {
					ok: false,
					status: 401,
					error: { code: 'unauthorized', message: 'Invalid or missing owner token.' }
				};
			}
			if (row.status !== 'uploading') {
				return {
					ok: false,
					status: 409,
					error: { code: 'conflict', message: `Transfer is already ${row.status}.` }
				};
			}
			if (new Date(row.expires_at) <= now) {
				return {
					ok: false,
					status: 410,
					error: { code: 'gone', message: 'Transfer has expired.' }
				};
			}

			// Resolve & verify authHash before marking ready.
			let finalAuthHash = row.auth_hash;
			if (input.authHash) {
				if (finalAuthHash && !safeEqualHex(finalAuthHash, input.authHash)) {
					return {
						ok: false,
						status: 400,
						error: {
							code: 'bad_request',
							message: 'authHash does not match the value registered at transfer creation.'
						}
					};
				}
				finalAuthHash = input.authHash;
			}
			if (!/^[0-9a-f]{64}$/.test(finalAuthHash)) {
				return {
					ok: false,
					status: 400,
					error: {
						code: 'bad_request',
						message: 'authHash is required before completing a transfer.'
					}
				};
			}

			const stats = await tx.execute<{
				cnt: number;
				min_idx: number | null;
				max_idx: number | null;
				sum_bytes: string | null;
			}>(
				sql`SELECT count(*)::int AS cnt,
				           min(chunk_index)::int AS min_idx,
				           max(chunk_index)::int AS max_idx,
				           coalesce(sum(ciphertext_bytes), 0)::bigint AS sum_bytes
				    FROM transfer_chunks WHERE transfer_id = ${transferId}`
			);
			const stat = stats.rows[0];
			const totalExpectedBytes = Number(row.total_ciphertext_bytes);
			if (
				!stat ||
				stat.cnt !== row.chunk_count ||
				stat.min_idx !== 0 ||
				stat.max_idx !== row.chunk_count - 1
			) {
				return {
					ok: false,
					status: 409,
					error: {
						code: 'conflict',
						message: `Cannot complete transfer: ${stat?.cnt ?? 0} of ${row.chunk_count} chunks uploaded.`
					}
				};
			}
			if (Number(stat.sum_bytes) !== totalExpectedBytes) {
				return {
					ok: false,
					status: 409,
					error: {
						code: 'conflict',
						message: 'Uploaded chunk byte total does not match declared totalCiphertextBytes.'
					}
				};
			}

			await tx
				.update(transfers)
				.set({
					authHash: finalAuthHash,
					encryptedManifest: Buffer.from(manifestBytes),
					manifestIv: Buffer.from(manifestIvBytes),
					uploadedChunks: row.chunk_count,
					status: 'ready',
					completedAt: now
				})
				.where(eq(transfers.id, transferId));

			return {
				ok: true,
				status: 200,
				body: {
					transferId,
					status: 'ready',
					completedAt: now.toISOString(),
					expiresAt: new Date(row.expires_at).toISOString()
				}
			};
		});
	}

	/**
	 * Verifies `X-FileFerry-Auth` against a `ready`, non-expired, non-exhausted transfer.
	 * Increments `failed_auth_attempts` on bad proof and burns the transfer at 10 failures.
	 * Never increments `downloads_used`.
	 */
	async verifyReadyTransferAuth(
		transferId: string,
		rawAuthHeader: string | undefined
	): Promise<
		| { ok: true; row: TransferRow }
		| { ok: false; status: number; error: ApiError; headers?: Record<string, string> }
	> {
		const [row] = await this.db.select().from(transfers).where(eq(transfers.id, transferId));
		if (!row || row.status === 'uploading') {
			return {
				ok: false,
				status: 404,
				error: { code: 'not_found', message: 'Transfer not found.' }
			};
		}
		const now = this.#now();
		if (
			row.status === 'burned' ||
			row.status === 'expired' ||
			row.expiresAt <= now ||
			(row.maxDownloads !== null && row.downloadsUsed >= row.maxDownloads)
		) {
			return {
				ok: false,
				status: 410,
				error: { code: 'gone', message: 'Transfer is no longer available.' }
			};
		}

		if (!rawAuthHeader) {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Missing X-FileFerry-Auth header.' }
			};
		}

		let valid = false;
		try {
			const kAuthBytes = decodeBase64Url(rawAuthHeader.trim());
			if (kAuthBytes.byteLength === AUTH_PROOF_BYTES) {
				const computed = hashAuthProof(kAuthBytes);
				valid = safeEqualHex(computed, row.authHash);
			}
		} catch {
			valid = false;
		}

		if (valid) {
			return { ok: true, row };
		}

		// Atomically record failed auth attempt and burn if limit reached.
		const updated = await this.db.execute<{
			failed_auth_attempts: number;
			storage_prefix: string;
			requires_passphrase: boolean;
		}>(
			sql`UPDATE transfers
			    SET failed_auth_attempts = failed_auth_attempts + 1
			    WHERE id = ${transferId} AND status = 'ready'
			    RETURNING failed_auth_attempts, storage_prefix, requires_passphrase`
		);
		const attemptRow = updated.rows[0];
		if (!attemptRow) {
			return {
				ok: false,
				status: 410,
				error: { code: 'gone', message: 'Transfer is no longer available.' }
			};
		}

		if (attemptRow.failed_auth_attempts >= MAX_AUTH_FAILURES) {
			await this.db.transaction(async (tx) => {
				await tx
					.update(transfers)
					.set({ status: 'burned', burnedAt: now })
					.where(and(eq(transfers.id, transferId), eq(transfers.status, 'ready')));
				await tx
					.update(downloadLeases)
					.set({ ackedAt: now, expiresAt: now })
					.where(eq(downloadLeases.transferId, transferId));
			});
			await this.blobStore.deleteTransfer({
				prefix: attemptRow.storage_prefix,
				transferId
			});
			return {
				ok: false,
				status: 410,
				error: {
					code: 'gone',
					message: 'Transfer locked and burned after too many failed authorization attempts.'
				}
			};
		}

		const remaining = Math.max(0, MAX_AUTH_FAILURES - attemptRow.failed_auth_attempts);
		const headers: Record<string, string> = {
			'x-fileferry-attempts-remaining': String(remaining)
		};
		if (attemptRow.requires_passphrase) {
			headers['x-fileferry-passphrase-required'] = '1';
		}
		return {
			ok: false,
			status: 401,
			headers,
			error: {
				code: 'unauthorized',
				message: attemptRow.requires_passphrase
					? 'Invalid decryption key or passphrase.'
					: 'Invalid decryption key.'
			}
		};
	}

	async getMeta(
		transferId: string,
		rawAuthHeader: string | undefined
	): Promise<ServiceResult<TransferMetaResponse>> {
		const auth = await this.verifyReadyTransferAuth(transferId, rawAuthHeader);
		if (!auth.ok) {
			return auth;
		}
		const { row } = auth;
		if (!row.encryptedManifest || !row.manifestIv) {
			return {
				ok: false,
				status: 404,
				error: { code: 'not_found', message: 'Transfer not found.' }
			};
		}

		const downloadsRemaining =
			row.maxDownloads === null ? null : Math.max(0, row.maxDownloads - row.downloadsUsed);

		return {
			ok: true,
			status: 200,
			body: {
				transferId: row.id,
				encryptedManifest: encodeBase64Url(row.encryptedManifest),
				manifestIv: encodeBase64Url(row.manifestIv),
				chunkSize: row.chunkSize,
				chunkCount: row.chunkCount,
				totalCiphertextBytes: row.totalCiphertextBytes,
				downloadsUsed: row.downloadsUsed,
				maxDownloads: row.maxDownloads,
				downloadsRemaining,
				expiresAt: row.expiresAt.toISOString(),
				requiresPassphrase: row.requiresPassphrase,
				storageMode: this.blobStore.mode
			}
		};
	}

	async burnTransfer(
		transferId: string,
		ownerToken: string | undefined
	): Promise<ServiceResult<BurnTransferResponse>> {
		const now = this.#now();
		const burned = await this.db.transaction(async (tx) => {
			const [row] = await tx.select().from(transfers).where(eq(transfers.id, transferId));
			if (!row) {
				return { kind: 'not_found' as const };
			}
			if (!this.#verifyOwner(row, ownerToken)) {
				return { kind: 'unauthorized' as const };
			}

			const burnedAt = row.burnedAt ?? now;
			await tx
				.update(transfers)
				.set({ status: 'burned', burnedAt })
				.where(eq(transfers.id, transferId));
			await tx
				.update(downloadLeases)
				.set({ ackedAt: now, expiresAt: now })
				.where(eq(downloadLeases.transferId, transferId));

			return {
				kind: 'ok' as const,
				storagePrefix: row.storagePrefix,
				burnedAt
			};
		});

		if (burned.kind === 'not_found') {
			return {
				ok: false,
				status: 404,
				error: { code: 'not_found', message: 'Transfer not found.' }
			};
		}
		if (burned.kind === 'unauthorized') {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Invalid or missing owner token.' }
			};
		}

		await this.blobStore.deleteTransfer({
			prefix: burned.storagePrefix,
			transferId
		});

		return {
			ok: true,
			status: 200,
			body: {
				transferId,
				status: 'burned',
				burnedAt: burned.burnedAt.toISOString()
			}
		};
	}

	async claimTransfer(
		transferId: string,
		rawAuthHeader: string | undefined
	): Promise<ServiceResult<ClaimTransferResponse>> {
		const auth = await this.verifyReadyTransferAuth(transferId, rawAuthHeader);
		if (!auth.ok) {
			return auth;
		}

		const now = this.#now();
		const claimed = await this.db.transaction(async (tx) => {
			// Single atomic UPDATE guarded by row-level lock prevents any burn-after-N race.
			const updated = await tx.execute<{
				id: string;
				chunk_count: number;
				total_ciphertext_bytes: string;
				downloads_used: number;
				max_downloads: number | null;
				storage_prefix: string;
			}>(
				sql`UPDATE transfers
				    SET downloads_used = downloads_used + 1
				    WHERE id = ${transferId}
				      AND status = 'ready'
				      AND expires_at > ${now}
				      AND (max_downloads IS NULL OR downloads_used < max_downloads)
				    RETURNING id, chunk_count, total_ciphertext_bytes, downloads_used, max_downloads, storage_prefix`
			);
			const row = updated.rows[0];
			if (!row) {
				return null;
			}

			const totalBytes = Number(row.total_ciphertext_bytes);
			const lease = issueLeaseToken(this.site, row.id, totalBytes, now);

			await tx.insert(downloadLeases).values({
				id: lease.leaseId,
				transferId: row.id,
				tokenHash: lease.tokenHash,
				expiresAt: lease.expiresAt,
				createdAt: now
			});

			return { row, lease };
		});

		if (!claimed) {
			return {
				ok: false,
				status: 410,
				error: { code: 'gone', message: 'Transfer download limit reached or expired.' }
			};
		}

		const { row, lease } = claimed;
		let downloadUrls: PresignedChunkTarget[] | null = null;
		if (
			this.blobStore.mode === 'direct' &&
			this.blobStore.presignDownloadChunk &&
			row.chunk_count <= DIRECT_INITIAL_PRESIGN_CAP
		) {
			downloadUrls = [];
			for (let idx = 0; idx < row.chunk_count; idx += 1) {
				const signed = await this.blobStore.presignDownloadChunk(
					{ prefix: row.storage_prefix, transferId: row.id, chunkIndex: idx },
					{ expiresInSeconds: lease.durationSeconds }
				);
				downloadUrls.push({
					chunkIndex: idx,
					url: signed.url,
					method: 'GET',
					headers: signed.headers,
					expiresAt: signed.expiresAt
				});
			}
		}

		const downloadsRemaining =
			row.max_downloads === null ? null : Math.max(0, row.max_downloads - row.downloads_used);

		return {
			ok: true,
			status: 200,
			body: {
				transferId: row.id,
				leaseToken: lease.leaseToken,
				leaseExpiresAt: lease.expiresAt.toISOString(),
				downloadsUsed: row.downloads_used,
				downloadsRemaining,
				storageMode: this.blobStore.mode,
				downloadUrls
			}
		};
	}

	async #validateActiveLease(
		transferId: string,
		rawLeaseHeader: string | undefined
	): Promise<
		| {
				ok: true;
				chunkCount: number;
				storagePrefix: string;
				remainingSeconds: number;
		  }
		| { ok: false; status: number; error: ApiError }
	> {
		const now = this.#now();
		const verified = verifyLeaseToken(this.site, rawLeaseHeader, transferId, now);
		if (!verified) {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Invalid or expired download lease.' }
			};
		}

		const lookup = await this.db.execute<{
			status: string;
			chunk_count: number;
			storage_prefix: string;
			acked_at: Date | null;
			expires_at: Date;
		}>(
			sql`SELECT t.status, t.chunk_count, t.storage_prefix, dl.acked_at, dl.expires_at
			    FROM download_leases dl
			    JOIN transfers t ON t.id = dl.transfer_id
			    WHERE dl.transfer_id = ${transferId} AND dl.token_hash = ${verified.tokenHash}`
		);
		const row = lookup.rows[0];
		if (!row) {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Download lease not found.' }
			};
		}
		if (row.status !== 'ready') {
			return {
				ok: false,
				status: 410,
				error: { code: 'gone', message: 'Transfer was burned or expired.' }
			};
		}
		const leaseExpiresAt = new Date(row.expires_at);
		if (row.acked_at !== null || leaseExpiresAt <= now) {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Download lease has ended.' }
			};
		}

		const remainingSeconds = Math.max(
			1,
			Math.floor((leaseExpiresAt.getTime() - now.getTime()) / 1000)
		);
		return {
			ok: true,
			chunkCount: row.chunk_count,
			storagePrefix: row.storage_prefix,
			remainingSeconds
		};
	}

	async getChunkStream(
		transferId: string,
		chunkIndex: number,
		rawLeaseHeader: string | undefined
	): Promise<StreamServiceResult> {
		const lease = await this.#validateActiveLease(transferId, rawLeaseHeader);
		if (!lease.ok) {
			return lease;
		}
		if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= lease.chunkCount) {
			return {
				ok: false,
				status: 400,
				error: { code: 'bad_request', message: 'chunkIndex out of bounds.' }
			};
		}
		try {
			const { stream, bytes } = await this.blobStore.getChunkStream({
				prefix: lease.storagePrefix,
				transferId,
				chunkIndex
			});
			return {
				ok: true,
				status: 200,
				stream,
				contentLength: bytes
			};
		} catch (error) {
			if (error instanceof BlobNotFoundError) {
				return {
					ok: false,
					status: 410,
					error: { code: 'gone', message: 'Transfer ciphertext is no longer available.' }
				};
			}
			throw error;
		}
	}

	async presignDownloadChunk(
		transferId: string,
		chunkIndex: number,
		rawLeaseHeader: string | undefined
	): Promise<ServiceResult<PresignedChunkTarget>> {
		if (this.blobStore.mode !== 'direct' || !this.blobStore.presignDownloadChunk) {
			return {
				ok: false,
				status: 400,
				error: {
					code: 'bad_request',
					message: 'Direct chunk download URLs are only available in direct storage mode.'
				}
			};
		}
		const lease = await this.#validateActiveLease(transferId, rawLeaseHeader);
		if (!lease.ok) {
			return lease;
		}
		if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= lease.chunkCount) {
			return {
				ok: false,
				status: 400,
				error: { code: 'bad_request', message: 'chunkIndex out of bounds.' }
			};
		}
		const signed = await this.blobStore.presignDownloadChunk(
			{ prefix: lease.storagePrefix, transferId, chunkIndex },
			{ expiresInSeconds: lease.remainingSeconds }
		);
		return {
			ok: true,
			status: 200,
			body: {
				chunkIndex,
				url: signed.url,
				method: 'GET',
				headers: signed.headers,
				expiresAt: signed.expiresAt
			}
		};
	}

	async ackTransfer(
		transferId: string,
		rawLeaseHeader: string | undefined
	): Promise<ServiceResult<AckTransferResponse>> {
		const now = this.#now();
		const verified = verifyLeaseToken(this.site, rawLeaseHeader, transferId, now);
		if (!verified) {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Invalid or expired download lease.' }
			};
		}

		const outcome = await this.db.transaction(async (tx) => {
			const transferRes = await tx.execute<{
				id: string;
				status: string;
				max_downloads: number | null;
				downloads_used: number;
				storage_prefix: string;
				expires_at: Date;
			}>(
				sql`SELECT id, status, max_downloads, downloads_used, storage_prefix, expires_at
				    FROM transfers WHERE id = ${transferId} FOR UPDATE`
			);
			const tRow = transferRes.rows[0];
			if (!tRow) {
				return { kind: 'not_found' as const };
			}

			const leaseRes = await tx.execute<{
				id: string;
				acked_at: Date | null;
				expires_at: Date;
			}>(
				sql`SELECT id, acked_at, expires_at
				    FROM download_leases
				    WHERE transfer_id = ${transferId} AND token_hash = ${verified.tokenHash}
				    FOR UPDATE`
			);
			const lRow = leaseRes.rows[0];
			if (!lRow) {
				return { kind: 'unauthorized' as const };
			}

			const ackedAt = lRow.acked_at ? new Date(lRow.acked_at) : now;
			if (!lRow.acked_at) {
				await tx.update(downloadLeases).set({ ackedAt: now }).where(eq(downloadLeases.id, lRow.id));
			}

			let shouldDeleteBlobs = false;
			let burned = tRow.status === 'burned';
			if (tRow.status === 'ready') {
				const activeRes = await tx.execute<{ cnt: number }>(
					sql`SELECT count(*)::int AS cnt
					    FROM download_leases
					    WHERE transfer_id = ${transferId}
					      AND acked_at IS NULL
					      AND expires_at > ${now}`
				);
				const activeCount = activeRes.rows[0]?.cnt ?? 0;
				const exhausted = tRow.max_downloads !== null && tRow.downloads_used >= tRow.max_downloads;
				const expired = new Date(tRow.expires_at) <= now;
				if ((exhausted || expired) && activeCount === 0) {
					const nextStatus = exhausted ? 'burned' : 'expired';
					await tx
						.update(transfers)
						.set({
							status: nextStatus,
							burnedAt: exhausted ? now : null
						})
						.where(eq(transfers.id, transferId));
					shouldDeleteBlobs = true;
					burned = exhausted;
				}
			}

			return {
				kind: 'ok' as const,
				ackedAt,
				burned,
				shouldDeleteBlobs,
				storagePrefix: tRow.storage_prefix
			};
		});

		if (outcome.kind === 'not_found') {
			return {
				ok: false,
				status: 404,
				error: { code: 'not_found', message: 'Transfer not found.' }
			};
		}
		if (outcome.kind === 'unauthorized') {
			return {
				ok: false,
				status: 401,
				error: { code: 'unauthorized', message: 'Download lease not found.' }
			};
		}

		if (outcome.shouldDeleteBlobs) {
			await this.blobStore.deleteTransfer({
				prefix: outcome.storagePrefix,
				transferId
			});
		}

		return {
			ok: true,
			status: 200,
			body: {
				transferId,
				ackedAt: outcome.ackedAt.toISOString(),
				burned: outcome.burned
			}
		};
	}
}
