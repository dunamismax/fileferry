<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import FileTreeNodes from '#lib/components/FileTreeNodes.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import type { ManifestFileV1 } from '#lib/crypto/manifest.js';
	import { TransferDownloader } from '#lib/transfer/downloader.svelte.js';
	import { formatBytes, formatCountdown, formatSpeed } from '#lib/transfer/format.js';
	import { buildFileTree, classifySafePreview } from '#lib/transfer/tree.js';
	import type { PageData } from './$types.js';

	let { data }: { data: PageData } = $props();

	const transferId = $derived(page.params.id ?? '');
	// TransferDownloader is instantiated once per route mount (keyed by the initial id).
	const downloader = new TransferDownloader(page.params.id ?? '');

	let manualKeyInput = $state('');
	let passphraseInput = $state('');
	let showPassphrase = $state(false);
	let nowMs = $state(Date.now());
	let liveAnnouncement = $state('');

	let telemetryDialogEl = $state<HTMLDialogElement | null>(null);
	let telemetryTriggerEl = $state<HTMLButtonElement | null>(null);
	let previewDialogEl = $state<HTMLDialogElement | null>(null);
	let mainEl = $state<HTMLElement | null>(null);
	let previewTriggerEl: HTMLElement | null = null;

	const countdown = $derived(
		downloader.meta ? formatCountdown(downloader.meta.expiresAt, nowMs) : null
	);
	const fileTree = $derived(downloader.manifest ? buildFileTree(downloader.manifest.files) : []);
	const isMultiFile = $derived((downloader.manifest?.files.length ?? 0) > 1);
	const singleFile = $derived(
		downloader.manifest && downloader.manifest.files.length === 1
			? downloader.manifest.files[0]!
			: null
	);
	const singleFilePreviewKind = $derived(singleFile ? classifySafePreview(singleFile) : null);
	const isExhausted = $derived(
		downloader.burnedAfterDownload ||
			(downloader.meta?.downloadsRemaining !== null &&
				(downloader.meta?.downloadsRemaining ?? 1) <= 0)
	);
	const isFinalDownload = $derived(!isExhausted && downloader.meta?.downloadsRemaining === 1);

	onMount(() => {
		void downloader.initFromHash(window.location.hash);

		const onHashChange = () => {
			if (
				window.location.hash &&
				(downloader.phase === 'missing_key' || downloader.phase === 'wrong_key')
			) {
				void downloader.initFromHash(window.location.hash);
			}
		};
		window.addEventListener('hashchange', onHashChange);
		const timer = setInterval(() => {
			nowMs = Date.now();
		}, 15_000);

		return () => {
			window.removeEventListener('hashchange', onHashChange);
			clearInterval(timer);
		};
	});

	onDestroy(() => {
		downloader.destroy();
	});

	$effect(() => {
		if (downloader.activePreview && previewDialogEl && !previewDialogEl.open) {
			previewDialogEl.showModal();
		} else if (!downloader.activePreview && previewDialogEl?.open) {
			previewDialogEl.close();
		}
	});

	$effect(() => {
		switch (downloader.phase) {
			case 'ready':
				liveAnnouncement = 'Ready: transfer manifest decrypted and verified.';
				break;
			case 'downloading':
				liveAnnouncement = 'Decrypting: decrypting and streaming transfer.';
				break;
			case 'downloaded':
				liveAnnouncement = downloader.burnedAfterDownload
					? 'Download complete. Burned: transfer has been burned.'
					: 'Download complete.';
				break;
			case 'burned':
				liveAnnouncement = 'Burned: transfer has been burned.';
				break;
			case 'expired':
				liveAnnouncement = 'Transfer has expired.';
				break;
			case 'tampered':
				liveAnnouncement = 'Ciphertext integrity check failed. Download aborted.';
				break;
		}
	});

	function openTelemetrySheet(): void {
		telemetryDialogEl?.showModal();
	}

	function restoreTelemetryFocus(): void {
		const active = document.activeElement;
		if (!active || active === document.body || telemetryDialogEl?.contains(active)) {
			telemetryTriggerEl?.focus();
		}
	}

	function closeTelemetrySheet(): void {
		telemetryDialogEl?.close();
		telemetryTriggerEl?.focus();
	}

	function handleOpenPreview(file: ManifestFileV1): void {
		previewTriggerEl =
			document.activeElement instanceof HTMLElement ? document.activeElement : null;
		void downloader.previewFile(file);
	}

	function handleClosePreview(): void {
		downloader.closePreview();
		if (previewTriggerEl?.isConnected) {
			previewTriggerEl.focus();
		} else {
			mainEl?.focus();
		}
	}

	function handleDialogBackdropClick(event: MouseEvent, onClose: () => void): void {
		if (event.target === event.currentTarget) {
			onClose();
		}
	}

	function handleManualKeySubmit(event: SubmitEvent): void {
		event.preventDefault();
		void downloader.submitManualKey(manualKeyInput);
	}

	function handlePassphraseSubmit(event: SubmitEvent): void {
		event.preventDefault();
		void downloader.submitPassphrase(passphraseInput);
	}

	function strategyLabel(strategy: string | null): string {
		switch (strategy) {
			case 'fs-access':
				return 'Direct to disk (File System Access)';
			case 'service-worker':
				return 'Zero-cache streaming Service Worker';
			case 'blob':
				return 'In-memory verified Blob';
			default:
				return 'Verified stream';
		}
	}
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
					<span class="hidden font-mono text-xs text-ink-muted sm:inline">pickup vault</span>
				</span>
			</a>

			<div class="flex items-center gap-3">
				<a class="ff-nav-link" href={resolve('/')}>Send a file</a>
				<ThemeToggle compact />
			</div>
		</nav>
	</header>

	<div class="sr-only" role="status" aria-live="polite" data-testid="download-live-region">
		{liveAnnouncement}
	</div>

	<div
		class="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-8 sm:px-6 sm:py-12"
	>
		<main bind:this={mainEl} id="main-content" tabindex="-1" class="ff-vault-frame">
			{#if downloader.manifest && downloader.meta && isFinalDownload}
				<div class="ff-burn-banner" data-testid="burns-after-this-badge">
					<span class="inline-flex items-center gap-1.5">
						<Icon name="burn" size="sm" />
						<span>Burns after this download</span>
					</span>
					{#if countdown}
						<span class="font-mono text-xs">{countdown.label}</span>
					{/if}
				</div>
			{/if}

			<div class="flex flex-col gap-5 p-5 sm:p-7">
				<div class="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
					{#if downloader.manifest && downloader.meta}
						<button
							bind:this={telemetryTriggerEl}
							type="button"
							class="ff-tag ff-tag-teal cursor-pointer"
							onclick={openTelemetrySheet}
							aria-label="Encrypted · AES-256-GCM — open verification and telemetry sheet"
						>
							<Icon name="vault-lock" size="sm" />
							<span>Encrypted · AES-256-GCM</span>
						</button>
					{:else}
						<span class="ff-tag ff-tag-teal">
							<Icon name="vault-lock" size="sm" />
							<span>AES-256-GCM · Zero-Knowledge</span>
						</span>
					{/if}

					{#if countdown && downloader.meta && !isExhausted && !isFinalDownload}
						<span class={countdown.urgent ? 'ff-tag ff-tag-amber' : 'ff-tag ff-tag-neutral'}>
							{countdown.label}
						</span>
					{/if}
				</div>

				{#if downloader.phase === 'initializing' || downloader.phase === 'loading_meta'}
					<div class="flex flex-col gap-2">
						<h1 class="text-2xl font-semibold tracking-tight text-ink">
							Encrypted file via FileFerry
						</h1>
						<p class="text-sm text-ink-secondary">
							Decryption happens locally inside your browser using the key in your URL fragment.
							Opening this link never burns the transfer until you start the download.
						</p>
					</div>
					<div class="ff-lcd text-xs text-ink-secondary" role="status">
						{downloader.phase === 'loading_meta'
							? 'Verifying key proof and decrypting transfer manifest locally…'
							: 'Reading client decryption key from URL fragment (#k=)…'}
					</div>
				{:else if downloader.phase === 'missing_key' || downloader.phase === 'wrong_key'}
					<div class="flex flex-col gap-2">
						<h1 class="text-2xl font-semibold tracking-tight text-ink">
							{downloader.phase === 'wrong_key'
								? 'Decryption key did not match'
								: 'Paste decryption key to unlock'}
						</h1>
						<p class="text-sm text-ink-secondary">
							{downloader.phase === 'wrong_key'
								? 'The key supplied does not unlock this transfer. Paste the exact 43-character key or complete #k= link from the sender.'
								: 'This link does not include the #k= decryption key (some email or chat apps strip URL fragments, or the sender used split-channel sharing).'}
						</p>
					</div>

					{#if downloader.errorMessage}
						<div class="ff-alert ff-alert-crimson" role="alert">
							<Icon name="warning" size="sm" />
							<div>
								<span>{downloader.errorMessage}</span>
								{#if downloader.attemptsRemaining !== null}
									<span class="mt-1 block font-mono text-xs">
										{downloader.attemptsRemaining}
										{downloader.attemptsRemaining === 1 ? 'attempt' : 'attempts'} remaining before transfer
										is permanently burned.
									</span>
								{/if}
							</div>
						</div>
					{/if}

					<form class="flex flex-col gap-3" onsubmit={handleManualKeySubmit}>
						<div>
							<label class="ff-field-label" for="ff-manual-key">
								Decryption key or full #k= share link
							</label>
							<input
								id="ff-manual-key"
								type="text"
								class="ff-field font-mono"
								autocomplete="off"
								spellcheck="false"
								placeholder="Paste 43-character key or https://…/d/…#k=…"
								bind:value={manualKeyInput}
							/>
						</div>
						<div class="flex flex-wrap items-center gap-3">
							<button type="submit" class="ff-btn ff-btn-primary">
								<Icon name="key" size="sm" />
								<span>Unlock transfer</span>
							</button>
						</div>
					</form>
				{:else if downloader.phase === 'passphrase_required'}
					<div class="flex flex-col gap-2">
						<h1 class="text-2xl font-semibold tracking-tight text-ink">Passphrase required</h1>
						<p class="text-sm text-ink-secondary">
							The sender protected this encrypted transfer with an extra passphrase. Enter it below
							to derive the decryption key locally in your browser.
						</p>
					</div>

					{#if downloader.passphraseError}
						<div class="ff-alert ff-alert-crimson" role="alert">
							<Icon name="warning" size="sm" />
							<span>{downloader.passphraseError}</span>
						</div>
					{/if}

					{#if downloader.attemptsRemaining !== null}
						<div class="ff-alert ff-alert-amber" role="status">
							<Icon name="shield" size="sm" />
							<span>
								<strong>{downloader.attemptsRemaining}</strong>
								{downloader.attemptsRemaining === 1 ? 'attempt' : 'attempts'} remaining before this transfer
								locks and burns automatically.
							</span>
						</div>
					{/if}

					<form class="flex flex-col gap-3" onsubmit={handlePassphraseSubmit}>
						<div>
							<label class="ff-field-label" for="ff-pickup-passphrase">Transfer passphrase</label>
							<div class="flex flex-wrap items-center gap-2 sm:flex-nowrap">
								<input
									id="ff-pickup-passphrase"
									type={showPassphrase ? 'text' : 'password'}
									class="ff-field flex-1"
									autocomplete="current-password"
									placeholder="Enter passphrase from sender"
									bind:value={passphraseInput}
								/>
								<button
									type="button"
									class="ff-btn ff-btn-secondary shrink-0"
									onclick={() => {
										showPassphrase = !showPassphrase;
									}}
								>
									{showPassphrase ? 'Hide' : 'Show'}
								</button>
							</div>
						</div>
						<div class="flex flex-wrap items-center gap-3">
							<button type="submit" class="ff-btn ff-btn-primary">
								<Icon name="vault-lock" size="sm" />
								<span>Unlock &amp; inspect files</span>
							</button>
						</div>
					</form>
				{:else if downloader.phase === 'burned'}
					<div class="flex flex-col gap-3" data-testid="state-burned">
						<span class="ff-tag ff-tag-crimson w-fit">
							<Icon name="burn" size="sm" />
							<span>Already Burned</span>
						</span>
						<h1 class="text-2xl font-semibold tracking-tight text-ink">
							This transfer has been burned
						</h1>
						<p class="text-sm text-ink-secondary">
							Its download limit was reached, the sender burned it early, or too many invalid unlock
							attempts triggered automatic erasure. All encrypted chunks were wiped from storage.
						</p>
						<div class="pt-1">
							<a class="ff-btn ff-btn-primary" href={resolve('/')}>Send a new encrypted file</a>
						</div>
					</div>
				{:else if downloader.phase === 'expired'}
					<div class="flex flex-col gap-3" data-testid="state-expired">
						<span class="ff-tag ff-tag-amber w-fit">
							<Icon name="warning" size="sm" />
							<span>Expired</span>
						</span>
						<h1 class="text-2xl font-semibold tracking-tight text-ink">
							This transfer has expired
						</h1>
						<p class="text-sm text-ink-secondary">
							The retention window elapsed and all encrypted ciphertext was permanently removed from
							the server.
						</p>
						<div class="pt-1">
							<a class="ff-btn ff-btn-primary" href={resolve('/')}>Send a new encrypted file</a>
						</div>
					</div>
				{:else if downloader.phase === 'not_found'}
					<div class="flex flex-col gap-3" data-testid="state-not-found">
						<span class="ff-tag ff-tag-neutral w-fit">Not Found</span>
						<h1 class="text-2xl font-semibold tracking-tight text-ink">Transfer not found</h1>
						<p class="text-sm text-ink-secondary">
							Double-check the link with the sender. Transfers vanish permanently once expired or
							burned.
						</p>
						<div class="pt-1">
							<a class="ff-btn ff-btn-primary" href={resolve('/')}>Go to Cargo Bay</a>
						</div>
					</div>
				{:else if downloader.phase === 'tampered'}
					<div class="flex flex-col gap-4" data-testid="state-tampered">
						<div class="ff-alert ff-alert-crimson" role="alert">
							<Icon name="warning" size="sm" />
							<div>
								<strong>Tampered or corrupted ciphertext detected.</strong>
								<p class="mt-1">
									{downloader.errorMessage ??
										'AES-256-GCM authentication or SHA-256 verification failed. The download was aborted cleanly before saving.'}
								</p>
							</div>
						</div>
						<div class="flex flex-wrap gap-3">
							<button
								type="button"
								class="ff-btn ff-btn-secondary"
								onclick={() => void downloader.retryLoad()}
							>
								Retry verification
							</button>
							<a class="ff-btn ff-btn-ghost" href={resolve('/')}>Send a file</a>
						</div>
					</div>
				{:else if downloader.phase === 'network_error'}
					<div class="flex flex-col gap-4" data-testid="state-network-error">
						<div class="ff-alert ff-alert-amber" role="alert">
							<Icon name="warning" size="sm" />
							<div>
								<strong>Connection interrupted.</strong>
								<p class="mt-1">{downloader.errorMessage ?? 'Unable to complete the request.'}</p>
							</div>
						</div>
						<div class="flex flex-wrap gap-3">
							<button
								type="button"
								class="ff-btn ff-btn-primary"
								onclick={() => void downloader.retryLoad()}
							>
								Retry
							</button>
						</div>
					</div>
				{:else if downloader.manifest && downloader.meta}
					<div class="flex flex-col gap-2.5">
						<div class="flex flex-wrap items-center gap-2">
							{#if isExhausted}
								<span class="ff-tag ff-tag-crimson" data-testid="burned-after-download-badge">
									<Icon name="burn" size="sm" />
									<span>Burned after download</span>
								</span>
							{:else if !isFinalDownload && downloader.meta.downloadsRemaining !== null}
								<span class="ff-tag ff-tag-neutral">
									{downloader.meta.downloadsRemaining} downloads remaining
								</span>
							{:else if !isFinalDownload}
								<span class="ff-tag ff-tag-ok">Unlimited downloads</span>
							{/if}
							{#if downloader.meta.requiresPassphrase}
								<span class="ff-tag ff-tag-neutral">
									<Icon name="key" size="sm" />
									<span>Passphrase unlocked</span>
								</span>
							{/if}
						</div>

						<h1 class="break-words text-2xl font-semibold tracking-tight text-ink">
							{singleFile ? singleFile.path : `${downloader.manifest.files.length} encrypted files`}
						</h1>
						<p class="font-mono text-xs text-ink-muted">
							{formatBytes(downloader.manifest.totalSize)} · {downloader.meta.chunkCount}
							{downloader.meta.chunkCount === 1 ? 'chunk' : 'chunks'} · Tap the AES-256-GCM badge above
							for the 4-word safety code
						</p>
					</div>

					{#if downloader.manifest.note}
						<div
							class="rounded-lg border border-border border-l-2 border-l-teal bg-surface-raised p-4"
							data-testid="decrypted-note"
						>
							<p class="ff-lcd-label mb-1">Encrypted sender note</p>
							<p class="whitespace-pre-wrap text-sm text-ink">{downloader.manifest.note}</p>
						</div>
					{/if}

					{#if downloader.phase === 'downloading'}
						<div class="flex flex-col gap-3 rounded-xl border border-border bg-surface-raised p-4">
							<div class="flex items-center justify-between gap-2">
								<span class="min-w-0 truncate font-mono text-xs font-semibold text-ink">
									Decrypting {downloader.downloadTargetLabel}…
								</span>
								<span
									class="min-w-[4ch] shrink-0 text-right font-mono text-xs font-semibold text-teal"
								>
									{downloader.downloadProgressPercent}%
								</span>
							</div>
							<progress
								class="ff-meter"
								value={downloader.downloadProgressPercent}
								max="100"
								aria-label="Decryption and download progress"
							></progress>
							<div
								class="grid grid-cols-3 divide-x divide-border overflow-hidden rounded-lg border border-border bg-well"
							>
								<div class="flex flex-col gap-0.5 overflow-hidden px-3 py-2">
									<span class="ff-lcd-label">Decrypted</span>
									<span class="ff-lcd-value truncate text-xs">
										{formatBytes(downloader.downloadedBytes)}
									</span>
								</div>
								<div class="flex flex-col gap-0.5 overflow-hidden px-3 py-2">
									<span class="ff-lcd-label">Chunks</span>
									<span class="ff-lcd-value truncate text-xs">
										{downloader.completedChunks} / {downloader.activeTotalChunks}
									</span>
								</div>
								<div class="flex flex-col gap-0.5 overflow-hidden px-3 py-2">
									<span class="ff-lcd-label">Speed</span>
									<span class="ff-lcd-value truncate text-xs">
										{formatSpeed(downloader.bytesPerSecond)}
									</span>
								</div>
							</div>
							<div>
								<button
									type="button"
									class="ff-btn ff-btn-ghost text-sm"
									onclick={() => downloader.cancelDownload()}
								>
									Cancel download
								</button>
							</div>
						</div>
					{:else if downloader.phase === 'downloaded'}
						<div
							class="ff-alert ff-alert-teal"
							role="status"
							data-testid="download-complete-banner"
						>
							<Icon name="check" size="sm" />
							<div>
								<strong>
									Download decrypted &amp; verified ({downloader.downloadTargetLabel}).
								</strong>
								<p class="mt-0.5 text-xs">
									Sink: {strategyLabel(downloader.lastStrategy)}.
									{#if downloader.burnedAfterDownload}
										All encrypted chunks have now been permanently burned on the server.
									{/if}
								</p>
							</div>
						</div>
					{/if}

					{#if !isExhausted}
						<div class="flex flex-wrap items-center justify-between gap-3 pt-1">
							<div class="flex flex-wrap items-center gap-3">
								<button
									type="button"
									class="ff-btn ff-btn-primary"
									disabled={downloader.phase === 'downloading'}
									onclick={() => void downloader.downloadPrimary()}
								>
									<Icon name="download" size="sm" />
									<span>{isMultiFile ? 'Download all (ZIP)' : 'Decrypt & Download'}</span>
								</button>

								{#if singleFile && singleFilePreviewKind}
									<button
										type="button"
										class="ff-btn ff-btn-secondary"
										disabled={downloader.phase === 'downloading' ||
											downloader.busyPreviewPath !== null}
										onclick={() => handleOpenPreview(singleFile)}
									>
										<span>
											{downloader.busyPreviewPath === singleFile.path
												? 'Decrypting preview…'
												: 'Preview safely'}
										</span>
									</button>
								{/if}
							</div>
							<span class="font-mono text-xs text-ink-muted">Streams to disk · O(1) RAM</span>
						</div>
					{/if}

					{#if isMultiFile}
						<div class="flex flex-col gap-2 border-t border-border pt-4">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<h2 class="text-sm font-semibold text-ink">Files in this bundle</h2>
								<span class="font-mono text-xs text-ink-muted">
									Single-file buttons use random-access range decryption
								</span>
							</div>
							<FileTreeNodes
								nodes={fileTree}
								disabled={downloader.phase === 'downloading' || isExhausted}
								busyPreviewPath={downloader.busyPreviewPath}
								onDownloadFile={(file) => void downloader.downloadSingleFile(file)}
								onPreviewFile={(file) => handleOpenPreview(file)}
							/>
						</div>
					{/if}
				{/if}
			</div>
		</main>
	</div>

	<footer class="border-t border-border">
		<div
			class="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-5 font-mono text-xs text-ink-muted sm:px-8"
		>
			<p>Container v1 · Zero plaintext on server · Referrer-Policy: no-referrer</p>
			<p>fileferry.app</p>
		</div>
	</footer>
</div>

<dialog
	bind:this={telemetryDialogEl}
	class="ff-dialog"
	aria-label="Encryption verification and telemetry"
	onclick={(e) => handleDialogBackdropClick(e, closeTelemetrySheet)}
	onclose={restoreTelemetryFocus}
>
	<div class="flex flex-col gap-4 p-5 sm:p-6">
		<div class="flex items-center justify-between gap-3 border-b border-border pb-3">
			<div class="flex items-center gap-2">
				<span class="text-teal"><Icon name="shield" size="sm" /></span>
				<h2 class="text-base font-semibold text-ink">Verification &amp; telemetry</h2>
			</div>
			<button
				type="button"
				class="ff-btn ff-btn-ghost min-h-8 px-2.5 py-1 text-xs"
				onclick={closeTelemetrySheet}
			>
				Close
			</button>
		</div>

		<div class="flex flex-col gap-1.5">
			<span class="ff-lcd-label">4-word BIP-39 safety code</span>
			<div
				class="ff-lcd text-center font-semibold tracking-wide"
				data-testid="recipient-verify-code"
			>
				{downloader.verifyWords.join(' · ')}
			</div>
			<p class="text-xs text-ink-secondary">
				Match these four words with the sender out of band to confirm link and key authenticity.
			</p>
		</div>

		{#if downloader.meta && downloader.manifest}
			<dl class="grid grid-cols-2 gap-3 text-xs">
				<div class="rounded-lg border border-border bg-well p-3">
					<dt class="ff-lcd-label">Cipher suite</dt>
					<dd class="mt-1 font-mono text-ink">AES-256-GCM · HKDF-SHA-256</dd>
				</div>
				<div class="rounded-lg border border-border bg-well p-3">
					<dt class="ff-lcd-label">Transfer ID</dt>
					<dd class="mt-1 truncate font-mono text-ink">{transferId}</dd>
				</div>
				<div class="rounded-lg border border-border bg-well p-3">
					<dt class="ff-lcd-label">Chunks &amp; size</dt>
					<dd class="mt-1 font-mono text-ink">
						{downloader.meta.chunkCount} × {formatBytes(downloader.meta.chunkSize)} ·
						{formatBytes(downloader.manifest.totalSize)}
					</dd>
				</div>
				<div class="rounded-lg border border-border bg-well p-3">
					<dt class="ff-lcd-label">Storage mode</dt>
					<dd class="mt-1 font-mono text-ink">
						{downloader.meta.storageMode === 'direct' ? 'Direct presigned S3/R2' : 'Proxied stream'}
					</dd>
				</div>
			</dl>
		{/if}
	</div>
</dialog>

<dialog
	bind:this={previewDialogEl}
	class="ff-dialog"
	aria-label="Safe decrypted file preview"
	onclick={(e) => handleDialogBackdropClick(e, handleClosePreview)}
	onclose={handleClosePreview}
>
	{#if downloader.activePreview}
		<div class="flex flex-col gap-4 p-5 sm:p-6">
			<div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
				<div class="min-w-0">
					<h2 class="truncate font-mono text-sm font-semibold text-ink">
						{downloader.activePreview.file.path}
					</h2>
					<p class="font-mono text-xs text-ink-muted">
						Safe sandboxed preview · {formatBytes(downloader.activePreview.file.size)} · SHA-256 verified
					</p>
				</div>
				<div class="flex items-center gap-2">
					<button
						type="button"
						class="ff-btn ff-btn-primary min-h-8 px-3 py-1 text-xs"
						onclick={() => downloader.saveActivePreview()}
					>
						<Icon name="download" size="sm" />
						<span>Save file</span>
					</button>
					<button
						type="button"
						class="ff-btn ff-btn-ghost min-h-8 px-2.5 py-1 text-xs"
						onclick={handleClosePreview}
					>
						Close
					</button>
				</div>
			</div>

			{#if downloader.activePreview.kind === 'image' && downloader.activePreview.objectUrl}
				<img
					class="ff-preview-img"
					src={downloader.activePreview.objectUrl}
					alt={`Decrypted preview of ${downloader.activePreview.file.path}`}
					data-testid="safe-preview-image"
				/>
			{:else if downloader.activePreview.kind === 'text' && downloader.activePreview.text !== null}
				<pre class="ff-preview-text" data-testid="safe-preview-text">{downloader.activePreview
						.text}</pre>
			{/if}
		</div>
	{/if}
</dialog>
