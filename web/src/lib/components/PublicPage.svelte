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

<div class="flex min-h-svh flex-col bg-bg text-ink">
	<header class="ff-masthead">
		<nav
			aria-label="Primary navigation"
			class="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3.5 sm:px-8"
		>
			<a href={resolve('/')} class="flex min-w-0 items-center gap-2.5 no-underline">
				<span class="ff-mark">
					<Icon name="ferry" size="sm" />
					<span class="ff-mark-dot" aria-hidden="true"></span>
				</span>
				<span class="flex min-w-0 items-baseline gap-2">
					<span class="text-sm font-semibold tracking-tight text-ink">FileFerry</span>
					<span class="hidden font-mono text-xs text-ink-muted sm:inline">zero-knowledge</span>
				</span>
			</a>

			<div class="hidden items-center gap-6 md:flex">
				{#each HEADER_NAV_PAGES as item (item.key)}
					<a
						href={resolve(item.path)}
						aria-current={item.key === pageKey ? 'page' : undefined}
						class="ff-nav-link"
					>
						{item.navLabel}
					</a>
				{/each}
			</div>

			<div class="flex items-center gap-2.5">
				<a href={resolve('/')} class="ff-btn ff-btn-primary min-h-9 px-3 py-1.5 text-xs">
					<Icon name="upload" size="sm" />
					<span>Send a file</span>
				</a>
				<ThemeToggle compact />
			</div>
		</nav>
	</header>

	<main
		id="main-content"
		tabindex="-1"
		class="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-7 px-4 py-8 sm:px-8 sm:py-12"
	>
		<div class="flex flex-col gap-2.5 border-b border-border pb-6">
			<span class="ff-lcd-label">{meta.eyebrow}</span>
			<h1 class="max-w-2xl text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
				{meta.heading}
			</h1>
			<p class="max-w-2xl text-sm leading-relaxed text-ink-secondary sm:text-base">
				{meta.description}
			</p>
		</div>

		{@render children()}
	</main>

	<footer class="border-t border-border">
		<div
			class="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-5 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-8"
		>
			<nav aria-label="Footer navigation" class="flex flex-wrap items-center gap-x-5 gap-y-2">
				<a href={resolve('/')} class="font-medium text-ink-secondary hover:text-ink">Cargo Bay</a>
				{#each FOOTER_NAV_PAGES as item (item.key)}
					<a
						href={resolve(item.path)}
						aria-current={item.key === pageKey ? 'page' : undefined}
						class={item.key === pageKey
							? 'font-semibold text-ink'
							: 'font-medium text-ink-secondary hover:text-ink'}
					>
						{item.navLabel}
					</a>
				{/each}
			</nav>
			<p class="flex items-center gap-2 font-mono">
				<span class="ff-live-dot" aria-hidden="true"></span>
				<span>Container v1 · Zero logs · MIT</span>
			</p>
		</div>
	</footer>
</div>
