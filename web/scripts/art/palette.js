// Single source of truth for FileFerry generated art colors (matching
// web/src/styles/theme.css). Pure JS with zero external dependencies.

export const PALETTE = {
	hullDark: '#080c12',
	surfaceDark: '#0f1621',
	raisedDark: '#162030',
	borderDark: '#243247',
	teal: '#2dd4bf',
	tealDeep: '#0d6e67',
	tealSoft: '#0d2a2d',
	inkLight: '#eef4fa',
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
