<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
</script>

<svelte:head>
	<title>Offline · FileFerry</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<a class="ff-skip-link" href="#main-content">Skip to main content</a>

<div
	class="mx-auto flex min-h-svh max-w-2xl flex-col justify-between gap-6 px-4 py-6 sm:px-6 sm:py-8"
>
	<header>
		<nav aria-label="Primary navigation" class="flex items-center justify-between gap-4">
			<a href={resolve('/')} class="flex items-center gap-3 no-underline">
				<span class="ff-mark">
					<Icon name="ferry" size="md" />
				</span>
				<div>
					<p class="font-mono text-sm font-semibold tracking-wider text-ink uppercase">FileFerry</p>
					<p class="font-mono text-xs text-ink-muted">Zero-knowledge cargo vault</p>
				</div>
			</a>
			<a class="ff-btn ff-btn-ghost text-sm" href={resolve('/')}>Retry</a>
		</nav>
	</header>

	<main id="main-content" tabindex="-1">
		<section class="ff-card flex flex-col gap-4 p-6 sm:p-8" aria-label="Offline notice">
			<div class="flex items-center gap-3">
				<span class="ff-tag ff-tag-amber">
					<Icon name="warning" size="sm" />
					<span>Offline</span>
				</span>
			</div>

			<h1 class="text-2xl font-semibold tracking-tight text-ink">You are currently offline</h1>
			<p class="text-sm leading-relaxed text-ink-secondary">
				FileFerry never caches encrypted transfers, filenames, or decryption keys on your device.
				Reconnect to the network to encrypt and send or decrypt and download files.
			</p>

			<div class="flex flex-wrap gap-3 pt-2">
				<a class="ff-btn ff-btn-primary" href={resolve('/')}>
					<Icon name="ferry" size="sm" />
					<span>Return to Cargo Bay</span>
				</a>
			</div>
		</section>
	</main>

	<footer
		class="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4 text-xs text-ink-muted"
	>
		<p class="font-mono">Zero-cache Service Worker · Zero transfer persistence</p>
		<p class="font-mono">fileferry.app</p>
	</footer>
</div>
