import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BlobNotFoundError, BlobTooLargeError } from './blob-store.ts';
import {
	canonicalQueryString,
	canonicalUri,
	presignSigV4Url,
	S3BlobStore,
	signSigV4Request
} from './s3-sigv4.ts';

async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
	const parts: Buffer[] = [];
	for await (const chunk of stream) {
		parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	return Buffer.concat(parts);
}

describe('AWS SigV4 canonical test vectors', () => {
	const credentials = {
		accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
		secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
	};
	const fixedDate = new Date('2013-05-24T00:00:00.000Z');

	it('matches AWS S3 SigV4 GET Object Authorization header vector', () => {
		const signed = signSigV4Request({
			method: 'GET',
			url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
			headers: { Range: 'bytes=0-9' },
			payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
			region: 'us-east-1',
			service: 's3',
			credentials,
			date: fixedDate
		});
		expect(signed.signature).toBe(
			'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'
		);
		expect(signed.signedHeaders).toBe('host;range;x-amz-content-sha256;x-amz-date');
	});

	it('matches AWS S3 SigV4 PUT Object Authorization header vector', () => {
		const payloadHash = createHash('sha256').update('Welcome to Amazon S3.').digest('hex');
		const signed = signSigV4Request({
			method: 'PUT',
			url: new URL('https://examplebucket.s3.amazonaws.com/test$file.text'),
			headers: {
				Date: 'Fri, 24 May 2013 00:00:00 GMT',
				'x-amz-storage-class': 'REDUCED_REDUNDANCY'
			},
			payloadHash,
			region: 'us-east-1',
			service: 's3',
			credentials,
			date: fixedDate
		});
		expect(signed.signature).toBe(
			'98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd'
		);
	});

	it('matches AWS S3 SigV4 Presigned GET URL vector', () => {
		const presigned = presignSigV4Url({
			method: 'GET',
			url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
			region: 'us-east-1',
			service: 's3',
			credentials,
			expiresInSeconds: 86_400,
			date: fixedDate
		});
		expect(presigned.signature).toBe(
			'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404'
		);
		expect(presigned.url).toContain(
			'X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404'
		);
	});

	it('encodes RFC 3986 special characters in URI and query parameters', () => {
		expect(canonicalUri("/bucket/a b/c!d'e(f)*g.bin")).toBe(
			'/bucket/a%20b/c%21d%27e%28f%29%2Ag.bin'
		);
		expect(
			canonicalQueryString([
				['z', '1'],
				['a', 'two'],
				['a', 'one']
			])
		).toBe('a=one&a=two&z=1');
	});
});

