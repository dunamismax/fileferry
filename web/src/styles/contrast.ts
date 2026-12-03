/**
 * WCAG 2.2 relative luminance and contrast ratio calculator for verifying
 * FileFerry's Dark and Light palette pairs in `theme.spec.ts`.
 */

export interface Rgb {
	r: number;
	g: number;
	b: number;
}

const HEX_PATTERN = /^#([0-9a-f]{6})$/i;

export function parseHex(hex: string): Rgb {
	const match = HEX_PATTERN.exec(hex.trim());
	if (!match) {
		throw new RangeError(`Expected 6-digit hex color, got ${JSON.stringify(hex)}`);
	}
	const value = Number.parseInt(match[1], 16);
	return {
		r: (value >> 16) & 0xff,
		g: (value >> 8) & 0xff,
		b: value & 0xff
	};
}

function linearChannel(byte: number): number {
	const s = byte / 255;
	return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.x relative luminance in [0, 1]. */
export function luminance(hex: string): number {
	const { r, g, b } = parseHex(hex);
	return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}

/** WCAG 2.x contrast ratio in [1, 21]. */
export function contrastRatio(foreground: string, background: string): number {
	const l1 = luminance(foreground);
	const l2 = luminance(background);
	const lighter = Math.max(l1, l2);
	const darker = Math.min(l1, l2);
	return (lighter + 0.05) / (darker + 0.05);
}

export const WCAG_AA_TEXT = 4.5;
export const WCAG_AA_LARGE = 3.0;
