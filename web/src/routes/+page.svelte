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
			<span class="ff-mark">
				<Icon name="upload" size="lg" />
			</span>
			<p class="text-xl font-semibold text-ink">Drop files or folders into the Cargo Bay</p>
			<p class="text-sm text-ink-secondary">
				Encrypted locally with AES-256-GCM before a single byte leaves your browser.
			</p>
		</div>
	</div>
{/if}

<a class="ff-skip-link" href="#main-content">Skip to main content</a>

<div
	class="mx-auto flex min-h-svh max-w-4xl flex-col justify-between gap-6 px-4 py-6 sm:px-6 sm:py-8"
>
	<header>
		<nav aria-label="Primary navigation" class="flex flex-wrap items-center justify-between gap-4">
			<div class="flex items-center gap-3">
				<span class="ff-mark">
					<Icon name="ferry" size="md" />
				</span>
				<div>
					<p class="font-mono text-sm font-semibold tracking-wider text-ink uppercase">FileFerry</p>
					<p class="font-mono text-xs text-ink-muted">Zero-knowledge cargo vault</p>
				</div>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				{#each HEADER_NAV_PAGES as item (item.key)}
					<a
						href={resolve(item.path)}
						class="ff-btn ff-btn-ghost hidden min-h-9 px-3 py-1.5 text-sm md:inline-flex"
					>
						{item.navLabel}
					</a>
				{/each}
				<ThemeToggle compact />
			</div>
		</nav>
	</header>

	<main id="main-content" tabindex="-1" class="flex flex-col gap-5">
		<div class="flex flex-col gap-2">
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
			<h1 class="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
				Zero-knowledge encrypted file transfer
			</h1>
			<p class="max-w-2xl text-sm text-ink-secondary sm:text-base">
				Drop files or folders below. Everything encrypts locally in 5 MiB chunks before upload, and
				the decryption key stays strictly in the URL fragment.
			</p>
		</div>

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
			<section class="ff-card flex flex-col gap-5 p-5 sm:p-6" aria-label="Active encrypted upload">
				<div class="flex flex-wrap items-center justify-between gap-3">
					<div class="flex flex-wrap items-center gap-2">
						<span class="ff-tag ff-tag-teal">
							<Icon name="vault-lock" size="sm" />
							<span>AES-256-GCM · Client-side</span>
						</span>
						{#if uploader.phase === 'paused'}
							<span class="ff-tag ff-tag-amber">Paused</span>
						{/if}
					</div>
					<span
						class="min-w-[4ch] text-right font-mono text-sm font-semibold text-ink"
						data-testid="upload-percent"
					>
						{uploader.progressPercent}%
					</span>
				</div>

				<div class="flex flex-col gap-2">
					<p class="min-h-[1.35rem] truncate text-sm font-medium text-ink">
						{uploader.statusDetail}
					</p>
					<progress
						class="ff-meter"
						value={uploader.progressPercent}
						max="100"
						aria-label="Encrypted upload progress"
					></progress>
				</div>

				<div class="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Upload telemetry">
					<div class="ff-lcd flex flex-col gap-1 overflow-hidden">
						<span class="ff-lcd-label">Transferred</span>
						<span class="ff-lcd-value truncate text-xs sm:text-sm">
							{formatBytes(uploader.uploadedBytes)} / {formatBytes(uploader.totalBytes)}
						</span>
					</div>
					<div class="ff-lcd flex flex-col gap-1 overflow-hidden">
						<span class="ff-lcd-label">Chunks</span>
						<span class="ff-lcd-value truncate text-xs sm:text-sm" data-testid="upload-chunks">
							Chunk {uploader.completedChunks} / {uploader.totalChunks}
						</span>
					</div>
					<div class="ff-lcd flex flex-col gap-1 overflow-hidden">
						<span class="ff-lcd-label">Speed</span>
						<span class="ff-lcd-value truncate text-xs sm:text-sm">
							{formatSpeed(uploader.bytesPerSecond)}
						</span>
					</div>
					<div class="ff-lcd flex flex-col gap-1 overflow-hidden">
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
			</section>
		{:else}
			<form class="flex flex-col gap-4" onsubmit={handleSubmit}>
				{#if uploader.entries.length === 0}
					<div
						class="ff-bay"
						data-dragging={isDragging ? 'true' : 'false'}
						data-state={uploader.errorMessage ? 'error' : 'idle'}
						aria-label="Encrypted Cargo Bay"
					>
						<span class="ff-mark">
							<Icon name="vault-lock" size="lg" />
						</span>
						<div class="flex flex-col gap-1">
							<p class="text-lg font-semibold text-ink">Drop files or a folder to encrypt</p>
							<p class="max-w-md text-sm text-ink-secondary">
								Zero sign-up · Up to {formatBytes(uploader.maxAllowedBytes)} per transfer · Paste from
								clipboard with Ctrl/Cmd+V
							</p>
						</div>
						<div class="flex flex-wrap justify-center gap-3">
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
						<div class="flex flex-wrap justify-center gap-2 pt-1">
							<span class="ff-tag ff-tag-neutral">5 MiB STREAM Chunks</span>
							<span class="ff-tag ff-tag-neutral">O(1) RAM Streaming</span>
							<span class="ff-tag ff-tag-neutral">Zero Plaintext Fallback</span>
						</div>
					</div>
				{:else}
					<div class="ff-card flex flex-col gap-5 p-5 sm:p-6">
						<div
							class="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4"
						>
							<div class="flex flex-col gap-0.5">
								<h2 class="text-base font-semibold text-ink">
									Staged cargo ({uploader.entries.length}
									{uploader.entries.length === 1 ? 'file' : 'files'})
								</h2>
								<p class="font-mono text-xs text-ink-muted">
									{formatBytes(uploader.totalStagedBytes)} / {formatBytes(uploader.maxAllowedBytes)}
									limit
								</p>
							</div>
							<div class="flex flex-wrap items-center gap-2">
								<button
									type="button"
									class="ff-btn ff-btn-secondary text-sm"
									onclick={() => fileInputEl?.click()}
								>
									Add files
								</button>
								<button
									type="button"
									class="ff-btn ff-btn-ghost text-sm"
									onclick={() => folderInputEl?.click()}
								>
									Add folder
								</button>
								<button
									type="button"
									class="ff-btn ff-btn-ghost text-sm"
									onclick={() => uploader.clearFiles()}
								>
									Clear
								</button>
							</div>
						</div>

						<ul class="flex max-h-60 flex-col gap-2 overflow-y-auto" aria-label="Staged files">
							{#each uploader.entries as entry (entry.id)}
								<li
									class="flex items-center justify-between gap-3 rounded-md border border-border bg-well px-3 py-2"
								>
									<div class="flex min-w-0 items-center gap-2.5">
										<span class="shrink-0 text-teal">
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

						<div class="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
							<fieldset class="flex flex-col gap-2">
								<legend class="ff-field-label">Expires in</legend>
								<div class="flex flex-wrap gap-2" role="group" aria-label="Retention duration">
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
												<span class="text-xs text-amber">Pro</span>
											{/if}
										</button>
									{/each}
								</div>
							</fieldset>

							<fieldset class="flex flex-col gap-2">
								<legend class="ff-field-label">Downloads</legend>
								<div class="flex flex-wrap gap-2" role="group" aria-label="Download limit">
									{#each downloadOptions as opt (opt.label)}
										<button
											type="button"
											class="ff-pill"
											aria-pressed={uploader.maxDownloads === opt.value}
											disabled={opt.proOnly}
											onclick={() => {
												uploader.maxDownloads = opt.value;
											}}
										>
											<span>{opt.label}</span>
											{#if opt.proOnly}
												<span class="text-xs text-amber">Pro</span>
											{/if}
										</button>
									{/each}
								</div>
							</fieldset>
						</div>

						<div class="flex flex-col gap-3 border-t border-border pt-4">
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
									class="flex flex-col gap-2 rounded-md border border-border bg-surface-raised p-3.5"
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
						</div>

						<div
							class="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"
						>
							<p class="font-mono text-xs text-ink-muted">
								Zero plaintext leaves this browser · Key lives strictly in #k=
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

		<RecentTransfers
			records={localHistory}
			onBurn={handleLocalBurned}
			onClear={handleClearHistory}
		/>
	</main>

	<footer class="flex flex-col gap-3 border-t border-border pt-4 text-xs text-ink-muted">
		<nav aria-label="Footer navigation" class="flex flex-wrap items-center gap-x-4 gap-y-2">
			{#each FOOTER_NAV_PAGES as item (item.key)}
				<a href={resolve(item.path)} class="font-medium text-ink-secondary hover:text-teal">
					{item.navLabel}
				</a>
			{/each}
		</nav>
		<div class="flex flex-wrap items-center justify-between gap-2 font-mono">
			<p>Container v1 · HKDF-SHA-256 · Zero tracking · Zero access logs</p>
			<p>fileferry.app</p>
		</div>
	</footer>
</div>
