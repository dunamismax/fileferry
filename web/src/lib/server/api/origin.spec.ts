import { describe, expect, it } from 'vitest';
import { originAllowed, parseAllowedOrigins } from './origin.ts';

describe('originAllowed', () => {
	const publicOrigin = new URL('https://fileferry.app');

	it('allows safe methods regardless of Origin', () => {
		expect(
			originAllowed({
				method: 'GET',
				originHeader: 'https://evil.example',
				hostHeader: 'fileferry.app',
				publicOrigin
			})
		).toBe(true);
	});

	it('allows same-origin and explicitly allowlisted origins on unsafe methods', () => {
		expect(
			originAllowed({
				method: 'POST',
				originHeader: 'https://fileferry.app',
				hostHeader: 'fileferry.app',
				publicOrigin
			})
		).toBe(true);

		expect(
			originAllowed({
				method: 'DELETE',
				originHeader: 'https://staging.fileferry.app',
				hostHeader: 'fileferry.app',
				publicOrigin,
				allowedOrigins: parseAllowedOrigins('https://staging.fileferry.app')
			})
		).toBe(true);
	});

	it('rejects cross-origin, null origin, cross-site fetch metadata, and cookied requests without Origin', () => {
		expect(
			originAllowed({
				method: 'POST',
				originHeader: 'https://evil.example',
				hostHeader: 'fileferry.app',
				publicOrigin
			})
		).toBe(false);

		expect(
			originAllowed({
				method: 'POST',
				originHeader: 'null',
				hostHeader: 'fileferry.app',
				publicOrigin
			})
		).toBe(false);

		expect(
			originAllowed({
				method: 'POST',
				originHeader: 'https://fileferry.app',
				hostHeader: 'fileferry.app',
				secFetchSite: 'cross-site',
				publicOrigin
			})
		).toBe(false);

		expect(
			originAllowed({
				method: 'POST',
				originHeader: undefined,
				hostHeader: 'fileferry.app',
				hasCookie: true,
				publicOrigin
			})
		).toBe(false);
	});

	it('allows non-cookie CLI requests without Origin header', () => {
		expect(
			originAllowed({
				method: 'POST',
				originHeader: undefined,
				hostHeader: 'fileferry.app',
				hasCookie: false,
				publicOrigin
			})
		).toBe(true);
	});
});
