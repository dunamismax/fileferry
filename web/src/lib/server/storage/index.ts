/**
 * BlobStore factory and exports.
 *
 * Defaults to `LocalDiskBlobStore` so self-hosting works with zero external services.
 * Switches to `S3BlobStore` when `STORAGE_BACKEND=s3`, failing fast if required S3
 * configuration variables are missing.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobValidationError, type BlobStore } from './blob-store.ts';
import { LocalDiskBlobStore } from './local-disk.ts';
import { S3BlobStore } from './s3-sigv4.ts';

export * from './blob-store.ts';
export * from './local-disk.ts';
export * from './s3-sigv4.ts';

export function createBlobStore(env: Record<string, string | undefined> = process.env): BlobStore {
	const backend = (env.STORAGE_BACKEND ?? 'local').trim().toLowerCase();
	if (backend === 'local') {
		const explicitDir = env.FILEFERRY_BLOB_DIR?.trim();
		const rootDir = explicitDir || join(tmpdir(), 'fileferry-blobs');
		return new LocalDiskBlobStore({ rootDir, allowMissingOnReadonly: !explicitDir });
	}
	if (backend === 's3') {
		const endpoint = env.S3_ENDPOINT?.trim();
		const bucket = env.S3_BUCKET?.trim();
		const accessKeyId = env.S3_ACCESS_KEY_ID?.trim();
		const secretAccessKey = env.S3_SECRET_ACCESS_KEY?.trim();
		const missing: string[] = [];
		if (!endpoint) missing.push('S3_ENDPOINT');
		if (!bucket) missing.push('S3_BUCKET');
		if (!accessKeyId) missing.push('S3_ACCESS_KEY_ID');
		if (!secretAccessKey) missing.push('S3_SECRET_ACCESS_KEY');
		if (missing.length > 0) {
			throw new BlobValidationError(
				`STORAGE_BACKEND=s3 requires missing environment variable(s): ${missing.join(', ')}`
			);
		}
		const directUpload = env.STORAGE_DIRECT_UPLOAD === '1';
		const publicEndpoint = env.STORAGE_PUBLIC_ORIGIN?.trim() || undefined;
		const forcePathStyle = env.S3_FORCE_PATH_STYLE !== '0';
		return new S3BlobStore({
			endpoint: endpoint!,
			publicEndpoint,
			region: env.S3_REGION?.trim() || 'auto',
			bucket: bucket!,
			accessKeyId: accessKeyId!,
			secretAccessKey: secretAccessKey!,
			sessionToken: env.S3_SESSION_TOKEN?.trim() || undefined,
			forcePathStyle,
			directUpload
		});
	}
	throw new BlobValidationError(`Unsupported STORAGE_BACKEND: ${backend}`);
}
