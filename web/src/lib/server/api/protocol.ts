/**
 * Valibot runtime schemas for HTTP Transfer Protocol v1, compile-time checked
 * against `src/lib/protocol-v1.ts` so wire types and validators never drift.
 */
import * as v from 'valibot';
import { CHUNK_SIZE, MAX_CHUNK_CIPHERTEXT_BYTES } from '../../crypto/constants.ts';
import type {
	AckTransferResponse,
	ApiConfig,
	ApiError,
	ApiErrorCode,
	ApiFeatures,
	BurnTransferResponse,
	ChunkUploadResponse,
	ClaimTransferResponse,
	CompleteTransferRequest,
	CompleteTransferResponse,
	ConfirmChunkRequest,
	CreateTransferRequest,
	CreateTransferResponse,
	DeploymentMode,
	PresignedChunkTarget,
	StorageUploadMode,
	TierLimits,
	TransferLifecycleStatus,
	TransferMetaResponse,
	TransferStatusResponse
} from '../../protocol-v1.ts';

export const PROTOCOL_VERSION = 1 as const;

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const TRANSFER_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

export const Sha256HexSchema = v.pipe(
	v.string(),
	v.regex(SHA256_HEX_REGEX, 'Expected 64 lowercase hexadecimal characters')
);

export const Base64UrlSchema = v.pipe(
	v.string(),
	v.minLength(1),
	v.regex(BASE64URL_REGEX, 'Expected unpadded base64url string')
);

export const TransferIdSchema = v.pipe(
	v.string(),
	v.regex(TRANSFER_ID_REGEX, 'Expected valid transferId')
);

export const ApiErrorCodeSchema = v.picklist([
	'bad_request',
	'candidate_readonly',
	'conflict',
	'forbidden',
	'gone',
	'internal_error',
	'method_not_allowed',
	'not_found',
	'payload_too_large',
	'rate_limited',
	'unauthorized'
]);

export const ApiErrorSchema = v.strictObject({
	code: ApiErrorCodeSchema,
	message: v.pipe(v.string(), v.minLength(1))
});

export const DeploymentModeSchema = v.picklist(['hosted', 'selfhost']);
export const StorageUploadModeSchema = v.picklist(['direct', 'proxy']);
export const TransferLifecycleStatusSchema = v.picklist([
	'burned',
	'expired',
	'ready',
	'uploading'
]);

export const ApiFeaturesSchema = v.strictObject({
	accounts: v.boolean(),
	billing: v.boolean(),
	directUpload: v.boolean()
});

export const TierLimitsSchema = v.strictObject({
	activeStorageQuotaBytes: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
	allowedRetentionSeconds: v.pipe(
		v.array(v.pipe(v.number(), v.integer(), v.minValue(60))),
		v.minLength(1)
	),
	defaultMaxDownloads: v.pipe(v.number(), v.integer(), v.minValue(1)),
	defaultRetentionSeconds: v.pipe(v.number(), v.integer(), v.minValue(60)),
	maxDownloads: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
	maxRetentionSeconds: v.pipe(v.number(), v.integer(), v.minValue(60)),
	maxTransferBytes: v.pipe(v.number(), v.integer(), v.minValue(1))
});

export const ApiConfigSchema = v.strictObject({
	chunkSizeBytes: v.pipe(v.number(), v.integer(), v.minValue(1)),
	features: ApiFeaturesSchema,
	free: TierLimitsSchema,
	mode: DeploymentModeSchema,
	pro: v.nullable(TierLimitsSchema),
	protocolVersion: v.literal(1),
	storageMode: StorageUploadModeSchema
});

export const PresignedChunkTargetSchema = v.strictObject({
	chunkIndex: v.pipe(v.number(), v.integer(), v.minValue(0)),
	expiresAt: v.pipe(v.string(), v.minLength(1)),
	headers: v.record(v.string(), v.string()),
	method: v.picklist(['GET', 'PUT']),
	url: v.pipe(v.string(), v.minLength(1))
});

