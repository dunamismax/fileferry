// Deterministic brand icon generator (favicon SVG + raster PNGs: 32px favicon,
// 180px Apple touch icon, 192px/512px PWA icons, 512px maskable icon with strict
// 80% safe-zone compliance). Zero external dependencies.
import { hexToRgba, PALETTE } from './palette.js';
import { encodePng } from './png.js';

const BG = hexToRgba(PALETTE.hullDark);
const PANEL = hexToRgba(PALETTE.surfaceDark);
const BORDER = hexToRgba(PALETTE.borderDark);
const TEAL = hexToRgba(PALETTE.teal);
const INK = hexToRgba(PALETTE.inkLight);

/**
 * Signed distance to a rounded box centered at (cx, cy) with half-extents (hx, hy) and radius r.
 * @param {number} px
 * @param {number} py
 * @param {number} cx
 * @param {number} cy
 * @param {number} hx
 * @param {number} hy
 * @param {number} r
 */
function sdRoundBox(px, py, cx, cy, hx, hy, r) {
	const qx = Math.abs(px - cx) - hx + r;
	const qy = Math.abs(py - cy) - hy + r;
	const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
	const inside = Math.min(Math.max(qx, qy), 0);
	return outside + inside - r;
}

/**
 * Signed distance to a circle centered at (cx, cy) with radius r.
 * @param {number} px
 * @param {number} py
 * @param {number} cx
 * @param {number} cy
 * @param {number} r
 */
function sdCircle(px, py, cx, cy, r) {
	return Math.hypot(px - cx, py - cy) - r;
}

/**
 * Signed distance to a line segment (ax, ay)-(bx, by).
 * @param {number} px
 * @param {number} py
 * @param {number} ax
 * @param {number} ay
 * @param {number} bx
 * @param {number} by
 */
function sdSegment(px, py, ax, ay, bx, by) {
	const pax = px - ax;
	const pay = py - ay;
	const bax = bx - ax;
	const bay = by - ay;
	const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
	return Math.hypot(pax - bax * h, pay - bay * h);
}

/**
 * Alpha-blend `src` over `dst` with coverage `alpha` in [0, 1].
 * @param {Uint8Array} buf
 * @param {number} idx
 * @param {[number, number, number, number]} src
 * @param {number} alpha
 */
function blend(buf, idx, src, alpha) {
	if (alpha <= 0) return;
	const a = Math.max(0, Math.min(1, alpha));
	const inv = 1 - a;
	buf[idx] = Math.round(src[0] * a + buf[idx] * inv);
	buf[idx + 1] = Math.round(src[1] * a + buf[idx + 1] * inv);
	buf[idx + 2] = Math.round(src[2] * a + buf[idx + 2] * inv);
	buf[idx + 3] = 255;
}

/**
 * Rasterize FileFerry's Cargo Vault emblem into an RGBA PNG.
 * When `maskable` is true, all foreground artwork sits strictly within the
 * central 80% safe-zone circle (radius <= 0.36 of canvas size, well inside 0.40)
 * on a solid obsidian hull background.
 *
 * @param {number} size
 * @param {{ maskable?: boolean; rounded?: boolean }} [options]
 * @returns {Uint8Array}
 */
