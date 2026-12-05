<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
</script>

<svelte:head>
	<title>Offline · FileFerry</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<a class="ff-skip-link" href="#main-content">Skip to main content</a>

<div class="flex min-h-svh flex-col bg-bg text-ink">
	<header class="ff-masthead">
		<nav
			aria-label="Primary navigation"
			class="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3.5 sm:px-8"
		>
			<a href={resolve('/')} class="flex items-center gap-2.5 no-underline">
				<span class="ff-mark">
					<Icon name="ferry" size="sm" />
					<span class="ff-mark-dot" aria-hidden="true"></span>
				</span>
				<span class="text-sm font-semibold tracking-tight text-ink">FileFerry</span>
			</a>
			<a class="ff-btn ff-btn-secondary min-h-9 px-3 py-1.5 text-xs" href={resolve('/')}>Retry</a>
		</nav>
	</header>

	<main
		id="main-content"
		tabindex="-1"
		class="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-8 sm:px-6"
	>
		<section class="ff-vault-frame flex flex-col gap-4 p-6 sm:p-8" aria-label="Offline notice">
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

	<footer class="border-t border-border">
		<div
			class="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-5 font-mono text-xs text-ink-muted sm:px-8"
		>
			<p>Zero-cache Service Worker · Zero transfer persistence</p>
			<p>fileferry.app</p>
		</div>
	</footer>
</div>