export const CreateTransferRequestSchema = v.strictObject({
	authHash: v.optional(Sha256HexSchema),
	chunkCount: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100_000)),
	chunkSize: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(CHUNK_SIZE)),
	maxDownloads: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1_000_000))),
	requiresPassphrase: v.boolean(),
	retentionSeconds: v.pipe(v.number(), v.integer(), v.minValue(60)),
	totalCiphertextBytes: v.pipe(v.number(), v.integer(), v.minValue(16))
});

export const CreateTransferResponseSchema = v.strictObject({
	chunkCount: v.pipe(v.number(), v.integer(), v.minValue(1)),
	chunkSize: v.pipe(v.number(), v.integer(), v.minValue(1)),
	expiresAt: v.pipe(v.string(), v.minLength(1)),
	maxDownloads: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
	ownerToken: Base64UrlSchema,
	storageMode: StorageUploadModeSchema,
	transferId: TransferIdSchema,
	uploadUrls: v.nullable(v.array(PresignedChunkTargetSchema))
});

export const ConfirmChunkRequestSchema = v.strictObject({
	ciphertextBytes: v.pipe(
		v.number(),
		v.integer(),
		v.minValue(16),
		v.maxValue(MAX_CHUNK_CIPHERTEXT_BYTES)
	),
	sha256: Sha256HexSchema
});

export const ChunkUploadResponseSchema = v.strictObject({
	chunkCount: v.pipe(v.number(), v.integer(), v.minValue(1)),
	chunkIndex: v.pipe(v.number(), v.integer(), v.minValue(0)),
	ciphertextBytes: v.pipe(v.number(), v.integer(), v.minValue(16)),
	sha256: Sha256HexSchema,
	uploadedChunks: v.pipe(v.number(), v.integer(), v.minValue(0))
});

export const CompleteTransferRequestSchema = v.strictObject({
	authHash: v.optional(Sha256HexSchema),
	encryptedManifest: v.pipe(Base64UrlSchema, v.minLength(22), v.maxLength(86_000)),
	manifestIv: v.pipe(
		Base64UrlSchema,
		v.length(16, 'manifestIv must be 12 bytes (16 base64url chars)')
	)
});

export const CompleteTransferResponseSchema = v.strictObject({
	completedAt: v.pipe(v.string(), v.minLength(1)),
	expiresAt: v.pipe(v.string(), v.minLength(1)),
	status: v.literal('ready'),
	transferId: TransferIdSchema
});

export const TransferStatusResponseSchema = v.strictObject({
	chunkCount: v.pipe(v.number(), v.integer(), v.minValue(1)),
	chunkSize: v.pipe(v.number(), v.integer(), v.minValue(1)),
	completedAt: v.nullable(v.pipe(v.string(), v.minLength(1))),
	downloadsUsed: v.pipe(v.number(), v.integer(), v.minValue(0)),
	expiresAt: v.pipe(v.string(), v.minLength(1)),
	maxDownloads: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
	status: TransferLifecycleStatusSchema,
	storageMode: StorageUploadModeSchema,
	totalCiphertextBytes: v.pipe(v.number(), v.integer(), v.minValue(16)),
	transferId: TransferIdSchema,
	uploadedChunkIndices: v.array(v.pipe(v.number(), v.integer(), v.minValue(0))),
	uploadedChunks: v.pipe(v.number(), v.integer(), v.minValue(0))
});

export const TransferMetaResponseSchema = v.strictObject({
	chunkCount: v.pipe(v.number(), v.integer(), v.minValue(1)),
	chunkSize: v.pipe(v.number(), v.integer(), v.minValue(1)),
	downloadsRemaining: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0))),
	downloadsUsed: v.pipe(v.number(), v.integer(), v.minValue(0)),
	encryptedManifest: Base64UrlSchema,
	expiresAt: v.pipe(v.string(), v.minLength(1)),
	manifestIv: Base64UrlSchema,
	maxDownloads: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
	requiresPassphrase: v.boolean(),
	storageMode: StorageUploadModeSchema,
	totalCiphertextBytes: v.pipe(v.number(), v.integer(), v.minValue(16)),
	transferId: TransferIdSchema
});

export const BurnTransferResponseSchema = v.strictObject({
	burnedAt: v.pipe(v.string(), v.minLength(1)),
	status: v.literal('burned'),
	transferId: TransferIdSchema
});

