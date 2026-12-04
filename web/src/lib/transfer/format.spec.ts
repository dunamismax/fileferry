import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeBase64Url } from '#lib/crypto/base64url.js';
import {
	evaluatePassphraseStrength,
	extractMasterSecret,
	formatBytes,
	formatCountdown,
	formatDuration,
	formatRetentionLabel,
	formatSpeed,
	glyphForFile
} from './format.ts';

describe('transfer format helpers', () => {
	it('formats byte sizes, transfer speeds, durations, and countdowns cleanly', () => {
		expect(formatBytes(0)).toBe('0 B');
		expect(formatBytes(512)).toBe('512 B');
		expect(formatBytes(1536)).toBe('1.50 KB');
		expect(formatBytes(5 * 1024 * 1024)).toBe('5.00 MB');
		expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');

		expect(formatSpeed(0)).toBe('—');
		expect(formatSpeed(15.5 * 1024 * 1024)).toBe('15.5 MB/s');
		expect(formatSpeed(512 * 1024)).toBe('512 KB/s');

		expect(formatDuration(42)).toBe('42s');
		expect(formatDuration(125)).toBe('2m 05s');
		expect(formatDuration(3660)).toBe('1h 01m');
		expect(formatDuration(90_000)).toBe('1d 1h');

		expect(formatRetentionLabel(3600)).toBe('1h');
		expect(formatRetentionLabel(86_400)).toBe('1d');
		expect(formatRetentionLabel(72 * 3600)).toBe('3d');

		const now = Date.UTC(2026, 11, 4, 12, 0, 0);
		expect(formatCountdown(new Date(now + 1800 * 1000).toISOString(), now)).toEqual({
			label: 'Expires in 30m',
			expired: false,
			urgent: true
		});
		expect(formatCountdown(new Date(now - 5000).toISOString(), now)).toEqual({
			label: 'Expired',
			expired: true,
			urgent: true
		});
	});

	it('evaluates passphrase strength and maps file extensions to glyphs', () => {
		expect(evaluatePassphraseStrength('').level).toBe('empty');
		expect(evaluatePassphraseStrength('abc').level).toBe('weak');
		expect(evaluatePassphraseStrength('harbor-2026').level).toBe('fair');
		expect(evaluatePassphraseStrength('correct horse battery staple!').level).toBe('strong');

		expect(glyphForFile('photo.webp', 'image/webp')).toBe('file-image');
		expect(glyphForFile('bundle.tar.gz', 'application/gzip')).toBe('file-archive');
		expect(glyphForFile('app.svelte', 'text/plain')).toBe('file-code');
		expect(glyphForFile('report.pdf', 'application/pdf')).toBe('file');
	});

	it('extracts strict 256-bit base64url master secrets from hashes, URLs, or bare keys', () => {
		const raw = new Uint8Array(randomBytes(32));
		const key = encodeBase64Url(raw);

		expect(extractMasterSecret(`#k=${key}`)).toMatchObject({ secret: key, invalid: false });
		expect(extractMasterSecret(`https://fileferry.app/d/abc123#k=${key}`)).toMatchObject({
			secret: key,
			invalid: false
		});
		expect(extractMasterSecret(key)).toMatchObject({ secret: key, invalid: false });
		expect(extractMasterSecret('')).toEqual({ secret: null, bytes: null, invalid: false });
		expect(extractMasterSecret('#k=too-short')).toEqual({
			secret: null,
			bytes: null,
			invalid: true
		});
		expect(extractMasterSecret('#other=123')).toEqual({
			secret: null,
			bytes: null,
			invalid: true
		});
	});
});