export function renderIconPng(size, { maskable = false, rounded = false } = {}) {
	const data = new Uint8Array(size * size * 4);
	// Scale factor for foreground artwork; maskable keeps everything inside 70% box (< 80% circle).
	const scale = maskable ? 0.68 : 0.86;
	const aa = 1.25 / size;

	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const idx = (y * size + x) * 4;
			// Normalized coords in [-0.5, 0.5]
			const nx = (x + 0.5) / size - 0.5;
			const ny = (y + 0.5) / size - 0.5;

			// Base opaque hull fill
			data[idx] = BG[0];
			data[idx + 1] = BG[1];
			data[idx + 2] = BG[2];
			data[idx + 3] = 255;

			if (!maskable) {
				// Subtle recessed bulkhead frame
				const frameR = rounded ? 0.18 : 0.14;
				const dOuter = sdRoundBox(nx, ny, 0, 0, 0.45, 0.45, frameR);
				const covPanel = Math.max(0, Math.min(1, 0.5 - dOuter / aa));
				blend(data, idx, PANEL, covPanel);

				const dBorder = Math.abs(dOuter) - 0.012;
				const covBorder = Math.max(0, Math.min(1, 0.5 - dBorder / aa));
				blend(data, idx, BORDER, covBorder);
			}

			// Transform into emblem space [-0.5, 0.5] scaled by `scale`
			const ex = nx / scale;
			const ey = ny / scale;
			const eaa = aa / scale;

			// 1. Padlock shackle arch (top U-ring in maritime teal)
			const shackleOuter = sdCircle(ex, ey, 0, -0.15, 0.195);
			const shackleInner = sdCircle(ex, ey, 0, -0.15, 0.125);
			if (ey <= -0.02) {
				const dRing = Math.max(shackleOuter, -shackleInner);
				const dLegs = Math.min(
					sdRoundBox(ex, ey, -0.16, -0.075, 0.035, 0.085, 0.01),
					sdRoundBox(ex, ey, 0.16, -0.075, 0.035, 0.085, 0.01)
				);
				const dShackle = ey < -0.15 ? dRing : Math.min(dRing, dLegs);
				const cov = Math.max(0, Math.min(1, 0.5 - dShackle / eaa));
				blend(data, idx, TEAL, cov);
			}

			// 2. Armored cargo vault body (rounded rectangle with crisp teal outline)
			const dBody = sdRoundBox(ex, ey, 0, 0.12, 0.3, 0.21, 0.055);
			const covBody = Math.max(0, Math.min(1, 0.5 - dBody / eaa));
			blend(data, idx, TEAL, covBody);

			// Inner recessed vault face
			const dInner = sdRoundBox(ex, ey, 0, 0.12, 0.245, 0.155, 0.032);
			const covInner = Math.max(0, Math.min(1, 0.5 - dInner / eaa));
			blend(data, idx, BG, covInner);

			// 3. Keyhole + ferry chevron inside the vault face (crisp light ink)
			const dKeyCircle = sdCircle(ex, ey, 0, 0.075, 0.048);
			const dKeyStem = sdRoundBox(ex, ey, 0, 0.15, 0.024, 0.058, 0.01);
			const dKey = Math.min(dKeyCircle, dKeyStem);
			const covKey = Math.max(0, Math.min(1, 0.5 - dKey / eaa));
			blend(data, idx, INK, covKey);

			// 4. Maritime wave bar under the vault (subtle teal accent inside safe zone)
			const dWaveLeft = sdSegment(ex, ey, -0.22, 0.38, 0, 0.415) - 0.02;
			const dWaveRight = sdSegment(ex, ey, 0, 0.415, 0.22, 0.38) - 0.02;
			const dWave = Math.min(dWaveLeft, dWaveRight);
			const covWave = Math.max(0, Math.min(1, 0.5 - dWave / eaa));
			blend(data, idx, TEAL, covWave);
		}
	}

	return encodePng({ width: size, height: size, data });
}

/** Generate crisp vector `web/static/favicon.svg`. */
export function renderFaviconSvg() {
	return [
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">',
		`\t<rect width="64" height="64" rx="14" fill="${PALETTE.hullDark}" />`,
		`\t<rect x="3.5" y="3.5" width="57" height="57" rx="11" fill="${PALETTE.surfaceDark}" stroke="${PALETTE.borderDark}" stroke-width="1.5" />`,
		`\t<path d="M22 29V22.5C22 16.98 26.48 12.5 32 12.5C37.52 12.5 42 16.98 42 22.5V29" stroke="${PALETTE.teal}" stroke-width="4.2" stroke-linecap="round" />`,
		`\t<rect x="14.5" y="28" width="35" height="23.5" rx="4.5" fill="${PALETTE.hullDark}" stroke="${PALETTE.teal}" stroke-width="3.6" />`,
		`\t<circle cx="32" cy="37.5" r="3" fill="${PALETTE.inkLight}" />`,
		`\t<path d="M32 40.5V45.5" stroke="${PALETTE.inkLight}" stroke-width="3" stroke-linecap="round" />`,
		`\t<path d="M18 56.5L32 58.5L46 56.5" stroke="${PALETTE.teal}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />`,
		'</svg>',
		''
	].join('\n');
}
