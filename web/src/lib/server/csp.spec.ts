import { describe, expect, it } from 'vitest';
import { appendConnectSrc, directStorageConnectOrigin } from './csp.ts';

describe('dynamic CSP connect-src for direct S3 storage', () => {
	it('returns null unless STORAGE_BACKEND=s3 and STORAGE_DIRECT_UPLOAD=1', () => {
		expect(directStorageConnectOrigin({})).toBeNull();
		expect(
			directStorageConnectOrigin({
				STORAGE_BACKEND: 'local',
				STORAGE_DIRECT_UPLOAD: '1',
				STORAGE_PUBLIC_ORIGIN: 'https://blobs.fileferry.app'
			})
		).toBeNull();
		expect(
			directStorageConnectOrigin({
				STORAGE_BACKEND: 's3',
				STORAGE_DIRECT_UPLOAD: '0',
				STORAGE_PUBLIC_ORIGIN: 'https://blobs.fileferry.app'
			})
		).toBeNull();
		expect(
			directStorageConnectOrigin({
				STORAGE_BACKEND: 's3',
				STORAGE_DIRECT_UPLOAD: '1'
			})
		).toBeNull();
	});

	it('normalizes valid https and loopback http origins and rejects insecure remote http', () => {
		expect(
			directStorageConnectOrigin({
				STORAGE_BACKEND: 's3',
				STORAGE_DIRECT_UPLOAD: '1',
				STORAGE_PUBLIC_ORIGIN: 'https://blobs.fileferry.app/path/ignored'
			})
		).toBe('https://blobs.fileferry.app');

		expect(
			directStorageConnectOrigin({
				STORAGE_BACKEND: 's3',
				STORAGE_DIRECT_UPLOAD: '1',
				STORAGE_PUBLIC_ORIGIN: 'http://127.0.0.1:9000'
			})
		).toBe('http://127.0.0.1:9000');

		expect(() =>
			directStorageConnectOrigin({
				STORAGE_BACKEND: 's3',
				STORAGE_DIRECT_UPLOAD: '1',
				STORAGE_PUBLIC_ORIGIN: 'http://insecure.example.com'
			})
		).toThrow(RangeError);
	});

	it('appends origin to connect-src once without touching other directives', () => {
		const base =
			"default-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";
		const once = appendConnectSrc(base, 'https://blobs.fileferry.app');
		expect(once).toBe(
			"default-src 'self'; script-src 'self'; connect-src 'self' https://blobs.fileferry.app; frame-ancestors 'none'"
		);
		expect(appendConnectSrc(once, 'https://blobs.fileferry.app')).toBe(once);
	});
});
