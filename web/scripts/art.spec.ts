import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB = resolve(import.meta.dirname, '..');

// Load plain-JS art helpers via URL so svelte-check stays strictly typed.
const { buildArtFiles } = (await import(new URL('./art/run.js', import.meta.url).href)) as {
	buildArtFiles: () => Map<string, string | Uint8Array>;
};
const { decodePng } = (await import(new URL('./art/png.js', import.meta.url).href)) as {
	decodePng: (bytes: Uint8Array) => { width: number; height: number; data: Uint8Array };
};
const { hexToRgba, PALETTE } = (await import(
	new URL('./art/palette.js', import.meta.url).href
)) as {
	hexToRgba: (hex: string) => [number, number, number, number];
	PALETTE: { hullDark: string };
};

describe('pnpm art generated assets (P0.5)', () => {
	it('has zero drift across all generated SVG glyphs, manifest, and PNG icons', () => {
		const expected = buildArtFiles();
		expect(expected.size).toBeGreaterThanOrEqual(20);

		for (const [rel, content] of expected) {
			const abs = join(WEB, rel);
			if (typeof content === 'string') {
				expect(readFileSync(abs, 'utf8'), `${rel} drifted; run pnpm art`).toBe(content);
			} else {
				const actual = decodePng(new Uint8Array(readFileSync(abs)));
				const target = decodePng(content);
				expect(actual.width, `${rel} width`).toBe(target.width);
				expect(actual.height, `${rel} height`).toBe(target.height);
				expect(Buffer.from(actual.data).equals(Buffer.from(target.data)), `${rel} drifted`).toBe(
					true
				);
			}
		}
	});

	it('produces opaque raster icons at exact standard dimensions', () => {
		const expectedSizes: [string, number][] = [
			['static/icons/favicon-32.png', 32],
			['static/icons/apple-touch-icon.png', 180],
			['static/icons/icon-192.png', 192],
			['static/icons/icon-512.png', 512],
			['static/icons/icon-maskable-512.png', 512]
		];
		for (const [rel, size] of expectedSizes) {
			const img = decodePng(new Uint8Array(readFileSync(join(WEB, rel))));
			expect(img.width).toBe(size);
			expect(img.height).toBe(size);
			for (let i = 3; i < img.data.length; i += 4) {
				expect(img.data[i]).toBe(255);
			}
		}
	});

	it('keeps maskable PWA icon artwork strictly inside the 80% safe-zone circle', () => {
		const img = decodePng(
			new Uint8Array(readFileSync(join(WEB, 'static/icons/icon-maskable-512.png')))
		);
		const bg = hexToRgba(PALETTE.hullDark);
		const cx = img.width / 2;
		const cy = img.height / 2;
		const safeRadius = img.width * 0.4; // 80% diameter circle

		let outsideMismatches = 0;
		let insideArtworkPixels = 0;
		for (let y = 0; y < img.height; y++) {
			for (let x = 0; x < img.width; x++) {
				const idx = (y * img.width + x) * 4;
				const isBg =
					img.data[idx] === bg[0] && img.data[idx + 1] === bg[1] && img.data[idx + 2] === bg[2];
				const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
				if (dist > safeRadius && !isBg) {
					outsideMismatches += 1;
				} else if (dist <= safeRadius && !isBg) {
					insideArtworkPixels += 1;
				}
			}
		}
		expect(outsideMismatches).toBe(0);
		expect(insideArtworkPixels).toBeGreaterThan(5000);
	});
});
