<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { applyTheme, readTheme, type Theme } from '#lib/theme.js';

	let theme = $state<Theme>('dark');

	onMount(() => {
		theme = readTheme();
	});

	function toggleTheme(): void {
		theme = theme === 'dark' ? 'light' : 'dark';
		applyTheme(theme);
	}
</script>

<svelte:head>
	<title>FileFerry — Zero-knowledge encrypted file transfer</title>
	<meta
		name="description"
		content="End-to-end encrypted ephemeral file transfer. Drag a file, share a #k= link the server never sees, and burn after download."
	/>
</svelte:head>

<main class="mx-auto flex min-h-svh max-w-4xl flex-col justify-between gap-8 px-6 py-8 sm:py-12">
	<nav aria-label="Primary navigation" class="flex items-center justify-between gap-4">
		<div class="flex items-center gap-3">
			<span class="ff-mark">
				<Icon name="ferry" size="md" />
			</span>
			<div>
				<p class="font-mono text-sm font-semibold tracking-wider text-ink uppercase">FileFerry</p>
				<p class="font-mono text-xs text-ink-muted">Zero-knowledge cargo vault</p>
			</div>
		</div>
		<button
			type="button"
			class="ff-btn ff-btn-ghost"
			onclick={toggleTheme}
			aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
		>
			<Icon name={theme === 'dark' ? 'sun' : 'moon'} size="sm" />
			<span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
		</button>
	</nav>

	<section class="flex flex-col gap-6">
		<header class="flex flex-col gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<span class="ff-tag ff-tag-teal">
					<Icon name="shield" size="sm" />
					<span>AES-256-GCM · Browser-only key</span>
				</span>
				<span class="ff-tag ff-tag-amber">
					<Icon name="burn" size="sm" />
					<span>Burn after download</span>
				</span>
			</div>
			<h1 class="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
				Zero-knowledge encrypted file transfer
			</h1>
			<p class="max-w-2xl text-base text-ink-secondary">
				Every file, filename, folder structure, and optional note is encrypted in your browser
				before a single byte leaves your device. The decryption secret stays strictly in the URL
				fragment.
			</p>
		</header>

		<div class="ff-bay" aria-label="Encrypted Cargo Bay preview">
			<span class="ff-mark">
				<Icon name="vault-lock" size="lg" />
			</span>
			<div class="flex flex-col gap-1">
				<p class="text-lg font-semibold text-ink">Encrypted Cargo Bay · Preparing</p>
				<p class="max-w-md text-sm text-ink-secondary">
					Phase 0 foundation and live hosting are active. Client-side Container v1 encryption, 5 MiB
					streaming chunks, and atomic burn-after-download roll out next.
				</p>
			</div>
			<div class="flex flex-wrap justify-center gap-2">
				<span class="ff-tag ff-tag-neutral">2 GB Free · Zero Sign-up</span>
				<span class="ff-tag ff-tag-neutral">O(1) RAM Streaming</span>
				<span class="ff-tag ff-tag-neutral">MIT Self-Host</span>
			</div>
		</div>
	</section>

	<footer
		class="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4 text-xs text-ink-muted"
	>
		<p class="font-mono">Container v1 · HKDF-SHA-256 · Zero tracking · Zero access logs</p>
		<p class="font-mono">fileferry.app</p>
	</footer>
</main>
