<script lang="ts">
	import { GLYPH_PATHS, type GlyphName } from '#lib/art/glyphs.js';

	interface Props {
		name: GlyphName;
		size?: 'sm' | 'md' | 'lg' | 'xl';
		label?: string;
		class?: string;
	}

	let { name, size = 'md', label, class: extraClass = '' }: Props = $props();

	const paths = $derived(GLYPH_PATHS[name]);
	const sizeClass = $derived(
		size === 'sm'
			? 'ff-icon ff-icon-sm'
			: size === 'lg'
				? 'ff-icon ff-icon-lg'
				: size === 'xl'
					? 'ff-icon ff-icon-xl'
					: 'ff-icon'
	);
</script>

<svg
	xmlns="http://www.w3.org/2000/svg"
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="1.85"
	stroke-linecap="round"
	stroke-linejoin="round"
	class={`${sizeClass} ${extraClass}`.trim()}
	aria-hidden={label ? undefined : 'true'}
	role={label ? 'img' : undefined}
	aria-label={label}
>
	{#each paths as d (d)}
		<path {d} />
	{/each}
</svg>
