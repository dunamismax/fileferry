<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import RecentTransfers from '#lib/components/RecentTransfers.svelte';
	import ShareCard from '#lib/components/ShareCard.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { MAX_NOTE_LENGTH } from '#lib/crypto/manifest.js';
	import { FOOTER_NAV_PAGES, HEADER_NAV_PAGES, PAGES } from '#lib/site/pages.js';
	import { SITE_NAME } from '#lib/site/policies.js';
	import {
		evaluatePassphraseStrength,
		filesFromInputList,
		formatBytes,
		formatDuration,
		formatRetentionLabel,
		formatSpeed,
		glyphForFile,
		readDroppedTransfer
	} from '#lib/transfer/format.js';
	import {
		clearLocalHistory,
		loadLocalHistory,
		type LocalTransferRecord,
		markLocalTransferBurned,
		recordLocalTransfer
	} from '#lib/transfer/history.js';
	import { TransferUploader } from '#lib/transfer/uploader.svelte.js';

	const uploader = new TransferUploader();

	let dragDepth = $state(0);
	let showPassphrase = $state(false);
	let liveAnnouncement = $state('');
	let localHistory = $state<LocalTransferRecord[]>([]);
	let lastRecordedTransferId = $state<string | null>(null);
	let fileInputEl = $state<HTMLInputElement | null>(null);
	let folderInputEl = $state<HTMLInputElement | null>(null);

	const isDragging = $derived(dragDepth > 0);
	const isTransferActive = $derived(
		uploader.phase === 'preparing' ||
			uploader.phase === 'uploading' ||
			uploader.phase === 'paused' ||
			uploader.phase === 'finalizing'
	);
	const isIdleBay = $derived(
		uploader.entries.length === 0 && !isTransferActive && uploader.phase !== 'complete'
	);

	interface RetentionOption {
		seconds: number;
		label: string;
		proOnly: boolean;
	}

	const retentionOptions = $derived.by<RetentionOption[]>(() => {
		const freeMax = uploader.config.free.maxRetentionSeconds;
		const freeSet = new Set(uploader.config.free.allowedRetentionSeconds);
		const baseList =
			uploader.config.free.allowedRetentionSeconds.length > 0
				? [...uploader.config.free.allowedRetentionSeconds]
				: [3600, 24 * 3600, 72 * 3600];
		const proList = uploader.config.pro?.allowedRetentionSeconds ?? [];
		const merged = Array.from(new Set([...baseList, ...proList])).sort((a, b) => a - b);
		return merged.map((seconds) => ({
			seconds,
			label: formatRetentionLabel(seconds),
			proOnly: seconds > freeMax || (!freeSet.has(seconds) && seconds > freeMax)
		}));
	});

	interface DownloadOption {
		value: number | null;
		label: string;
		proOnly: boolean;
	}

	const downloadOptions = $derived.by<DownloadOption[]>(() => {
		const freeMax = uploader.config.free.maxDownloads;
		const numeric = [1, 3, 5, 10].filter((n) => freeMax === null || n <= freeMax);
		const opts: DownloadOption[] = numeric.map((n) => ({
			value: n,
			label: n === 1 ? 'Burn after 1' : `${n}`,
			proOnly: false
		}));
		if (freeMax === null) {
			opts.push({ value: null, label: 'Unlimited', proOnly: false });
		} else if (uploader.config.pro !== null) {
			opts.push({ value: null, label: 'Unlimited', proOnly: true });
		}
		return opts;
	});

	const passphraseStrength = $derived(evaluatePassphraseStrength(uploader.passphrase));
	const strengthSegments = $derived.by(() =>
		Array.from({ length: 10 }, (_, idx) => ({
			index: idx,
			filled: idx < passphraseStrength.segments,
			warn: passphraseStrength.level === 'weak' && idx < passphraseStrength.segments
		}))
	);

	onMount(() => {
		localHistory = loadLocalHistory();
		void uploader.loadConfig();
	});

	$effect(() => {
		const done = uploader.completed;
		if (done && done.transferId !== lastRecordedTransferId) {
			lastRecordedTransferId = done.transferId;
			localHistory = recordLocalTransfer({
				transferId: done.transferId,
				ownerToken: done.ownerToken,
				label: done.primaryFilename,
				totalSize: done.totalSize,
				fileCount: done.fileCount,
				maxDownloads: done.maxDownloads,
				expiresAt: done.expiresAt,
				createdAt: done.createdAt,
				requiresPassphrase: done.requiresPassphrase
			});
		}
	});

	function handleLocalBurned(transferId: string): void {
		localHistory = markLocalTransferBurned(transferId);
	}

	function handleClearHistory(): void {
		localHistory = clearLocalHistory();
	}

	$effect(() => {
		switch (uploader.phase) {
			case 'preparing':
				liveAnnouncement = 'Encrypting: preparing zero-knowledge encryption keys.';
				break;
			case 'uploading':
				liveAnnouncement = 'Uploading: encrypting and uploading chunks.';
				break;
			case 'paused':
				liveAnnouncement = 'Upload paused.';
				break;
			case 'finalizing':
				liveAnnouncement = 'Encrypting manifest and sealing vault.';
				break;
			case 'complete':
				liveAnnouncement = 'Ready: encrypted transfer ready to share.';
				break;
			case 'error':
				liveAnnouncement = uploader.errorMessage ?? 'Upload error.';
				break;
		}
	});

	function handleFileInputChange(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		if (input.files && input.files.length > 0) {
			uploader.addFiles(filesFromInputList(input.files));
		}
		input.value = '';
	}

	function hasDraggedFiles(event: DragEvent): boolean {
		const types = event.dataTransfer?.types;
		if (!types) return false;
		for (let i = 0; i < types.length; i += 1) {
			if (types[i] === 'Files') return true;
		}
		return false;
	}

	function handleWindowDragEnter(event: DragEvent): void {
		if (isTransferActive || uploader.phase === 'complete') return;
		if (!hasDraggedFiles(event)) return;
		event.preventDefault();
		dragDepth += 1;
	}

	function handleWindowDragOver(event: DragEvent): void {
		if (isTransferActive || uploader.phase === 'complete') return;
		if (!hasDraggedFiles(event)) return;
		event.preventDefault();
		if (event.dataTransfer) {
			event.dataTransfer.dropEffect = 'copy';
		}
	}

	function handleWindowDragLeave(event: DragEvent): void {
		if (dragDepth <= 0) return;
		event.preventDefault();
		dragDepth = Math.max(0, dragDepth - 1);
	}

	async function handleWindowDrop(event: DragEvent): Promise<void> {
		dragDepth = 0;
		if (isTransferActive || uploader.phase === 'complete') return;
		if (!hasDraggedFiles(event)) return;
		event.preventDefault();
		const dropped = await readDroppedTransfer(event.dataTransfer);
		if (dropped.length > 0) {
			uploader.addFiles(dropped);
		}
	}

	function handleWindowPaste(event: ClipboardEvent): void {
		if (isTransferActive || uploader.phase === 'complete') return;
		const dt = event.clipboardData;
		if (!dt || !dt.files || dt.files.length === 0) return;
		event.preventDefault();
		uploader.addFiles(filesFromInputList(dt.files));
	}

	function handleSubmit(event: SubmitEvent): void {
		event.preventDefault();
		void uploader.start();
	}
