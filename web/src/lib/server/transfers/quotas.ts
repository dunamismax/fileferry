/**
 * Per-network anonymous quotas preventing storage-fill abuse while keeping
 * anonymous transfers generous for real users (P2.4).
 *
 * Uses the existing `transfers_network_created_idx (uploader_network_hash, created_at)`
 * index so quota checks stay fast under load.
 */
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ApiError } from '../../protocol-v1.ts';

export interface AnonymousQuotaConfig {
	/** Max anonymous transfers created per network hash in a rolling 24 h window, or null for unlimited. */
	dailyTransfers: number | null;
	/** Max active (uploading/ready, non-expired) ciphertext bytes per network hash, or null for unlimited. */
	activeBytes: number | null;
}

export type QuotaCheckResult =
	{ ok: true } | { ok: false; status: 429; error: ApiError; headers: Record<string, string> };

const DAY_MS = 24 * 60 * 60 * 1000;

export async function checkAnonymousQuota(
	db: NodePgDatabase,
	networkHash: string,
	incomingCiphertextBytes: number,
	config: AnonymousQuotaConfig,
	now: Date
): Promise<QuotaCheckResult> {
	if (config.dailyTransfers !== null) {
		const since = new Date(now.getTime() - DAY_MS);
		const countRes = await db.execute<{ cnt: number }>(
			sql`SELECT count(*)::int AS cnt
			    FROM transfers
			    WHERE uploader_network_hash = ${networkHash}
			      AND owner_user_id IS NULL
			      AND created_at > ${since}`
		);
		const used = countRes.rows[0]?.cnt ?? 0;
		if (used >= config.dailyTransfers) {
			return {
				ok: false,
				status: 429,
				headers: { 'retry-after': '3600' },
				error: {
					code: 'rate_limited',
					message: `Anonymous daily transfer quota (${config.dailyTransfers}/24h) reached for this network.`
				}
			};
		}
	}

	if (config.activeBytes !== null) {
		const bytesRes = await db.execute<{ total: string }>(
			sql`SELECT coalesce(sum(total_ciphertext_bytes), 0)::bigint AS total
			    FROM transfers
			    WHERE uploader_network_hash = ${networkHash}
			      AND owner_user_id IS NULL
			      AND status IN ('uploading', 'ready')
			      AND expires_at > ${now}`
		);
		const active = Number(bytesRes.rows[0]?.total ?? 0);
		if (active + incomingCiphertextBytes > config.activeBytes) {
			return {
				ok: false,
				status: 429,
				headers: { 'retry-after': '3600' },
				error: {
					code: 'rate_limited',
					message: `Anonymous active storage quota (${config.activeBytes} bytes) exceeded for this network.`
				}
			};
		}
	}

	return { ok: true };
}
