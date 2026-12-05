<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import {
		FOOTER_NAV_PAGES,
		HEADER_NAV_PAGES,
		PAGES,
		type PublicPageKey
	} from '#lib/site/pages.js';
	import { SITE_NAME } from '#lib/site/policies.js';

	interface PublicPageProps {
		pageKey: Exclude<PublicPageKey, 'home'>;
		children: Snippet;
	}

	let { pageKey, children }: PublicPageProps = $props();
	const meta = $derived(PAGES[pageKey]);
</script>

<svelte:head>
	<title>{meta.title}</title>
	<meta name="description" content={meta.description} />
	<link rel="canonical" href={meta.canonical} />
	<meta property="og:title" content={meta.ogTitle} />
	<meta property="og:description" content={meta.ogDescription} />
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content={SITE_NAME} />
	<meta property="og:url" content={meta.canonical} />
	<meta name="twitter:card" content="summary" />
	<meta name="twitter:title" content={meta.ogTitle} />
	<meta name="twitter:description" content={meta.ogDescription} />
</svelte:head>

<a class="ff-skip-link" href="#main-content">Skip to main content</a>

<div
	class="mx-auto flex min-h-svh max-w-4xl flex-col justify-between gap-8 px-4 py-6 sm:px-6 sm:py-8"
>
	<header>
		<nav aria-label="Primary navigation" class="flex flex-wrap items-center justify-between gap-4">
			<a href={resolve('/')} class="flex items-center gap-3 no-underline">
				<span class="ff-mark">
					<Icon name="ferry" size="md" />
				</span>
				<div>
					<p class="font-mono text-sm font-semibold tracking-wider text-ink uppercase">FileFerry</p>
					<p class="font-mono text-xs text-ink-muted">Zero-knowledge cargo vault</p>
				</div>
			</a>

			<div class="flex flex-wrap items-center gap-2">
				{#each HEADER_NAV_PAGES as item (item.key)}
					<a
						href={resolve(item.path)}
						aria-current={item.key === pageKey ? 'page' : undefined}
						class={item.key === pageKey
							? 'ff-btn ff-btn-secondary min-h-9 px-3 py-1.5 text-sm'
							: 'ff-btn ff-btn-ghost min-h-9 px-3 py-1.5 text-sm'}
					>
						{item.navLabel}
					</a>
				{/each}
				<a href={resolve('/')} class="ff-btn ff-btn-primary min-h-9 px-3 py-1.5 text-sm">
					<Icon name="upload" size="sm" />
					<span>Send a file</span>
				</a>
				<ThemeToggle compact />
			</div>
		</nav>
	</header>

	<main id="main-content" tabindex="-1" class="flex flex-col gap-6">
		<div class="flex flex-col gap-2 border-b border-border pb-5">
			<span class="ff-tag ff-tag-teal w-fit">{meta.eyebrow}</span>
			<h1 class="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{meta.heading}</h1>
			<p class="max-w-2xl text-sm leading-relaxed text-ink-secondary sm:text-base">
				{meta.description}
			</p>
		</div>

		{@render children()}
	</main>

	<footer class="flex flex-col gap-4 border-t border-border pt-5 text-xs text-ink-muted">
		<nav aria-label="Footer navigation" class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<a href={resolve('/')} class="font-medium text-ink-secondary hover:text-teal">Cargo Bay</a>
			{#each FOOTER_NAV_PAGES as item (item.key)}
				<a
					href={resolve(item.path)}
					aria-current={item.key === pageKey ? 'page' : undefined}
					class={item.key === pageKey
						? 'font-semibold text-teal'
						: 'font-medium text-ink-secondary hover:text-teal'}
				>
					{item.navLabel}
				</a>
			{/each}
		</nav>
		<div class="flex flex-wrap items-center justify-between gap-2 font-mono">
			<p>Container v1 · AES-256-GCM · Zero tracking · Zero access logs · MIT License</p>
			<p>fileferry.app</p>
		</div>
	</footer>
</div>
