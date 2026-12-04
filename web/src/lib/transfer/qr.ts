// Strictly on-device SVG QR code builder backed by pinned `uqr` (P3.2).
// Renders a single declarative SVG path with zero inline styles and zero `{@html}`.

import { encode } from 'uqr';

export interface QrSvgData {
	size: number;
	path: string;
}

/**
 * Encodes `content` into a deterministic QR matrix and builds a single compact
 * SVG path (`M x y h w v 1 h -w z` run-length merged per row) for crisp rendering.
 */
export function buildQrSvg(content: string): QrSvgData {
	const result = encode(content, { ecc: 'M', border: 2 });
	const parts: string[] = [];

	for (let y = 0; y < result.size; y += 1) {
		const row = result.data[y];
		if (!row) continue;
		let x = 0;
		while (x < result.size) {
			if (!row[x]) {
				x += 1;
				continue;
			}
			let run = 1;
			while (x + run < result.size && row[x + run]) {
				run += 1;
			}
			parts.push(`M${x} ${y}h${run}v1h-${run}z`);
			x += run;
		}
	}

	return {
		size: result.size,
		path: parts.join('')
	};
}
