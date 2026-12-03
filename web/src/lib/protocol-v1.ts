// Single source of truth for FileFerry HTTP Transfer Protocol v1 DTOs.
// Keep this file limited to pure type declarations (alphabetical, one union per line)
// matched at compile time against runtime Valibot validators in src/lib/server/api/protocol.ts.

export type ApiConfig = {
	chunkSizeBytes: number;
	features: ApiFeatures;
	free: TierLimits;
	mode: DeploymentMode;
	pro: TierLimits | null;
	protocolVersion: 1;
	storageMode: StorageUploadMode;
};

export type ApiError = {
	code: ApiErrorCode;
	message: string;
};

export type ApiErrorCode =
	| 'bad_request'
	| 'candidate_readonly'
	| 'forbidden'
	| 'gone'
	| 'internal_error'
	| 'method_not_allowed'
	| 'not_found'
	| 'payload_too_large'
	| 'rate_limited'
	| 'unauthorized';

export type ApiFeatures = {
	accounts: boolean;
	billing: boolean;
	directUpload: boolean;
};

export type DeploymentMode = 'hosted' | 'selfhost';

export type StorageUploadMode = 'direct' | 'proxy';

export type TierLimits = {
	activeStorageQuotaBytes: number | null;
	allowedRetentionSeconds: number[];
	defaultMaxDownloads: number;
	defaultRetentionSeconds: number;
	maxDownloads: number | null;
	maxRetentionSeconds: number;
	maxTransferBytes: number;
};
