/**
 * Valibot runtime schemas for HTTP Transfer Protocol v1, compile-time checked
 * against `src/lib/protocol-v1.ts` so wire types and validators never drift.
 */
import * as v from 'valibot';
import type {
	ApiConfig,
	ApiError,
	ApiErrorCode,
	ApiFeatures,
	DeploymentMode,
	StorageUploadMode,
	TierLimits
} from '../../protocol-v1.ts';

export const PROTOCOL_VERSION = 1 as const;

export const ApiErrorCodeSchema = v.picklist([
	'bad_request',
	'candidate_readonly',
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

// Bidirectional compile-time parity assertions between Valibot schemas and protocol-v1.ts.
type AssertExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

const _checkErrorCode: AssertExact<v.InferOutput<typeof ApiErrorCodeSchema>, ApiErrorCode> = true;
const _checkError: AssertExact<v.InferOutput<typeof ApiErrorSchema>, ApiError> = true;
const _checkMode: AssertExact<v.InferOutput<typeof DeploymentModeSchema>, DeploymentMode> = true;
const _checkStorage: AssertExact<
	v.InferOutput<typeof StorageUploadModeSchema>,
	StorageUploadMode
> = true;
const _checkFeatures: AssertExact<v.InferOutput<typeof ApiFeaturesSchema>, ApiFeatures> = true;
const _checkTier: AssertExact<v.InferOutput<typeof TierLimitsSchema>, TierLimits> = true;
const _checkConfig: AssertExact<v.InferOutput<typeof ApiConfigSchema>, ApiConfig> = true;

void [
	_checkErrorCode,
	_checkError,
	_checkMode,
	_checkStorage,
	_checkFeatures,
	_checkTier,
	_checkConfig
];
