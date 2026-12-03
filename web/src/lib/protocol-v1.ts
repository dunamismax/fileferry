// Single source of truth for FileFerry HTTP Transfer Protocol v1 DTOs.
// Keep this file limited to pure type declarations (alphabetical, one union per line)
// matched at compile time against runtime Valibot validators in src/lib/server/api/protocol.ts.

export type AckTransferResponse = {
	ackedAt: string;
	burned: boolean;
	transferId: string;
};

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
	| 'conflict'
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

export type BurnTransferResponse = {
	burnedAt: string;
	status: 'burned';
	transferId: string;
};

export type ChunkUploadResponse = {
	chunkCount: number;
	chunkIndex: number;
	ciphertextBytes: number;
	sha256: string;
	uploadedChunks: number;
};

export type ClaimTransferResponse = {
	downloadsRemaining: number | null;
	downloadsUsed: number;
	downloadUrls: PresignedChunkTarget[] | null;
	leaseExpiresAt: string;
	leaseToken: string;
	storageMode: StorageUploadMode;
	transferId: string;
};

export type CompleteTransferRequest = {
	authHash?: string;
	encryptedManifest: string;
	manifestIv: string;
};

export type CompleteTransferResponse = {
	completedAt: string;
	expiresAt: string;
	status: 'ready';
	transferId: string;
};

export type ConfirmChunkRequest = {
	ciphertextBytes: number;
	sha256: string;
};

export type CreateTransferRequest = {
	authHash?: string;
	chunkCount: number;
	chunkSize: number;
	maxDownloads: number | null;
	requiresPassphrase: boolean;
	retentionSeconds: number;
	totalCiphertextBytes: number;
};

export type CreateTransferResponse = {
	chunkCount: number;
	chunkSize: number;
	expiresAt: string;
	maxDownloads: number | null;
	ownerToken: string;
	storageMode: StorageUploadMode;
	transferId: string;
	uploadUrls: PresignedChunkTarget[] | null;
};

export type DeploymentMode = 'hosted' | 'selfhost';

export type PresignedChunkTarget = {
	chunkIndex: number;
	expiresAt: string;
	headers: Record<string, string>;
	method: 'GET' | 'PUT';
	url: string;
};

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

export type TransferLifecycleStatus = 'burned' | 'expired' | 'ready' | 'uploading';

export type TransferMetaResponse = {
	chunkCount: number;
	chunkSize: number;
	downloadsRemaining: number | null;
	downloadsUsed: number;
	encryptedManifest: string;
	expiresAt: string;
	manifestIv: string;
	maxDownloads: number | null;
	requiresPassphrase: boolean;
	storageMode: StorageUploadMode;
	totalCiphertextBytes: number;
	transferId: string;
};

export type TransferStatusResponse = {
	chunkCount: number;
	chunkSize: number;
	completedAt: string | null;
	downloadsUsed: number;
	expiresAt: string;
	maxDownloads: number | null;
	status: TransferLifecycleStatus;
	storageMode: StorageUploadMode;
	totalCiphertextBytes: number;
	transferId: string;
	uploadedChunkIndices: number[];
	uploadedChunks: number;
};
