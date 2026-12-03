/**
 * Background orphan, expiry, and exhausted-lease reaper.
 *
 * Runs once on startup and every 60 seconds (configurable) to:
 * 1. Expire `ready` transfers past `expires_at` once no un-acked active leases remain.
 * 2. Burn `ready` transfers that reached `max_downloads` once all active leases elapse.
 * 3. Expire abandoned `uploading` transfers older than 24 h (or past `expires_at`).
 * 4. Delete ciphertext blobs from `BlobStore` for every purged transfer.
 *
 * Strictly disabled in release-candidate mode (`FILEFERRY_CANDIDATE=1`, AGENTS.md §8).
 */
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import type { BlobStore } from '../storage/blob-store.ts';

export const DEFAULT_REAPER_INTERVAL_MS = 60_000;
export const DEFAULT_ABANDONED_UPLOAD_AGE_MS = 24 * 60 * 60 * 1000;

export interface ReaperSweepResult {
	expired: number;
	burnedExhausted: number;
	abandonedUploads: number;
	blobsDeleted: number;
}

export interface TransferReaperOptions {
	pool: pg.Pool;
	blobStore: BlobStore;
	candidate?: boolean;
	intervalMs?: number;
	abandonedUploadAgeMs?: number;
	now?: () => Date;
}

type PurgedRow = {
	id: string;
	storage_prefix: string;
};

export class TransferReaper {
	readonly #db: NodePgDatabase;
	readonly #blobStore: BlobStore;
	readonly #candidate: boolean;
	readonly #intervalMs: number;
	readonly #abandonedUploadAgeMs: number;
	readonly #now: () => Date;
	#timer: ReturnType<typeof setInterval> | null = null;
	#running = false;

	constructor({
		pool,
		blobStore,
		candidate = false,
		intervalMs = DEFAULT_REAPER_INTERVAL_MS,
		abandonedUploadAgeMs = DEFAULT_ABANDONED_UPLOAD_AGE_MS,
		now = () => new Date()
	}: TransferReaperOptions) {
		this.#db = drizzle(pool);
		this.#blobStore = blobStore;
		this.#candidate = candidate;
		this.#intervalMs = intervalMs;
		this.#abandonedUploadAgeMs = abandonedUploadAgeMs;
		this.#now = now;
	}

	get active(): boolean {
		return this.#timer !== null;
	}

	async runSweep(): Promise<ReaperSweepResult> {
		if (this.#candidate) {
			return { expired: 0, burnedExhausted: 0, abandonedUploads: 0, blobsDeleted: 0 };
		}
		if (this.#running) {
			return { expired: 0, burnedExhausted: 0, abandonedUploads: 0, blobsDeleted: 0 };
		}
		this.#running = true;
		try {
			const now = this.#now();
			const abandonedCutoff = new Date(now.getTime() - this.#abandonedUploadAgeMs);

			// 1. Ready transfers past expires_at with zero active un-acked leases.
			const expiredRes = await this.#db.execute<PurgedRow>(
				sql`UPDATE transfers t
				    SET status = 'expired'
				    WHERE t.status = 'ready'
				      AND t.expires_at <= ${now}
				      AND NOT EXISTS (
				        SELECT 1 FROM download_leases dl
				        WHERE dl.transfer_id = t.id
				          AND dl.acked_at IS NULL
				          AND dl.expires_at > ${now}
				      )
				    RETURNING t.id, t.storage_prefix`
			);

			// 2. Ready transfers that exhausted max_downloads and whose leases have all acked or elapsed.
			const exhaustedRes = await this.#db.execute<PurgedRow>(
				sql`UPDATE transfers t
				    SET status = 'burned', burned_at = COALESCE(t.burned_at, ${now})
				    WHERE t.status = 'ready'
				      AND t.max_downloads IS NOT NULL
				      AND t.downloads_used >= t.max_downloads
				      AND NOT EXISTS (
				        SELECT 1 FROM download_leases dl
				        WHERE dl.transfer_id = t.id
				          AND dl.acked_at IS NULL
				          AND dl.expires_at > ${now}
				      )
				    RETURNING t.id, t.storage_prefix`
			);

			// 3. Abandoned uploading transfers older than 24 h (or already past expires_at).
			const abandonedRes = await this.#db.execute<PurgedRow>(
				sql`UPDATE transfers t
				    SET status = 'expired'
				    WHERE t.status = 'uploading'
				      AND (t.created_at <= ${abandonedCutoff} OR t.expires_at <= ${now})
				    RETURNING t.id, t.storage_prefix`
			);

			const toWipe = [...expiredRes.rows, ...exhaustedRes.rows, ...abandonedRes.rows];
			let blobsDeleted = 0;
			for (const row of toWipe) {
				try {
					await this.#blobStore.deleteTransfer({
						prefix: row.storage_prefix,
						transferId: row.id
					});
					blobsDeleted += 1;
				} catch (error) {
					const name = error instanceof Error ? error.name : 'Error';
					console.error(`Reaper blob delete failed (${name})`);
				}
			}

			return {
				expired: expiredRes.rows.length,
				burnedExhausted: exhaustedRes.rows.length,
				abandonedUploads: abandonedRes.rows.length,
				blobsDeleted
			};
		} finally {
			this.#running = false;
		}
	}

	async start(): Promise<void> {
		if (this.#candidate || this.#timer !== null) return;
		await this.runSweep().catch((error) => {
			const name = error instanceof Error ? error.name : 'Error';
			console.error(`Reaper startup sweep failed (${name})`);
		});
		this.#timer = setInterval(() => {
			void this.runSweep().catch((error) => {
				const name = error instanceof Error ? error.name : 'Error';
				console.error(`Reaper periodic sweep failed (${name})`);
			});
		}, this.#intervalMs);
		this.#timer.unref();
	}

	stop(): void {
		if (this.#timer !== null) {
			clearInterval(this.#timer);
			this.#timer = null;
		}
	}
}
