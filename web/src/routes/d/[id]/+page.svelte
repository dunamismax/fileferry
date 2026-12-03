<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import type { PageData } from './$types.js';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>{data.head.title}</title>
	<meta name="description" content={data.head.description} />
	{#if data.head.robots}
		<meta name="robots" content={data.head.robots} />
	{/if}
	<meta property="og:title" content={data.head.ogTitle} />
	<meta property="og:description" content={data.head.ogDescription} />
	<meta property="og:type" content={data.head.ogType} />
	<meta property="og:site_name" content={data.head.ogSiteName} />
	<meta name="twitter:card" content={data.head.twitterCard} />
	<meta name="twitter:title" content={data.head.ogTitle} />
	<meta name="twitter:description" content={data.head.ogDescription} />
</svelte:head>

<main class="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-4 py-12">
	<section class="ff-card flex flex-col gap-5 p-6 sm:p-8" aria-label="Encrypted transfer pickup">
		<div class="flex flex-wrap items-center justify-between gap-3">
			<span class="ff-tag ff-tag-verified">
				<Icon name="vault-lock" size="sm" />
				AES-256-GCM · Zero-Knowledge
			</span>
			<a class="ff-btn ff-btn-ghost text-sm" href={resolve('/')}>Send a file</a>
		</div>

		<div class="flex flex-col gap-2">
			<h1 class="text-2xl font-semibold tracking-tight text-ink">Encrypted file via FileFerry</h1>
			<p class="text-sm text-ink-soft">
				Decryption happens locally inside your browser using the key in your URL fragment. Opening
				this link never burns the transfer until you start the download.
			</p>
		</div>

		<div class="ff-readout text-xs text-ink-soft" role="status">
			Waiting for client decryption key in URL fragment (#k=…).
		</div>
	</section>
</main>
