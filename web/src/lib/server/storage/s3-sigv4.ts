/**
 * Pure-Node AWS Signature Version 4 (SigV4) `S3BlobStore` compatible with
 * Cloudflare R2, AWS S3, Backblaze B2, and MinIO — zero AWS SDK dependencies.
 *
 * Supports both proxy mode (`putChunk`/`getChunkStream`) and direct-to-bucket
 * presigned URLs (`presignUploadChunk`/`presignDownloadChunk`), plus paginated
 * `ListObjectsV2` + `DeleteObjects` batch wipe on transfer burn/expiry.
 */
import { createHash, createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { MAX_CHUNK_CIPHERTEXT_BYTES, toBufferSource } from '../../crypto/constants.ts';
import type { StorageUploadMode } from '../../protocol-v1.ts';
import type { StorageBackend } from '../db/schema.ts';
import {
	assertChunkByteLength,
	assertChunkRef,
	assertTransferBlobRef,
	BlobNotFoundError,
	BlobValidationError,
	type BlobStore,
	type ChunkRef,
	type ChunkStreamResult,
	type PresignDownloadOptions,
	type PresignedUrl,
	type PresignUploadOptions,
	type StoredChunkInfo,
	type TransferBlobRef
} from './blob-store.ts';

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';
const MAX_PRESIGN_SECONDS = 7 * 24 * 60 * 60;
const DELETE_BATCH_LIMIT = 1000;

export interface SigV4Credentials {
	accessKeyId: string;
	secretAccessKey: string;
	sessionToken?: string;
}

export interface SigV4SignInput {
	method: string;
	url: URL;
	headers?: Record<string, string>;
	payloadHash: string;
	region: string;
	service?: string;
	credentials: SigV4Credentials;
	date?: Date;
}

export interface SigV4SignedResult {
	authorization: string;
	canonicalRequest: string;
	stringToSign: string;
	signature: string;
	signedHeaders: string;
	headers: Record<string, string>;
}

export interface SigV4PresignInput {
	method: 'GET' | 'PUT';
	url: URL;
	headers?: Record<string, string>;
	region: string;
	service?: string;
	credentials: SigV4Credentials;
	expiresInSeconds: number;
	date?: Date;
	payloadHash?: string;
}

export function encodeRfc3986(value: string): string {
	return encodeURIComponent(value).replace(
		/[!'()*]/g,
		(ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
	);
}

export function canonicalUri(pathname: string): string {
	if (!pathname || pathname === '/') return '/';
	// Decode existing percent-encoding where valid, then re-encode per RFC 3986 segment by segment.
	return pathname
		.split('/')
		.map((segment) => {
			let decoded: string;
			try {
				decoded = decodeURIComponent(segment);
			} catch {
				decoded = segment;
			}
			return encodeRfc3986(decoded);
		})
		.join('/');
}

export function canonicalQueryString(params: Iterable<[string, string]>): string {
	const pairs: [string, string][] = [];
	for (const [k, v] of params) {
		pairs.push([encodeRfc3986(k), encodeRfc3986(v)]);
	}
	pairs.sort((a, b) =>
		a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1
	);
	return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

export function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
	const iso = date.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
	const dateStamp = iso.slice(0, 10).replace(/-/g, '');
	const timeStamp = iso.slice(11, 19).replace(/:/g, '');
	return { amzDate: `${dateStamp}T${timeStamp}Z`, dateStamp };
}

function sha256Hex(data: string | Uint8Array): string {
	return createHash('sha256').update(data).digest('hex');
}

function hmac(key: string | Buffer, data: string): Buffer {
	return createHmac('sha256', key).update(data, 'utf8').digest();
}

export function deriveSigningKey(
	secretAccessKey: string,
	dateStamp: string,
	region: string,
	service = 's3'
): Buffer {
	const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
	const kRegion = hmac(kDate, region);
	const kService = hmac(kRegion, service);
	return hmac(kService, 'aws4_request');
}

function normalizeHeaderValue(value: string): string {
	return value.trim().replace(/\s+/g, ' ');
}

function buildCanonicalHeaders(headers: Record<string, string>): {
	canonical: string;
	signedHeaders: string;
	normalized: Record<string, string>;
} {
	const entries: [string, string][] = [];
	const normalized: Record<string, string> = {};
	for (const [rawKey, rawVal] of Object.entries(headers)) {
		const key = rawKey.toLowerCase();
		const val = normalizeHeaderValue(rawVal);
		normalized[key] = val;
		entries.push([key, val]);
	}
	entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
	const canonical = entries.map(([k, v]) => `${k}:${v}\n`).join('');
	const signedHeaders = entries.map(([k]) => k).join(';');
	return { canonical, signedHeaders, normalized };
}

export function signSigV4Request(input: SigV4SignInput): SigV4SignedResult {
	const service = input.service ?? 's3';
	const date = input.date ?? new Date();
	const { amzDate, dateStamp } = formatAmzDate(date);
	const method = input.method.toUpperCase();

	const headersToSign: Record<string, string> = {};
	for (const [k, v] of Object.entries(input.headers ?? {})) {
		headersToSign[k.toLowerCase()] = v;
	}
	headersToSign.host = input.url.host;
	headersToSign['x-amz-date'] = amzDate;
	if (service === 's3' || 'x-amz-content-sha256' in headersToSign) {
		headersToSign['x-amz-content-sha256'] = input.payloadHash;
	}
	if (input.credentials.sessionToken) {
		headersToSign['x-amz-security-token'] = input.credentials.sessionToken;
	}

	const { canonical, signedHeaders, normalized } = buildCanonicalHeaders(headersToSign);
	const canonicalRequest = [
		method,
		canonicalUri(input.url.pathname),
		canonicalQueryString(input.url.searchParams.entries()),
		canonical,
		signedHeaders,
		input.payloadHash
	].join('\n');

	const scope = `${dateStamp}/${input.region}/${service}/aws4_request`;
	const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

	const signingKey = deriveSigningKey(
		input.credentials.secretAccessKey,
		dateStamp,
		input.region,
		service
	);
	const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

	const authorization =
		`AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, ` +
		`SignedHeaders=${signedHeaders}, Signature=${signature}`;

	return {
		authorization,
		canonicalRequest,
		stringToSign,
		signature,
		signedHeaders,
		headers: {
			...normalized,
			authorization
		}
	};
}

export function presignSigV4Url(input: SigV4PresignInput): {
	url: string;
	headers: Record<string, string>;
	canonicalRequest: string;
	stringToSign: string;
	signature: string;
} {
	const service = input.service ?? 's3';
	const date = input.date ?? new Date();
	const expires = Math.floor(input.expiresInSeconds);
	if (!Number.isSafeInteger(expires) || expires < 1 || expires > MAX_PRESIGN_SECONDS) {
		throw new BlobValidationError(`Presign expiry must be 1..${MAX_PRESIGN_SECONDS} seconds.`);
	}

	const { amzDate, dateStamp } = formatAmzDate(date);
	const method = input.method.toUpperCase();
	const scope = `${dateStamp}/${input.region}/${service}/aws4_request`;
	const payloadHash = input.payloadHash ?? UNSIGNED_PAYLOAD;

	const headersToSign: Record<string, string> = {};
	const extraHeaders: Record<string, string> = {};
	for (const [k, v] of Object.entries(input.headers ?? {})) {
		const lower = k.toLowerCase();
		headersToSign[lower] = v;
		if (lower !== 'host') {
			extraHeaders[lower] = normalizeHeaderValue(v);
		}
	}
	headersToSign.host = input.url.host;

	const { canonical, signedHeaders } = buildCanonicalHeaders(headersToSign);

	const queryPairs: [string, string][] = [];
	for (const [k, v] of input.url.searchParams.entries()) {
		queryPairs.push([k, v]);
	}
	queryPairs.push(['X-Amz-Algorithm', 'AWS4-HMAC-SHA256']);
	queryPairs.push(['X-Amz-Credential', `${input.credentials.accessKeyId}/${scope}`]);
	queryPairs.push(['X-Amz-Date', amzDate]);
	queryPairs.push(['X-Amz-Expires', String(expires)]);
	queryPairs.push(['X-Amz-SignedHeaders', signedHeaders]);
	if (input.credentials.sessionToken) {
		queryPairs.push(['X-Amz-Security-Token', input.credentials.sessionToken]);
	}

	const canonicalQuery = canonicalQueryString(queryPairs);
	const canonicalRequest = [
		method,
		canonicalUri(input.url.pathname),
		canonicalQuery,
		canonical,
		signedHeaders,
		payloadHash
	].join('\n');

	const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
	const signingKey = deriveSigningKey(
		input.credentials.secretAccessKey,
		dateStamp,
		input.region,
		service
	);
	const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

	const finalUrl = `${input.url.origin}${canonicalUri(input.url.pathname)}?${canonicalQuery}&X-Amz-Signature=${signature}`;
	return {
		url: finalUrl,
		headers: extraHeaders,
		canonicalRequest,
		stringToSign,
		signature
	};
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
	return value
		.replace(/&apos;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&gt;/g, '>')
		.replace(/&lt;/g, '<')
		.replace(/&amp;/g, '&');
}

export function parseListObjectsV2Xml(xml: string): {
	keys: string[];
	isTruncated: boolean;
	nextContinuationToken: string | null;
} {
	const keys: string[] = [];
	for (const match of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
		if (match[1] !== undefined) keys.push(unescapeXml(match[1]));
	}
	const truncatedMatch = /<IsTruncated>\s*(true|false)\s*<\/IsTruncated>/i.exec(xml);
	const isTruncated = truncatedMatch?.[1]?.toLowerCase() === 'true';
	const tokenMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml);
	const nextContinuationToken = tokenMatch?.[1] ? unescapeXml(tokenMatch[1]) : null;
	return { keys, isTruncated, nextContinuationToken };
}

export interface S3BlobStoreOptions {
	endpoint: string;
	publicEndpoint?: string;
	region: string;
	bucket: string;
	accessKeyId: string;
	secretAccessKey: string;
	sessionToken?: string;
	forcePathStyle?: boolean;
	directUpload?: boolean;
	maxChunkBytes?: number;
	fetchImpl?: typeof fetch;
	now?: () => Date;
}

export class S3BlobStore implements BlobStore {
	readonly backend: StorageBackend = 's3';
	readonly mode: StorageUploadMode;
	readonly #endpoint: URL;
	readonly #publicEndpoint: URL;
	readonly #region: string;
	readonly #bucket: string;
	readonly #credentials: SigV4Credentials;
	readonly #forcePathStyle: boolean;
	readonly #maxChunkBytes: number;
	readonly #fetch: typeof fetch;
	readonly #now: () => Date;

	constructor(options: S3BlobStoreOptions) {
		if (!options.endpoint || !options.bucket || !options.accessKeyId || !options.secretAccessKey) {
			throw new BlobValidationError(
				'S3BlobStore requires endpoint, bucket, accessKeyId, and secretAccessKey.'
			);
		}
		this.#endpoint = new URL(options.endpoint);
		this.#publicEndpoint = options.publicEndpoint
			? new URL(options.publicEndpoint)
			: this.#endpoint;
		this.#region = options.region || 'auto';
		this.#bucket = options.bucket.trim();
		if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(this.#bucket)) {
			throw new BlobValidationError(`Invalid S3 bucket name: ${this.#bucket}`);
		}
		this.#credentials = {
			accessKeyId: options.accessKeyId,
			secretAccessKey: options.secretAccessKey,
			sessionToken: options.sessionToken
		};
		this.#forcePathStyle = options.forcePathStyle ?? true;
		this.mode = options.directUpload ? 'direct' : 'proxy';
		this.#maxChunkBytes = options.maxChunkBytes ?? MAX_CHUNK_CIPHERTEXT_BYTES;
		this.#fetch = options.fetchImpl ?? globalThis.fetch;
		this.#now = options.now ?? (() => new Date());
	}

	#chunkKey(ref: ChunkRef): string {
		assertChunkRef(ref);
		return `${ref.prefix}/${ref.transferId}/${ref.chunkIndex}.bin`;
	}

	#transferPrefixKey(ref: TransferBlobRef): string {
		assertTransferBlobRef(ref);
		return `${ref.prefix}/${ref.transferId}/`;
	}

	#objectUrl(key: string, usePublic = false): URL {
		const base = usePublic ? this.#publicEndpoint : this.#endpoint;
		const url = new URL(base.toString());
		const cleanBasePath = url.pathname.replace(/\/+$/, '');
		if (this.#forcePathStyle) {
			url.pathname = key
				? `${cleanBasePath}/${this.#bucket}/${key}`
				: `${cleanBasePath}/${this.#bucket}`;
		} else {
			url.hostname = `${this.#bucket}.${url.hostname}`;
			url.pathname = key ? `${cleanBasePath}/${key}` : `${cleanBasePath}/`;
		}
		url.search = '';
		return url;
	}

	async #signedFetch(
		method: string,
		url: URL,
		body?: Uint8Array,
		extraHeaders: Record<string, string> = {}
	): Promise<Response> {
		const payloadHash = body && body.byteLength > 0 ? sha256Hex(body) : EMPTY_SHA256;
		const signed = signSigV4Request({
			method,
			url,
			headers: extraHeaders,
			payloadHash,
			region: this.#region,
			service: 's3',
			credentials: this.#credentials,
			date: this.#now()
		});
		const requestHeaders: Record<string, string> = {};
		for (const [k, v] of Object.entries(signed.headers)) {
			if (k === 'host') continue;
			requestHeaders[k] = v;
		}
		const requestBody = body ? toBufferSource(body) : undefined;
		return this.#fetch(url.toString(), {
			method,
			headers: requestHeaders,
			body: requestBody
		});
	}

	async putChunk(ref: ChunkRef, data: Uint8Array): Promise<StoredChunkInfo> {
		const key = this.#chunkKey(ref);
		assertChunkByteLength(data.byteLength, this.#maxChunkBytes);
		const sha256 = sha256Hex(data);
		const url = this.#objectUrl(key);
		const res = await this.#signedFetch('PUT', url, data, {
			'content-type': 'application/octet-stream',
			'content-length': String(data.byteLength)
		});
		if (!res.ok) {
			await res.body?.cancel().catch(() => {});
			throw new Error(`S3 PUT chunk failed with status ${res.status}`);
		}
		await res.body?.cancel().catch(() => {});
		return { bytes: data.byteLength, sha256 };
	}

	async getChunkStream(ref: ChunkRef): Promise<ChunkStreamResult> {
		const key = this.#chunkKey(ref);
		const url = this.#objectUrl(key);
		const res = await this.#signedFetch('GET', url);
		if (res.status === 404) {
			await res.body?.cancel().catch(() => {});
			throw new BlobNotFoundError();
		}
		if (!res.ok || !res.body) {
			await res.body?.cancel().catch(() => {});
			throw new Error(`S3 GET chunk failed with status ${res.status}`);
		}
		const contentLength = Number(res.headers.get('content-length') ?? 0);
		const bytes = Number.isSafeInteger(contentLength) && contentLength >= 0 ? contentLength : 0;
		const stream = Readable.fromWeb(res.body as unknown as NodeReadableStream<Uint8Array>);
		return { stream, bytes };
	}

	async statChunk(ref: ChunkRef): Promise<{ bytes: number } | null> {
		const key = this.#chunkKey(ref);
		const url = this.#objectUrl(key);
		const res = await this.#signedFetch('HEAD', url);
		await res.body?.cancel().catch(() => {});
		if (res.status === 404) {
			return null;
		}
		if (!res.ok) {
			throw new Error(`S3 HEAD chunk failed with status ${res.status}`);
		}
		const contentLength = Number(res.headers.get('content-length') ?? 0);
		if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
			throw new Error('S3 HEAD response missing valid content-length');
		}
		return { bytes: contentLength };
	}

	async deleteTransfer(ref: TransferBlobRef): Promise<void> {
		const prefix = this.#transferPrefixKey(ref);
		let continuationToken: string | null = null;
		const allKeys: string[] = [];

		do {
			const listUrl = this.#objectUrl('');
			listUrl.searchParams.set('list-type', '2');
			listUrl.searchParams.set('prefix', prefix);
			if (continuationToken) {
				listUrl.searchParams.set('continuation-token', continuationToken);
			}
			const res = await this.#signedFetch('GET', listUrl);
			if (res.status === 404) {
				await res.body?.cancel().catch(() => {});
				return;
			}
			if (!res.ok) {
				await res.body?.cancel().catch(() => {});
				throw new Error(`S3 ListObjectsV2 failed with status ${res.status}`);
			}
			const xml = await res.text();
			const parsed = parseListObjectsV2Xml(xml);
			allKeys.push(...parsed.keys);
			continuationToken = parsed.isTruncated ? parsed.nextContinuationToken : null;
		} while (continuationToken);

		for (let i = 0; i < allKeys.length; i += DELETE_BATCH_LIMIT) {
			const batch = allKeys.slice(i, i + DELETE_BATCH_LIMIT);
			const xmlBody =
				'<?xml version="1.0" encoding="UTF-8"?>' +
				'<Delete xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Quiet>true</Quiet>' +
				batch.map((key) => `<Object><Key>${escapeXml(key)}</Key></Object>`).join('') +
				'</Delete>';
			const payload = Buffer.from(xmlBody, 'utf8');
			const contentMd5 = createHash('md5').update(payload).digest('base64');
			const delUrl = this.#objectUrl('');
			delUrl.searchParams.set('delete', '');
			const res = await this.#signedFetch('POST', delUrl, payload, {
				'content-type': 'application/xml',
				'content-md5': contentMd5,
				'content-length': String(payload.byteLength)
			});
			await res.body?.cancel().catch(() => {});
			if (!res.ok) {
				throw new Error(`S3 DeleteObjects failed with status ${res.status}`);
			}
		}
	}

	async presignUploadChunk(ref: ChunkRef, options: PresignUploadOptions): Promise<PresignedUrl> {
		const key = this.#chunkKey(ref);
		assertChunkByteLength(options.contentLength, this.#maxChunkBytes);
		const expiresInSeconds = options.expiresInSeconds ?? 900;
		const now = this.#now();
		const url = this.#objectUrl(key, true);
		const signed = presignSigV4Url({
			method: 'PUT',
			url,
			headers: {
				'content-length': String(options.contentLength),
				'content-type': 'application/octet-stream'
			},
			region: this.#region,
			service: 's3',
			credentials: this.#credentials,
			expiresInSeconds,
			date: now
		});
		return {
			url: signed.url,
			method: 'PUT',
			headers: signed.headers,
			expiresAt: new Date(now.getTime() + expiresInSeconds * 1000).toISOString()
		};
	}

	async presignDownloadChunk(
		ref: ChunkRef,
		options: PresignDownloadOptions = {}
	): Promise<PresignedUrl> {
		const key = this.#chunkKey(ref);
		const expiresInSeconds = options.expiresInSeconds ?? 900;
		const now = this.#now();
		const url = this.#objectUrl(key, true);
		const signed = presignSigV4Url({
			method: 'GET',
			url,
			region: this.#region,
			service: 's3',
			credentials: this.#credentials,
			expiresInSeconds,
			date: now
		});
		return {
			url: signed.url,
			method: 'GET',
			headers: signed.headers,
			expiresAt: new Date(now.getTime() + expiresInSeconds * 1000).toISOString()
		};
	}

	async healthCheck(): Promise<boolean> {
		try {
			const url = this.#objectUrl('');
			const res = await this.#signedFetch('HEAD', url);
			await res.body?.cancel().catch(() => {});
			return res.ok;
		} catch {
			return false;
		}
	}
}
