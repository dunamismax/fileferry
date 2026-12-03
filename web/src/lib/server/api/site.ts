/**
 * FileFerry site configuration, limits, and secret management.
 *
 * Reads deployment mode (`hosted` vs `selfhost`), tier limits (matching Q-6),
 * allowed origins, and the site secret (from systemd `LoadCredential=secret`,
 * `FILEFERRY_SECRET_FILE`, `FILEFERRY_SECRET`, or an in-memory ephemeral key).
 * Never writes or creates secret files in `candidate` mode.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeBase64Url } from '../../crypto/base64url.ts';
import type {
	ApiConfig,
	DeploymentMode,
	StorageUploadMode,
	TierLimits
} from '../../protocol-v1.ts';
import { hashNetwork, networkOf } from '../network.ts';
import type { AnonymousQuotaConfig } from '../transfers/quotas.ts';
import { parseAllowedOrigins } from './origin.ts';
import { PROTOCOL_VERSION } from './protocol.ts';

export const CHUNK_SIZE_BYTES = 5 * 1024 * 1024; // 5 MiB (D-1, D-4)
const GIB = 1024 * 1024 * 1024;

export const DEFAULT_FREE_LIMITS: TierLimits = {
	activeStorageQuotaBytes: null,
	allowedRetentionSeconds: [3_600, 86_400, 259_200],
	defaultMaxDownloads: 1,
	defaultRetentionSeconds: 86_400,
	maxDownloads: 10,
	maxRetentionSeconds: 259_200,
	maxTransferBytes: 2 * GIB
};

export const DEFAULT_PRO_LIMITS: TierLimits = {
	activeStorageQuotaBytes: 250 * GIB,
	allowedRetentionSeconds: [3_600, 86_400, 259_200, 604_800, 2_592_000],
	defaultMaxDownloads: 1,
	defaultRetentionSeconds: 604_800,
	maxDownloads: null,
	maxRetentionSeconds: 2_592_000,
	maxTransferBytes: 50 * GIB
};

export interface SiteOptions {
	candidate?: boolean;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
	if (!raw) return fallback;
	const parsed = Number(raw);
	if (!Number.isSafeInteger(parsed) || parsed <= 0) {
		throw new RangeError(`${name} must be a positive integer`);
	}
	return parsed;
}

function parseNullablePositiveInt(
	raw: string | undefined,
	fallback: number | null,
	name: string
): number | null {
	if (raw === undefined || raw === '') return fallback;
	if (raw.toLowerCase() === 'unlimited' || raw === '0') return null;
	return parsePositiveInt(raw, fallback ?? 1, name);
}

function resolveSecret(
	env: Record<string, string | undefined>,
	candidate: boolean
): { secret: Buffer; ephemeral: boolean } {
	const credentialPath = env.CREDENTIALS_DIRECTORY
		? join(env.CREDENTIALS_DIRECTORY, 'secret')
		: undefined;
	const filePath =
		env.FILEFERRY_SECRET_FILE ||
		(credentialPath && existsSync(credentialPath) ? credentialPath : undefined);
	if (filePath) {
		if (!existsSync(filePath)) {
			if (candidate) {
				return { secret: randomBytes(32), ephemeral: true };
			}
			throw new Error(`FILEFERRY_SECRET_FILE does not exist: ${filePath}`);
		}
		const content = readFileSync(filePath, 'utf8').trim();
		if (content.length < 16) {
			throw new Error('site secret must be at least 16 characters');
		}
		return { secret: Buffer.from(content, 'utf8'), ephemeral: false };
	}

	if (env.FILEFERRY_SECRET) {
		if (env.FILEFERRY_SECRET.length < 16) {
			throw new Error('FILEFERRY_SECRET must be at least 16 characters');
		}
		return { secret: Buffer.from(env.FILEFERRY_SECRET, 'utf8'), ephemeral: false };
	}

	return { secret: randomBytes(32), ephemeral: true };
}

export class Site {
	readonly mode: DeploymentMode;
	readonly storageMode: StorageUploadMode;
	readonly publicOrigin: URL | null;
	readonly allowedOrigins: Set<string>;
	readonly ephemeralSecret: boolean;
	readonly accountsEnabled: boolean;
	readonly billingEnabled: boolean;
	readonly freeLimits: TierLimits;
	readonly proLimits: TierLimits | null;
	readonly anonymousQuotas: AnonymousQuotaConfig;
	readonly #secret: Buffer;

	constructor(env: Record<string, string | undefined> = process.env, options: SiteOptions = {}) {
		const candidate = options.candidate ?? false;
		const rawMode = (env.FILEFERRY_MODE ?? 'selfhost').trim().toLowerCase();
		if (rawMode !== 'hosted' && rawMode !== 'selfhost') {
			throw new RangeError(`FILEFERRY_MODE must be 'hosted' or 'selfhost', got ${rawMode}`);
		}
		this.mode = rawMode;

		const directUpload = Boolean(env.STORAGE_BACKEND === 's3' && env.STORAGE_DIRECT_UPLOAD === '1');
		this.storageMode = directUpload ? 'direct' : 'proxy';

		this.publicOrigin = env.ORIGIN ? new URL(env.ORIGIN) : null;
		this.allowedOrigins = parseAllowedOrigins(env.FILEFERRY_ALLOWED_ORIGINS);

		const { secret, ephemeral } = resolveSecret(env, candidate);
		this.#secret = secret;
		this.ephemeralSecret = ephemeral;

		// Accounts & billing are wired in Phase 4; keep cleanly disabled in Phase 0–3 / selfhost.
		this.accountsEnabled =
			this.mode === 'hosted' && Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
		this.billingEnabled =
			this.mode === 'hosted' &&
			Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_ID_PRO);

		const maxTransferBytes = parsePositiveInt(
			env.FILEFERRY_MAX_BYTES,
			DEFAULT_FREE_LIMITS.maxTransferBytes,
			'FILEFERRY_MAX_BYTES'
		);
		const maxRetentionSeconds = parsePositiveInt(
			env.FILEFERRY_MAX_RETENTION_SECONDS,
			DEFAULT_FREE_LIMITS.maxRetentionSeconds,
			'FILEFERRY_MAX_RETENTION_SECONDS'
		);
		const maxDownloads = parseNullablePositiveInt(
			env.FILEFERRY_MAX_DOWNLOADS,
			this.mode === 'selfhost' ? null : DEFAULT_FREE_LIMITS.maxDownloads,
			'FILEFERRY_MAX_DOWNLOADS'
		);

		const baseRetentionChoices = [3_600, 86_400, 259_200, 604_800, 2_592_000].filter(
			(seconds) => seconds <= maxRetentionSeconds
		);
		if (!baseRetentionChoices.includes(maxRetentionSeconds)) {
			baseRetentionChoices.push(maxRetentionSeconds);
			baseRetentionChoices.sort((a, b) => a - b);
		}
		const defaultRetentionSeconds = baseRetentionChoices.includes(86_400)
			? 86_400
			: baseRetentionChoices[baseRetentionChoices.length - 1];

		this.freeLimits = {
			activeStorageQuotaBytes: null,
			allowedRetentionSeconds: baseRetentionChoices,
			defaultMaxDownloads: 1,
			defaultRetentionSeconds,
			maxDownloads,
			maxRetentionSeconds,
			maxTransferBytes
		};
		this.proLimits = this.mode === 'hosted' ? { ...DEFAULT_PRO_LIMITS } : null;
		this.anonymousQuotas = {
			dailyTransfers: parseNullablePositiveInt(
				env.FILEFERRY_ANON_DAILY_TRANSFERS,
				this.mode === 'hosted' ? 25 : null,
				'FILEFERRY_ANON_DAILY_TRANSFERS'
			),
			activeBytes: parseNullablePositiveInt(
				env.FILEFERRY_ANON_ACTIVE_BYTES,
				this.mode === 'hosted' ? 10 * GIB : null,
				'FILEFERRY_ANON_ACTIVE_BYTES'
			)
		};
	}

	/** Hash the client's IPv4 or IPv6 /64 network bucket using the site secret. */
	network(peer: string | undefined, forwardedFor?: string | string[] | undefined): string {
		return hashNetwork(this.#secret, networkOf(peer, forwardedFor));
	}

	/** Compute a domain-separated base64url HMAC-SHA256 tag under the site secret. */
	signToken(domainPrefix: string, payload: string): string {
		const digest = createHmac('sha256', this.#secret)
			.update(domainPrefix, 'utf8')
			.update(payload, 'utf8')
			.digest();
		return encodeBase64Url(digest);
	}

	/** Constant-time verification of a domain-separated base64url HMAC-SHA256 tag. */
	verifyToken(domainPrefix: string, payload: string, signature: string): boolean {
		const expected = this.signToken(domainPrefix, payload);
		if (expected.length !== signature.length) return false;
		return timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(signature, 'utf8'));
	}

	/** Public configuration payload served by `GET /api/config`. */
	config(): ApiConfig {
		return {
			chunkSizeBytes: CHUNK_SIZE_BYTES,
			features: {
				accounts: this.accountsEnabled,
				billing: this.billingEnabled,
				directUpload: this.storageMode === 'direct'
			},
			free: this.freeLimits,
			mode: this.mode,
			pro: this.proLimits,
			protocolVersion: PROTOCOL_VERSION,
			storageMode: this.storageMode
		};
	}
}
