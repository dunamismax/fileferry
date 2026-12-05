<script lang="ts">
	import { onMount } from 'svelte';
	import { GLYPH_NAMES } from '#lib/art/glyphs.js';
	import Icon from '#lib/components/Icon.svelte';
	import { applyTheme, readTheme, type Theme } from '#lib/theme.js';

	let activeTheme = $state<Theme>('dark');
	let viewMode = $state<'split' | 'single'>('split');

	const segments = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
	const previewThemes = $derived<Theme[]>(viewMode === 'split' ? ['dark', 'light'] : [activeTheme]);

	onMount(() => {
		activeTheme = readTheme();
	});

	function setPageTheme(next: Theme): void {
		activeTheme = next;
		applyTheme(next);
	}
</script>

<svelte:head>
	<title>FileFerry Swiss Editorial Vault — Design Kit</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main class="mx-auto flex min-h-svh max-w-6xl flex-col gap-8 px-4 py-8 sm:px-6">
	<header class="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
		<div class="flex items-center gap-3">
			<span class="ff-mark">
				<Icon name="ferry" size="sm" />
				<span class="ff-mark-dot" aria-hidden="true"></span>
			</span>
			<div>
				<h1 class="text-2xl font-semibold tracking-tight text-ink">
					Swiss Editorial Vault Design Kit
				</h1>
				<p class="text-sm text-ink-muted">
					Unlinked style reference · Dark (default) &amp; Light · WCAG 2.2 AA
				</p>
			</div>
		</div>

		<div class="flex flex-wrap items-center gap-2" role="group" aria-label="Theme preview controls">
			<button
				type="button"
				class={activeTheme === 'dark' ? 'ff-btn ff-btn-primary' : 'ff-btn ff-btn-secondary'}
				onclick={() => setPageTheme('dark')}
			>
				<Icon name="moon" size="sm" />
				<span>Dark</span>
			</button>
			<button
				type="button"
				class={activeTheme === 'light' ? 'ff-btn ff-btn-primary' : 'ff-btn ff-btn-secondary'}
				onclick={() => setPageTheme('light')}
			>
				<Icon name="sun" size="sm" />
				<span>Light</span>
			</button>
			<button
				type="button"
				class="ff-btn ff-btn-ghost"
				onclick={() => (viewMode = viewMode === 'split' ? 'single' : 'split')}
			>
				<span>{viewMode === 'split' ? 'Single column' : 'Side-by-side'}</span>
			</button>
		</div>
	</header>

	<div class={viewMode === 'split' ? 'grid gap-6 lg:grid-cols-2' : 'grid gap-6'}>
		{#each previewThemes as specimenTheme (specimenTheme)}
			<section
				data-theme={specimenTheme}
				aria-label={specimenTheme === 'dark' ? 'Dark theme kit' : 'Light theme kit'}
				class="flex flex-col gap-6 rounded-xl border border-border bg-bg p-5 text-ink sm:p-6"
			>
				<div class="flex items-center justify-between border-b border-border pb-3">
					<h2 class="font-mono text-sm font-semibold tracking-wider uppercase">
						{specimenTheme} vault specimen
					</h2>
					<span class="ff-tag ff-tag-teal">WCAG 2.2 AA</span>
				</div>

				<!-- Cargo Bay states -->
				<div class="flex flex-col gap-3">
					<h3 class="ff-lcd-label">Cargo Bay states</h3>
					<div class="ff-bay ff-bay-standalone">
						<span class="ff-bay-icon">
							<Icon name="upload" size="md" />
						</span>
						<p class="text-base font-semibold text-ink">Drop files or a folder into the vault</p>
						<p class="text-sm text-ink-secondary">
							Encrypted locally with 5 MiB AES-256-GCM chunks before upload
						</p>
					</div>
					<div class="grid gap-3 sm:grid-cols-2">
						<div class="ff-bay ff-bay-standalone min-h-0 p-4" data-state="active">
							<Icon name="shield" size="md" class="text-teal" />
							<p class="text-sm font-semibold text-teal-soft-ink">Release to seal cargo</p>
						</div>
						<div class="ff-bay ff-bay-standalone min-h-0 p-4" data-state="error">
							<Icon name="warning" size="md" class="text-crimson" />
							<p class="text-sm font-semibold text-crimson-soft-ink">Integrity check failed</p>
						</div>
					</div>
				</div>

				<!-- Tactile buttons -->
				<div class="flex flex-col gap-3">
					<h3 class="ff-lcd-label">Tactile buttons</h3>
					<div class="flex flex-wrap gap-2">
						<button type="button" class="ff-btn ff-btn-primary">
							<Icon name="vault-lock" size="sm" />
							<span>Encrypt &amp; ferry</span>
						</button>
						<button type="button" class="ff-btn ff-btn-secondary">
							<Icon name="copy" size="sm" />
							<span>Copy link</span>
						</button>
						<button type="button" class="ff-btn ff-btn-danger">
							<Icon name="burn" size="sm" />
							<span>Burn now</span>
						</button>
						<button type="button" class="ff-btn ff-btn-ghost">
							<Icon name="qr" size="sm" />
							<span>Show QR</span>
						</button>
					</div>
				</div>

				<!-- Status tags -->
				<div class="flex flex-col gap-3">
					<h3 class="ff-lcd-label">Status tags</h3>
					<div class="flex flex-wrap gap-2">
						<span class="ff-tag ff-tag-teal">
							<Icon name="shield" size="sm" />
							<span>E2EE verified</span>
						</span>
						<span class="ff-tag ff-tag-amber">
							<Icon name="burn" size="sm" />
							<span>Burn after 1</span>
						</span>
						<span class="ff-tag ff-tag-crimson">
							<Icon name="warning" size="sm" />
							<span>Tamper detected</span>
						</span>
						<span class="ff-tag ff-tag-ok">
							<Icon name="check" size="sm" />
							<span>SHA-256 match</span>
						</span>
						<span class="ff-tag ff-tag-neutral">5 MiB STREAM</span>
					</div>
				</div>

				<!-- LCD telemetry & progress -->
				<div class="ff-card flex flex-col gap-4 p-4">
					<div class="grid grid-cols-3 gap-3">
						<div>
							<p class="ff-lcd-label">Rate</p>
							<p class="ff-lcd-value text-lg">84.2 MB/s</p>
						</div>
						<div>
							<p class="ff-lcd-label">Chunks</p>
							<p class="ff-lcd-value text-lg">7 / 10</p>
						</div>
						<div>
							<p class="ff-lcd-label">Expires</p>
							<p class="ff-lcd-value text-lg">23:58:14</p>
						</div>
					</div>
					<progress class="ff-meter" value="70" max="100" aria-label="Transfer encryption progress"
					></progress>
					<div class="ff-meter-segments" aria-hidden="true">
						{#each segments as idx (idx)}
							<span class="ff-meter-segment" data-filled={idx < 7 ? 'true' : undefined}></span>
						{/each}
					</div>
					<code class="ff-lcd">harbor · compass · lantern · anchor</code>
				</div>

				<!-- Fields & alerts -->
				<div class="flex flex-col gap-3">
					<h3 class="ff-lcd-label">Fields &amp; alerts</h3>
					<div class="grid gap-3 sm:grid-cols-2">
						<div>
							<label class="ff-field-label" for={`pass-${specimenTheme}`}>
								Optional passphrase
							</label>
							<input
								id={`pass-${specimenTheme}`}
								type="password"
								class="ff-field"
								placeholder="PBKDF2 600,000 rounds"
							/>
						</div>
						<div>
							<label class="ff-field-label" for={`policy-${specimenTheme}`}>Burn policy</label>
							<select id={`policy-${specimenTheme}`} class="ff-select">
								<option>Burn after 1 download</option>
								<option>Burn after 3 downloads</option>
								<option>Burn after 10 downloads</option>
							</select>
						</div>
					</div>
					<div class="ff-alert ff-alert-teal">
						<Icon name="key" size="sm" />
						<p>
							Decryption secret stays strictly in the URL fragment and never reaches the server.
						</p>
					</div>
					<div class="ff-alert ff-alert-amber">
						<Icon name="burn" size="sm" />
						<p>Final download slot: ciphertext wipes immediately after completion.</p>
					</div>
					<div class="ff-alert ff-alert-crimson">
						<Icon name="warning" size="sm" />
						<p>Decryption aborted: chunk authentication tag failed verification.</p>
					</div>
				</div>
			</section>
		{/each}
	</div>

	<!-- Generated glyphs showcase -->
	<section aria-label="Generated SVG glyphs" class="ff-card flex flex-col gap-4 p-6">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<h2 class="font-mono text-sm font-semibold tracking-wider text-ink uppercase">
				Generated SVG glyphs ({GLYPH_NAMES.length})
			</h2>
			<img
				src="/favicon.svg"
				alt="FileFerry Cargo Vault mark"
				width="32"
				height="32"
				class="h-8 w-8 rounded-md"
			/>
		</div>
		<div class="grid grid-cols-3 gap-3 sm:grid-cols-6">
			{#each GLYPH_NAMES as glyph (glyph)}
				<div
					class="flex flex-col items-center justify-center gap-2 rounded-md border border-border bg-surface-raised p-3 text-ink"
				>
					<Icon name={glyph} size="md" />
					<span class="font-mono text-xs text-ink-muted">{glyph}</span>
				</div>
			{/each}
		</div>
	</section>
</main>
