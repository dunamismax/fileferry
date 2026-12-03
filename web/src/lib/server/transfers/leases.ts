/**
 * Signed, time-bounded download leases for atomic burn-after-download (D-3).
 *
 * Domain separator: `"fileferry-v1-lease:"` (AGENTS.md §8 — frozen once deployed).
 * Lease tokens carry `<leaseId>.<transferId>.<expiresAtEpochSec>.<nonce>.<hmac>`
 * and are stored hashed (`SHA-256("fileferry-v1-lease:" || token)`) in
 * `download_leases.token_hash` so active leases can be invalidated instantly on
 * owner `DELETE` (burn) or `ack`.
 */
import { createHash, randomBytes } from 'node:crypto';
import { encodeBase64Url } from '../../crypto/base64url.ts';
import type { Site } from '../api/site.ts';

export const LEASE_DOMAIN_PREFIX = 'fileferry-v1-lease:';
export const MIN_LEASE_SECONDS = 15 * 60; // 15 minutes
export const MAX_LEASE_SECONDS = 2 * 60 * 60; // 2 hours
const LEASE_BYTES_PER_SECOND_FLOOR = 8 * 1024 * 1024; // 8 MiB/s conservative floor

export interface IssuedLease {
	leaseId: string;
	leaseToken: string;
	tokenHash: string;
	expiresAt: Date;
	durationSeconds: number;
}

export interface VerifiedLeaseToken {
	leaseId: string;
	transferId: string;
	tokenHash: string;
	expiresAtMs: number;
}

/**
 * Computes lease duration: minimum 15 minutes, scaling cleanly up to 2 hours
 * for multi-gigabyte transfers so final-slot downloads finish reliably.
 */
export function leaseDurationSeconds(totalCiphertextBytes: number): number {
	const scaled =
		MIN_LEASE_SECONDS + Math.ceil(Math.max(0, totalCiphertextBytes) / LEASE_BYTES_PER_SECOND_FLOOR);
	return Math.min(MAX_LEASE_SECONDS, Math.max(MIN_LEASE_SECONDS, scaled));
}

export function hashLeaseToken(leaseToken: string): string {
	return createHash('sha256')
		.update(LEASE_DOMAIN_PREFIX, 'utf8')
		.update(leaseToken, 'utf8')
		.digest('hex');
}

export function issueLeaseToken(
	site: Site,
	transferId: string,
	totalCiphertextBytes: number,
	now: Date = new Date()
): IssuedLease {
	const durationSeconds = leaseDurationSeconds(totalCiphertextBytes);
	const expiresAtEpochSec = Math.floor(now.getTime() / 1000) + durationSeconds;
	const expiresAt = new Date(expiresAtEpochSec * 1000);
	const leaseId = encodeBase64Url(randomBytes(16));
	const nonce = encodeBase64Url(randomBytes(16));
	const payload = `${leaseId}.${transferId}.${expiresAtEpochSec}.${nonce}`;
	const sig = site.signToken(LEASE_DOMAIN_PREFIX, payload);
	const leaseToken = `${payload}.${sig}`;
	return {
		leaseId,
		leaseToken,
		tokenHash: hashLeaseToken(leaseToken),
		expiresAt,
		durationSeconds
	};
}

export function verifyLeaseToken(
	site: Site,
	rawToken: string | undefined,
	expectedTransferId: string,
	now: Date = new Date()
): VerifiedLeaseToken | null {
	if (!rawToken) return null;
	const token = rawToken.trim();
	const parts = token.split('.');
	if (parts.length !== 5) return null;
	const [leaseId, transferId, expiresSecStr, nonce, sig] = parts as [
		string,
		string,
		string,
		string,
		string
	];
	if (!leaseId || !transferId || !expiresSecStr || !nonce || !sig) return null;
	if (transferId !== expectedTransferId) return null;
	if (!/^\d+$/.test(expiresSecStr)) return null;

	const payload = `${leaseId}.${transferId}.${expiresSecStr}.${nonce}`;
	if (!site.verifyToken(LEASE_DOMAIN_PREFIX, payload, sig)) {
		return null;
	}

	const expiresAtMs = Number(expiresSecStr) * 1000;
	if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= now.getTime()) {
		return null;
	}

	return {
		leaseId,
		transferId,
		tokenHash: hashLeaseToken(token),
		expiresAtMs
	};
}
