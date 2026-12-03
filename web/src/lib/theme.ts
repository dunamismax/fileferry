export type Theme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'ff-theme';

const THEME_COLOR: Record<Theme, string> = {
	dark: '#080c12',
	light: '#f3f6fa'
};

export function readTheme(): Theme {
	if (typeof document === 'undefined') return 'dark';
	return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function applyTheme(theme: Theme): void {
	if (typeof document === 'undefined') return;
	document.documentElement.dataset.theme = theme;
	const meta = document.querySelector('meta[name="theme-color"]');
	if (meta) meta.setAttribute('content', THEME_COLOR[theme]);
	try {
		localStorage.setItem(THEME_STORAGE_KEY, theme);
	} catch {
		// Ignore storage errors in restricted browsing modes.
	}
}
