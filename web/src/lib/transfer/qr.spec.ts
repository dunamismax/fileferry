import { describe, expect, it } from 'vitest';
import { buildQrSvg } from './qr.ts';

describe('on-device QR SVG builder (uqr)', () => {
	it('generates a deterministic SVG path and changes matrix when toggling #k= secret', () => {
		const baseUrl = 'https://fileferry.app/d/abc123def456';
		const fullUrl = `${baseUrl}#k=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;

		const qrWithoutKey = buildQrSvg(baseUrl);
		const qrWithKey = buildQrSvg(fullUrl);

		expect(qrWithoutKey.size).toBeGreaterThanOrEqual(21);
		expect(qrWithoutKey.path).toMatch(/^M\d+ \d+h\d+v1h-\d+z/);
		expect(qrWithKey.size).toBeGreaterThanOrEqual(qrWithoutKey.size);
		expect(qrWithKey.path).not.toBe(qrWithoutKey.path);
	});
});
