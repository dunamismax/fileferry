<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { applyTheme, readTheme, THEME_STORAGE_KEY, type Theme } from '#lib/theme.js';

	interface ThemeToggleProps {
		compact?: boolean;
	}

	let { compact = false }: ThemeToggleProps = $props();
	let theme = $state<Theme>('dark');

	onMount(() => {
		theme = readTheme();
		const onStorage = (event: StorageEvent) => {
			if (
				event.key === THEME_STORAGE_KEY &&
				(event.newValue === 'light' || event.newValue === 'dark')
			) {
				theme = event.newValue;
				applyTheme(event.newValue);
			}
		};
		window.addEventListener('storage', onStorage);
		return () => window.removeEventListener('storage', onStorage);
	});

	function toggle(): void {
		theme = theme === 'dark' ? 'light' : 'dark';
		applyTheme(theme);
	}
</script>

<button
	type="button"
	class={compact
		? 'ff-btn ff-btn-secondary min-h-9 shrink-0 px-2.5 py-1.5 text-xs'
		: 'ff-btn ff-btn-secondary shrink-0'}
	onclick={toggle}
	aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
	data-testid="theme-toggle"
>
	<Icon name={theme === 'dark' ? 'sun' : 'moon'} size="sm" />
	<span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
</button>
