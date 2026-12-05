/**
 * Single source of truth for FileFerry public policy statements: tier limits,
 * retention windows, backup exclusion guarantees, cipher suite parameters, and
 * public support/security channels (Q-6, Q-7, D-1–D-10).
 *
 * Verified against live server configuration and Container v1 constants by
 * `policies.spec.ts` so public docs never drift from code.
 */

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

export const SITE_ORIGIN = 'https://fileferry.app';
export const SITE_NAME = 'FileFerry';
export const LICENSE_NAME = 'MIT License';

export const PRO_PRICE_USD_MONTHLY = 9;
export const PRO_PRICE_LABEL = `$${PRO_PRICE_USD_MONTHLY}/mo`;

export const FREE_TIER_POLICY = {
	name: 'Free',
	subtitle: 'No sign-up required',
	priceLabel: '$0',
	maxTransferBytes: 2 * GIB,
	maxTransferLabel: '2 GB',
	allowedRetentionSeconds: [3_600, 86_400, 259_200] as readonly number[],
	defaultRetentionSeconds: 86_400,
	maxRetentionSeconds: 259_200,
	retentionLabel: '1 h, 24 h (default), or 72 h',
	defaultMaxDownloads: 1,
	maxDownloads: 10,
	downloadsLabel: 'Burn after 1 (default), 3, 5, or 10',
	activeStorageQuotaBytes: null as number | null,
	activeStorageQuotaLabel: 'No account storage required'
} as const;

export const PRO_TIER_POLICY = {
	name: 'Pro',
	subtitle: 'Optional Google sign-in + Stripe',
	priceLabel: PRO_PRICE_LABEL,
	maxTransferBytes: 50 * GIB,
	maxTransferLabel: '50 GB',
	allowedRetentionSeconds: [3_600, 86_400, 259_200, 604_800, 2_592_000] as readonly number[],
	defaultRetentionSeconds: 604_800,
	maxRetentionSeconds: 2_592_000,
	retentionLabel: '1 h up to 30 days',
	defaultMaxDownloads: 1,
	maxDownloads: null as number | null,
	downloadsLabel: 'Burn after 1 up to Unlimited',
	activeStorageQuotaBytes: 250 * GIB,
	activeStorageQuotaLabel: '250 GB active storage quota'
} as const;

export const SELFHOST_TIER_POLICY = {
	name: 'Self-Hosted',
	subtitle: 'MIT-licensed Docker or Linux',
	priceLabel: 'Free · MIT',
	maxTransferLabel: 'Operator-configured',
	retentionLabel: 'Operator-configured',
	downloadsLabel: 'Operator-configured (Unlimited default)',
	storageLabel: 'Local disk (default) or S3 / R2 / Backblaze B2 / MinIO'
} as const;

export const CRYPTO_POLICY = {
	containerVersion: 1,
	cipherSuite: 'AES-256-GCM',
	keyDerivation: 'HKDF-SHA-256',
	passphraseKdf: 'PBKDF2-SHA-256',
	pbkdf2Iterations: 600_000,
	pbkdf2IterationsLabel: '600,000',
	chunkSizeBytes: 5 * MIB,
	chunkSizeLabel: '5 MiB',
	gcmIvBytes: 12,
	gcmTagBytes: 16,
	masterKeyBytes: 32,
	masterKeyBits: 256,
	masterKeyBase64UrlLength: 43,
	verifyWordCount: 4,
	verifyWordlistName: 'BIP-39 English (2048 words)',
	maxAuthFailures: 10,
	cryptoFilesPath: '/crypto-files.json',
	fallbackToPlaintext: false
} as const;

export const PRIVACY_POLICY = {
	blobStoragePath: '/var/lib/fileferry/blobs',
	blobsExcludedFromBackups: true,
	caddyAccessLogsEnabled: false,
	thirdPartyAnalyticsEnabled: false,
	downloadRobotsDirective: 'noindex, nofollow',
	downloadReferrerPolicy: 'no-referrer',
	permissionsPolicy: 'camera=(), microphone=(), geolocation=()',
	postgresBackupPolicy:
		'PostgreSQL metadata tables (opaque transfer IDs, ciphertext sizes, expiry timestamps, and hashed auth/burn tokens — zero filenames, MIME types, notes, or decryption keys) are included in encrypted host database backups for disaster recovery.',
	blobExclusionPromise:
		'Ciphertext blob directories (/var/lib/fileferry/blobs) and S3/R2 ciphertext objects are strictly excluded from all server and off-site backups. Once a transfer is burned or expires, its ciphertext is unlinked immediately and cannot be recovered.'
} as const;

export const SUPPORT_CHANNELS = {
	supportEmail: 'support@fileferry.app',
	securityEmail: 'security@fileferry.app',
	githubRepoUrl: 'https://github.com/dunamismax/fileferry',
	githubIssuesUrl: 'https://github.com/dunamismax/fileferry/issues',
	codebergRepoUrl: 'https://codeberg.org/dunamismax/fileferry',
	codebergIssuesUrl: 'https://codeberg.org/dunamismax/fileferry/issues',
	securityPolicyUrl: 'https://github.com/dunamismax/fileferry/blob/main/SECURITY.md',
	privateAdvisoryUrl: 'https://github.com/dunamismax/fileferry/security/advisories/new',
	licenseUrl: 'https://github.com/dunamismax/fileferry/blob/main/LICENSE',
	dockerImageRef: 'ghcr.io/dunamismax/fileferry-web'
} as const;