</script>

<svelte:window
	ondragenter={handleWindowDragEnter}
	ondragover={handleWindowDragOver}
	ondragleave={handleWindowDragLeave}
	ondrop={handleWindowDrop}
	onpaste={handleWindowPaste}
/>

<svelte:head>
	<title>{PAGES.home.title}</title>
	<meta name="description" content={PAGES.home.description} />
	<link rel="canonical" href={PAGES.home.canonical} />
	<meta property="og:title" content={PAGES.home.ogTitle} />
	<meta property="og:description" content={PAGES.home.ogDescription} />
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content={SITE_NAME} />
	<meta property="og:url" content={PAGES.home.canonical} />
	<meta name="twitter:card" content="summary" />
	<meta name="twitter:title" content={PAGES.home.ogTitle} />
	<meta name="twitter:description" content={PAGES.home.ogDescription} />
</svelte:head>

{#if isDragging}
	<div class="ff-drop-overlay" role="presentation">
		<div class="ff-drop-overlay-frame">
			<span class="ff-bay-icon">
				<Icon name="upload" size="md" />
			</span>
			<p class="text-xl font-semibold tracking-tight text-ink">
				Drop files or folders into the Cargo Bay
			</p>
			<p class="text-sm text-ink-secondary">
				Encrypted locally with AES-256-GCM before a single byte leaves your browser.
			</p>
		</div>
	</div>
{/if}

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
					<a href={resolve(item.path)} class="ff-nav-link">
						{item.navLabel}
					</a>
				{/each}
			</div>

			<ThemeToggle compact />
		</nav>
	</header>

	<main
		id="main-content"
		tabindex="-1"
		class="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center gap-7 px-4 py-8 sm:px-6 sm:py-12"
	>
		{#if isIdleBay}
			<div class="flex flex-col items-center gap-3 text-center">
				<span class="ff-eyebrow">
					<span class="ff-live-dot" aria-hidden="true"></span>
					<span>AES-256-GCM · Browser-Only #k= Key</span>
				</span>
				<h1
					class="max-w-2xl text-3xl font-semibold tracking-tight text-balance text-ink sm:text-4xl"
				>
					{PAGES.home.heading}
				</h1>
				<p class="max-w-lg text-sm leading-relaxed text-ink-secondary sm:text-base">
					Zero sign-up, atomic burn-after-download, and constant-memory streaming up to
					{formatBytes(uploader.maxAllowedBytes)} free.
				</p>
			</div>
		{/if}

		<div class="sr-only" role="status" aria-live="polite" data-testid="upload-live-region">
			{liveAnnouncement}
		</div>

		<input
			bind:this={fileInputEl}
			type="file"
			multiple
			class="ff-sr-input"
			aria-label="Choose files to encrypt"
			onchange={handleFileInputChange}
		/>
		<input
			bind:this={folderInputEl}
			type="file"
			multiple
			webkitdirectory
			class="ff-sr-input"
			aria-label="Choose a folder to encrypt"
			onchange={handleFileInputChange}
		/>

		{#if uploader.phase === 'complete' && uploader.completed}
			<ShareCard
				transfer={uploader.completed}
				onBurned={handleLocalBurned}
				onReset={() => uploader.reset()}
			/>
		{:else if isTransferActive}
			<section class="ff-vault-frame" aria-label="Active encrypted upload">
				<h1 class="sr-only">Active encrypted upload</h1>
				<div
					class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6"
				>
					<div class="flex flex-wrap items-center gap-2">
						<span class="ff-tag ff-tag-teal">
							<Icon name="vault-lock" size="sm" />
							<span>AES-256-GCM · Streaming</span>
						</span>
						{#if uploader.phase === 'paused'}
							<span class="ff-tag ff-tag-amber">Paused</span>
						{/if}
					</div>
					<span
						class="min-w-[4ch] text-right font-mono text-xl font-semibold text-ink"
						data-testid="upload-percent"
					>
						{uploader.progressPercent}%
					</span>
				</div>

				<div class="flex flex-col gap-5 p-5 sm:p-6">
					<div class="flex flex-col gap-2">
						<div class="flex items-center justify-between gap-3 text-xs">
							<p class="min-h-[1.25rem] truncate font-medium text-ink-secondary">
								{uploader.statusDetail}
							</p>
							<span class="hidden shrink-0 font-mono text-ink-muted sm:inline">
								Zero plaintext sent
							</span>
						</div>
						<progress
							class="ff-meter"
							value={uploader.progressPercent}
							max="100"
							aria-label="Encrypted upload progress"
						></progress>
					</div>

					<div
						class="grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-lg border border-border bg-well sm:grid-cols-4 sm:divide-y-0"
						aria-label="Upload telemetry"
					>
						<div class="flex flex-col gap-1 overflow-hidden px-3.5 py-3">
							<span class="ff-lcd-label">Transferred</span>
							<span class="ff-lcd-value truncate text-xs sm:text-sm">
								{formatBytes(uploader.uploadedBytes)} / {formatBytes(uploader.totalBytes)}
							</span>
						</div>
						<div class="flex flex-col gap-1 overflow-hidden px-3.5 py-3">
							<span class="ff-lcd-label">Chunks</span>
							<span class="ff-lcd-value truncate text-xs sm:text-sm" data-testid="upload-chunks">
								Chunk {uploader.completedChunks} / {uploader.totalChunks}
							</span>
						</div>
						<div class="flex flex-col gap-1 overflow-hidden px-3.5 py-3">
							<span class="ff-lcd-label">Throughput</span>
							<span class="ff-lcd-value truncate text-xs sm:text-sm">
								{formatSpeed(uploader.bytesPerSecond)}
							</span>
						</div>
						<div class="flex flex-col gap-1 overflow-hidden px-3.5 py-3">
							<span class="ff-lcd-label">ETA</span>
							<span class="ff-lcd-value truncate text-xs sm:text-sm">
								{uploader.etaSeconds !== null ? formatDuration(uploader.etaSeconds) : '—'}
							</span>
						</div>
					</div>

					<div class="flex flex-wrap items-center gap-3">
						{#if uploader.phase === 'paused'}
							<button
								type="button"
								class="ff-btn ff-btn-primary"
								onclick={() => void uploader.resume()}
							>
								Resume upload
							</button>
						{:else}
							<button
								type="button"
								class="ff-btn ff-btn-secondary"
								disabled={uploader.phase !== 'uploading'}
								onclick={() => uploader.pause()}
							>
								Pause upload
							</button>
						{/if}
						<button
							type="button"
							class="ff-btn ff-btn-danger"
							disabled={uploader.phase === 'finalizing'}
							onclick={() => void uploader.cancel()}
						>
							Cancel &amp; wipe
						</button>
					</div>
				</div>
			</section>
		{:else}
			<form class="flex flex-col gap-4" onsubmit={handleSubmit}>
				{#if uploader.entries.length === 0}
					<div class="ff-vault-frame">
						<div
							class="ff-bay"
							data-dragging={isDragging ? 'true' : 'false'}
							data-state={uploader.errorMessage ? 'error' : 'idle'}
							aria-label="Encrypted Cargo Bay"
						>
							<span class="ff-bay-icon">
								<Icon name="vault-lock" size="md" />
							</span>
							<div class="flex flex-col gap-1">
								<p class="text-base font-semibold text-ink sm:text-lg">
									Drop files or a folder to encrypt
								</p>
								<p class="max-w-md font-mono text-xs text-ink-muted">
									Up to {formatBytes(uploader.maxAllowedBytes)} per transfer · Paste with Ctrl/Cmd+V
								</p>
							</div>
							<div class="flex flex-wrap justify-center gap-2.5 pt-1">
								<button
									type="button"
									class="ff-btn ff-btn-primary"
									onclick={() => fileInputEl?.click()}
								>
									<Icon name="upload" size="sm" />
									<span>Choose files</span>
								</button>
								<button
									type="button"
									class="ff-btn ff-btn-secondary"
									onclick={() => folderInputEl?.click()}
								>
									<Icon name="folder" size="sm" />
									<span>Choose folder</span>
								</button>
							</div>
						</div>

						<!-- Docked policy bar visible immediately before dropping -->
						<div class="ff-policy-dock flex flex-wrap items-center justify-between gap-3">
							<div class="flex flex-wrap items-center gap-x-4 gap-y-2.5">
								<fieldset class="flex flex-wrap items-center gap-2">
									<legend class="sr-only">Expires in</legend>
									<span class="ff-lcd-label" aria-hidden="true">Expires</span>
									<div class="ff-seg-track" role="group" aria-label="Retention duration">
										{#each retentionOptions as opt (opt.seconds)}
											<button
												type="button"
												class="ff-pill"
												aria-pressed={uploader.retentionSeconds === opt.seconds}
												disabled={opt.proOnly}
												onclick={() => {
													uploader.retentionSeconds = opt.seconds;
												}}
											>
												<span>{opt.label}</span>
												{#if opt.proOnly}
													<span class="text-amber">Pro</span>
												{/if}
											</button>
										{/each}
									</div>
								</fieldset>

								<fieldset class="flex flex-wrap items-center gap-2">
									<legend class="sr-only">Downloads</legend>
									<span class="ff-lcd-label" aria-hidden="true">Limit</span>
									<div class="ff-seg-track" role="group" aria-label="Download limit">
										{#each downloadOptions as opt (opt.label)}
											<button
												type="button"
												class="ff-pill"
												data-burn={opt.value === 1 ? 'true' : undefined}
												aria-pressed={uploader.maxDownloads === opt.value}
												disabled={opt.proOnly}
												onclick={() => {
													uploader.maxDownloads = opt.value;
												}}
											>
												<span>{opt.label}</span>
												{#if opt.proOnly}
													<span class="text-amber">Pro</span>
												{/if}
											</button>
										{/each}
									</div>
								</fieldset>
							</div>

							<button
								type="button"
								class="ff-btn ff-btn-secondary min-h-9 px-3 py-1.5 font-mono text-xs"
								aria-pressed={uploader.usePassphrase}
								onclick={() => {
									uploader.usePassphrase = !uploader.usePassphrase;
								}}
							>
								<Icon name="key" size="sm" />
								<span>Passphrase: {uploader.usePassphrase ? 'On' : 'Off'}</span>
							</button>
						</div>
					</div>
				{:else}
					<div class="ff-vault-frame">
						<div
							class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6"
						>
							<div class="flex flex-col gap-0.5">
								<span class="ff-lcd-label">Cargo Bay · Ready to seal</span>
								<h1 class="text-lg font-semibold tracking-tight text-ink sm:text-xl">
									Staged cargo ({uploader.entries.length}
									{uploader.entries.length === 1 ? 'file' : 'files'})
								</h1>
								<p class="font-mono text-xs text-ink-muted">
									{formatBytes(uploader.totalStagedBytes)} / {formatBytes(uploader.maxAllowedBytes)}
									limit
								</p>
							</div>
							<div class="flex flex-wrap items-center gap-2">
								<button
									type="button"
									class="ff-btn ff-btn-secondary min-h-9 px-3 py-1.5 text-xs"
									onclick={() => fileInputEl?.click()}
								>
									Add files
								</button>
								<button
									type="button"
									class="ff-btn ff-btn-ghost min-h-9 px-3 py-1.5 text-xs"
									onclick={() => folderInputEl?.click()}
								>
									Add folder
								</button>
								<button
									type="button"
									class="ff-btn ff-btn-ghost min-h-9 px-3 py-1.5 text-xs"
									onclick={() => uploader.clearFiles()}
								>
									Clear
								</button>
							</div>
						</div>

						<ul
							class="max-h-60 divide-y divide-border overflow-y-auto bg-well"
							aria-label="Staged files"
						>
							{#each uploader.entries as entry (entry.id)}
								<li class="flex items-center justify-between gap-3 px-5 py-3 sm:px-6">
									<div class="flex min-w-0 items-center gap-2.5">
										<span class="shrink-0 text-ink-muted">
											<Icon name={glyphForFile(entry.path, entry.mime)} size="sm" />
										</span>
										<span class="truncate font-mono text-xs text-ink sm:text-sm" title={entry.path}>
											{entry.path}
										</span>
									</div>
									<div class="flex shrink-0 items-center gap-3">
										<span class="font-mono text-xs text-ink-muted">{formatBytes(entry.size)}</span>
										<button
											type="button"
											class="ff-btn ff-btn-ghost min-h-8 px-2 py-1 text-xs"
											aria-label={`Remove ${entry.path}`}
											onclick={() => uploader.removeFile(entry.id)}
										>
											Remove
										</button>
									</div>
								</li>
							{/each}
						</ul>

						{#if uploader.isOverSizeLimit || uploader.errorMessage}
							<div class="flex flex-col gap-3 border-t border-border px-5 py-4 sm:px-6">
								{#if uploader.isOverSizeLimit}
									<div class="ff-alert ff-alert-crimson" role="alert">
										<Icon name="warning" size="sm" />
										<div>
											<strong>Transfer exceeds tier limit.</strong> Selected files total
											{formatBytes(uploader.totalStagedBytes)}, above the
											{formatBytes(uploader.maxAllowedBytes)} limit. Remove files to continue.
										</div>
									</div>
								{/if}

								{#if uploader.errorMessage}
									<div class="ff-alert ff-alert-crimson" role="alert">
										<Icon name="warning" size="sm" />
										<span>{uploader.errorMessage}</span>
									</div>
								{/if}
							</div>
						{/if}

						<div class="flex flex-col gap-4 border-t border-border px-5 py-4 sm:px-6">
							<div class="flex flex-col gap-1.5">
								<label class="ff-field-label" for="ff-sender-note">
									Encrypted sender note <span class="font-normal text-ink-muted">(optional)</span>
								</label>
								<textarea
									id="ff-sender-note"
									rows="2"
									maxlength={MAX_NOTE_LENGTH}
									class="ff-field resize-y"
									placeholder="Add context for the recipient — encrypted inside the manifest"
									bind:value={uploader.note}></textarea>
							</div>

							<label class="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
								<input
									type="checkbox"
									class="h-4 w-4 accent-teal"
									bind:checked={uploader.usePassphrase}
								/>
								<span>Require an extra passphrase (PBKDF2-SHA-256 · 600,000 iterations)</span>
							</label>

							{#if uploader.usePassphrase}
								<div
									class="flex flex-col gap-2 rounded-lg border border-border bg-surface-raised p-4"
								>
									<label class="ff-field-label" for="ff-upload-passphrase">
										Transfer passphrase
									</label>
									<div class="flex flex-wrap items-center gap-2 sm:flex-nowrap">
										<input
											id="ff-upload-passphrase"
											type={showPassphrase ? 'text' : 'password'}
											class="ff-field flex-1"
											autocomplete="new-password"
											placeholder="Share over a separate channel (e.g. Signal or voice)"
											bind:value={uploader.passphrase}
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
									<div class="flex flex-col gap-1.5">
										<div class="ff-meter-segments" aria-hidden="true">
											{#each strengthSegments as seg (seg.index)}
												<div
													class="ff-meter-segment"
													data-filled={seg.filled ? 'true' : 'false'}
													data-warn={seg.warn ? 'true' : 'false'}
												></div>
											{/each}
										</div>
										<p class="font-mono text-xs text-ink-muted">{passphraseStrength.label}</p>
									</div>
								</div>
							{/if}
						</div>

						<div class="ff-policy-dock grid gap-4 sm:grid-cols-2">
							<fieldset class="flex flex-col gap-1.5">
								<legend class="ff-lcd-label">Expires in</legend>
								<div class="ff-seg-track w-fit" role="group" aria-label="Retention duration">
									{#each retentionOptions as opt (opt.seconds)}
										<button
											type="button"
											class="ff-pill"
											aria-pressed={uploader.retentionSeconds === opt.seconds}
											disabled={opt.proOnly}
											onclick={() => {
												uploader.retentionSeconds = opt.seconds;
											}}
										>
											<span>{opt.label}</span>
											{#if opt.proOnly}
												<span class="text-amber">Pro</span>
											{/if}
										</button>
									{/each}
								</div>
							</fieldset>

							<fieldset class="flex flex-col gap-1.5">
								<legend class="ff-lcd-label">Downloads</legend>
								<div class="ff-seg-track w-fit" role="group" aria-label="Download limit">
									{#each downloadOptions as opt (opt.label)}
										<button
											type="button"
											class="ff-pill"
											data-burn={opt.value === 1 ? 'true' : undefined}
											aria-pressed={uploader.maxDownloads === opt.value}
											disabled={opt.proOnly}
											onclick={() => {
												uploader.maxDownloads = opt.value;
											}}
										>
											<span>{opt.label}</span>
											{#if opt.proOnly}
												<span class="text-amber">Pro</span>
											{/if}
										</button>
									{/each}
								</div>
							</fieldset>
						</div>

						<div
							class="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-5 py-4 sm:px-6"
						>
							<p class="flex items-center gap-2 font-mono text-xs text-ink-muted">
								<span class="text-teal"><Icon name="shield" size="sm" /></span>
								<span>Zero plaintext leaves this browser · Key stays in #k=</span>
							</p>
							<button type="submit" class="ff-btn ff-btn-primary" disabled={!uploader.canStart}>
								<Icon name="vault-lock" size="sm" />
								<span>Encrypt &amp; Upload</span>
							</button>
						</div>
					</div>
				{/if}

				{#if uploader.entries.length === 0 && uploader.errorMessage}
					<div class="ff-alert ff-alert-crimson" role="alert">
						<Icon name="warning" size="sm" />
						<span>{uploader.errorMessage}</span>
					</div>
				{/if}
			</form>
		{/if}

		{#if isIdleBay}
			<section
				aria-label="Zero-knowledge architecture guarantees"
				class="grid gap-5 pt-1 text-xs sm:grid-cols-3 sm:gap-6"
			>
				<div class="border-t border-border pt-3.5">
					<p class="font-mono text-xs text-ink-muted">01 · ZERO-KNOWLEDGE</p>
					<h2 class="mt-1 text-sm font-semibold text-ink">Key never leaves the URL</h2>
					<p class="mt-1 leading-relaxed text-ink-secondary">
						A 256-bit secret stays strictly in <code class="font-mono">#k=</code> and encrypts filenames,
						paths, and bytes locally.
					</p>
				</div>
				<div class="border-t border-border pt-3.5">
					<p class="font-mono text-xs text-ink-muted">02 · EPHEMERAL</p>
					<h2 class="mt-1 text-sm font-semibold text-ink">Atomic burn-after-1</h2>
					<p class="mt-1 leading-relaxed text-ink-secondary">
						Link previews never decrement counts. Encrypted chunks vanish immediately when claimed.
					</p>
				</div>
				<div class="border-t border-border pt-3.5">
					<p class="font-mono text-xs text-ink-muted">03 · VERIFIABLE</p>
					<h2 class="mt-1 text-sm font-semibold text-ink">MIT open source &amp; O(1) RAM</h2>
					<p class="mt-1 leading-relaxed text-ink-secondary">
						5 MiB STREAM chunks, zero access logs, and live SHA-256 bundle verification.
					</p>
				</div>
			</section>
		{/if}

		<RecentTransfers
			records={localHistory}
			onBurn={handleLocalBurned}
			onClear={handleClearHistory}
		/>
	</main>

	<footer class="border-t border-border">
		<div
			class="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-5 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-8"
		>
			<nav aria-label="Footer navigation" class="flex flex-wrap items-center gap-x-5 gap-y-2">
				{#each FOOTER_NAV_PAGES as item (item.key)}
					<a href={resolve(item.path)} class="font-medium text-ink-secondary hover:text-ink">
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