describe('S3BlobStore mock S3 round-trip', () => {
	const credentials = {
		accessKeyId: 'FFTESTKEY123456',
		secretAccessKey: 'ff-test-secret-access-key-0123456789'
	};
	const region = 'auto';
	const bucket = 'fileferry-blobs';
	const objects = new Map<string, Buffer>();
	let server: Server;
	let endpoint: string;
	let lastAuthHeader = '';
	let lastContentMd5 = '';

	function verifyRequestAuth(req: IncomingMessage, url: URL, body: Buffer): boolean {
		const auth = req.headers.authorization;
		if (auth) {
			lastAuthHeader = auth;
			const dateStr = String(req.headers['x-amz-date'] ?? '');
			const parsedDate = new Date(
				`${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}T` +
					`${dateStr.slice(9, 11)}:${dateStr.slice(11, 13)}:${dateStr.slice(13, 15)}.000Z`
			);
			const signedHeadersMatch = /SignedHeaders=([^,]+)/.exec(auth);
			const sigMatch = /Signature=([0-9a-f]{64})/.exec(auth);
			if (!signedHeadersMatch || !sigMatch) return false;
			const headerNames = signedHeadersMatch[1]!.split(';');
			const headersToSign: Record<string, string> = {};
			for (const name of headerNames) {
				if (name === 'host' || name === 'x-amz-date' || name === 'x-amz-content-sha256') continue;
				const val = req.headers[name];
				headersToSign[name] = Array.isArray(val) ? val[0]! : String(val ?? '');
			}
			const payloadHash = createHash('sha256').update(body).digest('hex');
			const expected = signSigV4Request({
				method: req.method ?? 'GET',
				url,
				headers: headersToSign,
				payloadHash,
				region,
				service: 's3',
				credentials,
				date: parsedDate
			});
			return expected.signature === sigMatch[1];
		}

		// Presigned query-string auth
		const sig = url.searchParams.get('X-Amz-Signature');
		const dateStr = url.searchParams.get('X-Amz-Date') ?? '';
		const expires = Number(url.searchParams.get('X-Amz-Expires') ?? 0);
		const signedHeaders = (url.searchParams.get('X-Amz-SignedHeaders') ?? '').split(';');
		if (!sig || !dateStr || !expires) return false;
		const parsedDate = new Date(
			`${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}T` +
				`${dateStr.slice(9, 11)}:${dateStr.slice(11, 13)}:${dateStr.slice(13, 15)}.000Z`
		);
		const cleanUrl = new URL(url.toString());
		for (const key of [
			'X-Amz-Algorithm',
			'X-Amz-Credential',
			'X-Amz-Date',
			'X-Amz-Expires',
			'X-Amz-SignedHeaders',
			'X-Amz-Signature'
		]) {
			cleanUrl.searchParams.delete(key);
		}
		const headersToSign: Record<string, string> = {};
		for (const name of signedHeaders) {
			if (!name || name === 'host') continue;
			const val = req.headers[name];
			headersToSign[name] = Array.isArray(val) ? val[0]! : String(val ?? '');
		}
		const expected = presignSigV4Url({
			method: (req.method ?? 'GET') as 'GET' | 'PUT',
			url: cleanUrl,
			headers: headersToSign,
			region,
			service: 's3',
			credentials,
			expiresInSeconds: expires,
			date: parsedDate
		});
		return expected.signature === sig;
	}

	beforeAll(async () => {
		server = createServer((req: IncomingMessage, res: ServerResponse) => {
			void (async () => {
				const body = await readStream(req);
				const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
				if (!verifyRequestAuth(req, url, body)) {
					res.writeHead(403, { 'content-type': 'application/xml' });
					res.end('<Error><Code>SignatureDoesNotMatch</Code></Error>');
					return;
				}

				const parts = url.pathname.replace(/^\/+/, '').split('/');
				const reqBucket = parts[0];
				const key = parts.slice(1).join('/');
				if (reqBucket !== bucket) {
					res.writeHead(404);
					res.end();
					return;
				}

				// Bucket HEAD (healthCheck)
				if (req.method === 'HEAD' && !key) {
					res.writeHead(200);
					res.end();
					return;
				}

				// ListObjectsV2 (page size 2 to verify pagination!)
				if (req.method === 'GET' && !key && url.searchParams.get('list-type') === '2') {
					const prefix = url.searchParams.get('prefix') ?? '';
					const cursor = Number(url.searchParams.get('continuation-token') ?? '0');
					const matching = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
					const page = matching.slice(cursor, cursor + 2);
					const truncated = cursor + 2 < matching.length;
					const xml =
						'<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>' +
						`<IsTruncated>${truncated}</IsTruncated>` +
						(truncated ? `<NextContinuationToken>${cursor + 2}</NextContinuationToken>` : '') +
						page.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('') +
						'</ListBucketResult>';
					res.writeHead(200, { 'content-type': 'application/xml' });
					res.end(xml);
					return;
				}

				// DeleteObjects
				if (req.method === 'POST' && !key && url.searchParams.has('delete')) {
					const md5 = createHash('md5').update(body).digest('base64');
					lastContentMd5 = String(req.headers['content-md5'] ?? '');
					if (lastContentMd5 !== md5) {
						res.writeHead(400);
						res.end('<Error><Code>InvalidDigest</Code></Error>');
						return;
					}
					const text = body.toString('utf8');
					for (const match of text.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
						if (match[1]) objects.delete(match[1]);
					}
					res.writeHead(200, { 'content-type': 'application/xml' });
					res.end('<DeleteResult/>');
					return;
				}

				if (req.method === 'PUT' && key) {
					objects.set(key, body);
					res.writeHead(200);
					res.end();
					return;
				}

				if (req.method === 'HEAD' && key) {
					const found = objects.get(key);
					if (!found) {
						res.writeHead(404);
						res.end();
						return;
					}
					res.writeHead(200, { 'content-length': String(found.byteLength) });
					res.end();
					return;
				}

				if (req.method === 'GET' && key) {
					const found = objects.get(key);
					if (!found) {
						res.writeHead(404);
						res.end();
						return;
					}
					res.writeHead(200, {
						'content-type': 'application/octet-stream',
						'content-length': String(found.byteLength)
					});
					res.end(found);
					return;
				}

				res.writeHead(405);
				res.end();
			})();
		});

		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const addr = server.address();
		if (!addr || typeof addr === 'string') throw new Error('expected TCP address');
		endpoint = `http://127.0.0.1:${addr.port}`;
	});

	afterAll(async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	it('performs signed putChunk, statChunk, getChunkStream, presigned PUT/GET, paginated DeleteObjects, and healthCheck', async () => {
		const store = new S3BlobStore({
			endpoint,
			region,
			bucket,
			accessKeyId: credentials.accessKeyId,
			secretAccessKey: credentials.secretAccessKey,
			directUpload: true
		});
		expect(store.backend).toBe('s3');
		expect(store.mode).toBe('direct');
		expect(await store.healthCheck()).toBe(true);
		expect(lastAuthHeader).toContain('AWS4-HMAC-SHA256');

		// Proxy putChunk + statChunk + getChunkStream
		const payload0 = Buffer.from('chunk-zero-ciphertext');
		const putInfo = await store.putChunk(
			{ prefix: 'v1', transferId: 'tr_s3', chunkIndex: 0 },
			payload0
		);
		expect(putInfo.bytes).toBe(payload0.byteLength);
		expect(await store.statChunk({ prefix: 'v1', transferId: 'tr_s3', chunkIndex: 0 })).toEqual({
			bytes: payload0.byteLength
		});
		const stream0 = await store.getChunkStream({
			prefix: 'v1',
			transferId: 'tr_s3',
			chunkIndex: 0
		});
		expect(await readStream(stream0.stream)).toEqual(payload0);

		// Presigned direct PUT for chunks 1 and 2 (3 chunks total exercises paginated ListObjectsV2 page size 2!)
		for (const idx of [1, 2]) {
			const data = Buffer.from(`direct-chunk-${idx}-ciphertext`);
			const presignedPut = await store.presignUploadChunk(
				{ prefix: 'v1', transferId: 'tr_s3', chunkIndex: idx },
				{ contentLength: data.byteLength, expiresInSeconds: 300 }
			);
			const putRes = await fetch(presignedPut.url, {
				method: presignedPut.method,
				headers: presignedPut.headers,
				body: data
			});
			expect(putRes.status).toBe(200);

			const presignedGet = await store.presignDownloadChunk(
				{ prefix: 'v1', transferId: 'tr_s3', chunkIndex: idx },
				{ expiresInSeconds: 300 }
			);
			const getRes = await fetch(presignedGet.url, { method: presignedGet.method });
			expect(getRes.status).toBe(200);
			expect(Buffer.from(await getRes.arrayBuffer())).toEqual(data);
		}

		// Add unrelated transfer to verify prefix scoping on deleteTransfer
		await store.putChunk(
			{ prefix: 'v1', transferId: 'tr_other', chunkIndex: 0 },
			Buffer.from('keep')
		);

		// Batch delete all 3 chunks of tr_s3 across 2 ListObjectsV2 pages
		await store.deleteTransfer({ prefix: 'v1', transferId: 'tr_s3' });
		expect(lastContentMd5.length).toBeGreaterThan(10);
		await expect(
			store.getChunkStream({ prefix: 'v1', transferId: 'tr_s3', chunkIndex: 0 })
		).rejects.toBeInstanceOf(BlobNotFoundError);
		expect(await store.statChunk({ prefix: 'v1', transferId: 'tr_s3', chunkIndex: 2 })).toBeNull();
		expect(await store.statChunk({ prefix: 'v1', transferId: 'tr_other', chunkIndex: 0 })).toEqual({
			bytes: 4
		});

		// Rejects oversized chunks
		const capped = new S3BlobStore({
			endpoint,
			region,
			bucket,
			accessKeyId: credentials.accessKeyId,
			secretAccessKey: credentials.secretAccessKey,
			maxChunkBytes: 16
		});
		await expect(
			capped.presignUploadChunk(
				{ prefix: 'v1', transferId: 'tr_s3', chunkIndex: 0 },
				{ contentLength: 17 }
			)
		).rejects.toBeInstanceOf(BlobTooLargeError);
	});
});
