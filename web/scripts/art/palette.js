// Single source of truth for FileFerry generated art colors (matching
// web/src/styles/theme.css). Pure JS with zero external dependencies.

export const PALETTE = {
	hullDark: '#09090b',
	surfaceDark: '#111114',
	raisedDark: '#18181d',
	borderDark: '#3b3b47',
	teal: '#34d399',
	tealDeep: '#046c4e',
	tealSoft: '#0a2417',
	inkLight: '#fafafa',
	amber: '#fbbf24',
	crimson: '#f87171'
};

/**
 * Parse `#rrggbb` into `[r, g, b, 255]`.
 * @param {string} hex
 * @returns {[number, number, number, number]}
 */
export function hexToRgba(hex) {
	const value = Number.parseInt(hex.slice(1), 16);
	return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff, 255];
}