export const ClaimTransferResponseSchema = v.strictObject({
	downloadsRemaining: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0))),
	downloadsUsed: v.pipe(v.number(), v.integer(), v.minValue(1)),
	downloadUrls: v.nullable(v.array(PresignedChunkTargetSchema)),
	leaseExpiresAt: v.pipe(v.string(), v.minLength(1)),
	leaseToken: v.pipe(v.string(), v.minLength(16)),
	storageMode: StorageUploadModeSchema,
	transferId: TransferIdSchema
});

export const AckTransferResponseSchema = v.strictObject({
	ackedAt: v.pipe(v.string(), v.minLength(1)),
	burned: v.boolean(),
	transferId: TransferIdSchema
});

// Bidirectional compile-time parity assertions between Valibot schemas and protocol-v1.ts.
type AssertExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

const _checkErrorCode: AssertExact<v.InferOutput<typeof ApiErrorCodeSchema>, ApiErrorCode> = true;
const _checkError: AssertExact<v.InferOutput<typeof ApiErrorSchema>, ApiError> = true;
const _checkMode: AssertExact<v.InferOutput<typeof DeploymentModeSchema>, DeploymentMode> = true;
const _checkStorage: AssertExact<
	v.InferOutput<typeof StorageUploadModeSchema>,
	StorageUploadMode
> = true;
const _checkLifecycle: AssertExact<
	v.InferOutput<typeof TransferLifecycleStatusSchema>,
	TransferLifecycleStatus
> = true;
const _checkFeatures: AssertExact<v.InferOutput<typeof ApiFeaturesSchema>, ApiFeatures> = true;
const _checkTier: AssertExact<v.InferOutput<typeof TierLimitsSchema>, TierLimits> = true;
const _checkConfig: AssertExact<v.InferOutput<typeof ApiConfigSchema>, ApiConfig> = true;
const _checkPresigned: AssertExact<
	v.InferOutput<typeof PresignedChunkTargetSchema>,
	PresignedChunkTarget
> = true;
const _checkCreateReq: AssertExact<
	v.InferOutput<typeof CreateTransferRequestSchema>,
	CreateTransferRequest
> = true;
const _checkCreateRes: AssertExact<
	v.InferOutput<typeof CreateTransferResponseSchema>,
	CreateTransferResponse
> = true;
const _checkConfirmReq: AssertExact<
	v.InferOutput<typeof ConfirmChunkRequestSchema>,
	ConfirmChunkRequest
> = true;
const _checkChunkRes: AssertExact<
	v.InferOutput<typeof ChunkUploadResponseSchema>,
	ChunkUploadResponse
> = true;
const _checkCompleteReq: AssertExact<
	v.InferOutput<typeof CompleteTransferRequestSchema>,
	CompleteTransferRequest
> = true;
const _checkCompleteRes: AssertExact<
	v.InferOutput<typeof CompleteTransferResponseSchema>,
	CompleteTransferResponse
> = true;
const _checkStatusRes: AssertExact<
	v.InferOutput<typeof TransferStatusResponseSchema>,
	TransferStatusResponse
> = true;
const _checkMetaRes: AssertExact<
	v.InferOutput<typeof TransferMetaResponseSchema>,
	TransferMetaResponse
> = true;
const _checkBurnRes: AssertExact<
	v.InferOutput<typeof BurnTransferResponseSchema>,
	BurnTransferResponse
> = true;
const _checkClaimRes: AssertExact<
	v.InferOutput<typeof ClaimTransferResponseSchema>,
	ClaimTransferResponse
> = true;
const _checkAckRes: AssertExact<
	v.InferOutput<typeof AckTransferResponseSchema>,
	AckTransferResponse
> = true;

void [
	_checkErrorCode,
	_checkError,
	_checkMode,
	_checkStorage,
	_checkLifecycle,
	_checkFeatures,
	_checkTier,
	_checkConfig,
	_checkPresigned,
	_checkCreateReq,
	_checkCreateRes,
	_checkConfirmReq,
	_checkChunkRes,
	_checkCompleteReq,
	_checkCompleteRes,
	_checkStatusRes,
	_checkMetaRes,
	_checkBurnRes,
	_checkClaimRes,
	_checkAckRes
];
