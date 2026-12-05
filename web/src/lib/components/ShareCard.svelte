<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import { formatBytes, formatCountdown } from '#lib/transfer/format.js';
	import { buildQrSvg } from '#lib/transfer/qr.js';
	import type { CompletedTransfer } from '#lib/transfer/uploader.svelte.js';

	interface ShareCardProps {
		transfer: CompletedTransfer;
		onBurned?: (transferId: string) => void;
		onReset: () => void;
	}

	let { transfer, onBurned, onReset }: ShareCardProps = $props();

	let splitChannel = $state(false);
	let includeKeyInQr = $state(true);
	let showQr = $state(true);
	let copiedField = $state<'full' | 'link' | 'key' | null>(null);
	let confirmBurn = $state(false);
	let burning = $state(false);
	let burned = $state(false);
	let burnError = $state<string | null>(null);
	let canWebShare = $state(false);
	let nowMs = $state(Date.now());
	let copyAnnouncement = $state('');
	let burnTriggerEl = $state<HTMLButtonElement | null>(null);
	let confirmBurnEl = $state<HTMLButtonElement | null>(null);

	const baseUrl = $derived.by(() => {
		const origin = typeof window !== 'undefined' ? window.location.origin : '';
		const path = resolve('/d/[id]', { id: transfer.transferId });
		return `${origin}${path}`;
	});

	const fullShareUrl = $derived(`${baseUrl}#k=${transfer.shareSecret}`);
	const qrPayload = $derived(includeKeyInQr ? fullShareUrl : baseUrl);
	const qrSvg = $derived(buildQrSvg(qrPayload));
	const countdown = $derived(formatCountdown(transfer.expiresAt, nowMs));
	const downloadPolicyLabel = $derived(
		transfer.maxDownloads === null
			? 'Unlimited downloads'
			: transfer.maxDownloads === 1
				? 'Burns after 1 download'
				: `Up to ${transfer.maxDownloads} downloads`
	);

	onMount(() => {
		canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
		const interval = setInterval(() => {
			nowMs = Date.now();
		}, 15_000);
		return () => clearInterval(interval);
	});

	function toggleSplitChannel(): void {
		splitChannel = !splitChannel;
		// When splitting channels, default QR to omit the key so it can be shared safely.
		includeKeyInQr = !splitChannel;
	}

	async function copyText(
		text: string,
		field: 'full' | 'link' | 'key',
		label: string
	): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			copiedField = field;
			copyAnnouncement = `${label} copied to clipboard.`;
			setTimeout(() => {
				if (copiedField === field) copiedField = null;
			}, 2_200);
		} catch {
			copyAnnouncement = `Unable to copy automatically — select the ${label.toLowerCase()} text to copy.`;
		}
	}

	async function handleNativeShare(): Promise<void> {
		if (!canWebShare) return;
		try {
			await navigator.share({
				title: 'Encrypted file via FileFerry',
				url: splitChannel ? baseUrl : fullShareUrl
			});
		} catch {
			// User cancelled native share sheet.
		}
	}

	async function executeBurn(): Promise<void> {
		if (burning || burned) return;
		burning = true;
		burnError = null;
		try {
			const res = await fetch(`/api/transfers/${transfer.transferId}`, {
				method: 'DELETE',
				headers: { 'x-fileferry-owner': transfer.ownerToken }
			});
			if (!res.ok && res.status !== 404 && res.status !== 410) {
				burnError = 'Unable to burn transfer right now. Please retry.';
				return;
			}
			burned = true;
			confirmBurn = false;
			copyAnnouncement = 'Burned: transfer permanently destroyed and ciphertext wiped.';
			onBurned?.(transfer.transferId);
		} catch {
			burnError = 'Network error while burning transfer. Please retry.';
		} finally {
			burning = false;
		}
	}

	async function openBurnConfirm(): Promise<void> {
		confirmBurn = true;
		await tick();
		confirmBurnEl?.focus();
	}

	async function cancelBurnConfirm(): Promise<void> {
		confirmBurn = false;
		await tick();
		burnTriggerEl?.focus();
	}

	function handleBurnConfirmKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && confirmBurn && !burning) {
			event.preventDefault();
			void cancelBurnConfirm();
		}
	}
</script>

<section class="ff-vault-frame" aria-label="Encrypted transfer share card">
	<div class="sr-only" role="status" aria-live="polite" data-testid="share-live-region">
		{copyAnnouncement}
	</div>

	<div
		class="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-raised px-5 py-3.5 sm:px-6"
	>
		<div class="flex flex-wrap items-center gap-2">
			{#if burned}
				<span class="ff-tag ff-tag-crimson" data-testid="share-burned-badge">
					<Icon name="burn" size="sm" />
					<span>Transfer Burned</span>
				</span>
			{:else}
				<span class="ff-tag ff-tag-ok">
					<Icon name="check" size="sm" />
					<span>Sealed · {transfer.fileCount} {transfer.fileCount === 1 ? 'file' : 'files'}</span>
				</span>
				{#if transfer.requiresPassphrase}
					<span class="ff-tag ff-tag-teal">
						<Icon name="key" size="sm" />
						<span>Passphrase locked</span>
					</span>
				{/if}
			{/if}
		</div>

		<div class="flex flex-wrap items-center gap-2">
			{#if !burned}
				<span class="ff-tag ff-tag-amber">
					<Icon name="burn" size="sm" />
					<span>{downloadPolicyLabel}</span>
				</span>
			{/if}
			<span class="font-mono text-xs text-ink-muted">
				{formatBytes(transfer.totalSize)} · {burned ? 'Ciphertext wiped' : countdown.label}
			</span>
		</div>
	</div>

	<div class="flex flex-col gap-6 p-5 sm:p-6">
		{#if burned}
			<div class="ff-alert ff-alert-crimson" role="status">
				<Icon name="burn" size="sm" />
				<div>
					<strong>This transfer has been permanently destroyed.</strong> All encrypted chunks were wiped
					from server storage and the link can no longer be downloaded.
				</div>
			</div>
		{:else}
			<div class={showQr ? 'grid gap-6 md:grid-cols-12 md:items-start' : 'flex flex-col gap-5'}>
				<div class={showQr ? 'flex flex-col gap-4 md:col-span-8' : 'flex flex-col gap-4'}>
					<div class="flex flex-wrap items-start justify-between gap-2">
						<div>
							<h1 class="text-xl font-semibold tracking-tight text-ink">
								{splitChannel ? 'Split-channel share' : 'Transfer ready to share'}
							</h1>
							<p class="mt-1 text-xs text-ink-muted">
								The decryption key after <code class="font-mono">#k=</code> exists only on this screen.
							</p>
						</div>
						<button
							type="button"
							class="ff-btn ff-btn-secondary min-h-9 px-3 py-1.5 font-mono text-xs"
							aria-pressed={splitChannel}
							onclick={toggleSplitChannel}
						>
							<Icon name="key" size="sm" />
							<span>Split-channel copy</span>
						</button>
					</div>

					{#if !splitChannel}
						<div class="ff-lcd break-all select-all" data-testid="completed-share-url">
							{fullShareUrl}
						</div>
						<div class="flex flex-wrap items-center gap-2.5">
							<button
								type="button"
								class="ff-btn ff-btn-primary"
								onclick={() => void copyText(fullShareUrl, 'full', 'Share link')}
							>
								<Icon name={copiedField === 'full' ? 'check' : 'copy'} size="sm" />
								<span>{copiedField === 'full' ? 'Copied link' : 'Copy link'}</span>
							</button>
							{#if canWebShare}
								<button
									type="button"
									class="ff-btn ff-btn-secondary"
									onclick={() => void handleNativeShare()}
								>
									Share…
								</button>
							{/if}
							<button
								type="button"
								class="ff-btn ff-btn-ghost"
								aria-expanded={showQr}
								onclick={() => {
									showQr = !showQr;
								}}
							>
								<Icon name="qr" size="sm" />
								<span>{showQr ? 'Hide QR' : 'Show QR'}</span>
							</button>
						</div>
					{:else}
						<p class="text-xs leading-relaxed text-ink-secondary">
							Send the transfer link over one channel (such as email) and the decryption key over a
							separate channel (such as Signal, SMS, or voice).
						</p>

						<div class="flex flex-col gap-1.5">
							<span class="ff-lcd-label">1. Transfer link (no key)</span>
							<div class="flex flex-col gap-2 sm:flex-row sm:items-center">
								<div class="ff-lcd flex-1 break-all select-all" data-testid="split-link-url">
									{baseUrl}
								</div>
								<button
									type="button"
									class="ff-btn ff-btn-secondary shrink-0"
									onclick={() => void copyText(baseUrl, 'link', 'Transfer link')}
								>
									<Icon name={copiedField === 'link' ? 'check' : 'copy'} size="sm" />
									<span>{copiedField === 'link' ? 'Copied' : 'Copy link only'}</span>
								</button>
							</div>
						</div>

						<div class="flex flex-col gap-1.5">
							<span class="ff-lcd-label">2. Decryption key (#k= secret)</span>
							<div class="flex flex-col gap-2 sm:flex-row sm:items-center">
								<div class="ff-lcd flex-1 break-all select-all" data-testid="split-key-secret">
									{transfer.shareSecret}
								</div>
								<button
									type="button"
									class="ff-btn ff-btn-primary shrink-0"
									onclick={() => void copyText(transfer.shareSecret, 'key', 'Decryption key')}
								>
									<Icon name={copiedField === 'key' ? 'check' : 'copy'} size="sm" />
									<span>{copiedField === 'key' ? 'Copied' : 'Copy key only'}</span>
								</button>
							</div>
						</div>
					{/if}

					<div
						class="flex flex-col gap-2 rounded-lg border border-border bg-well p-3.5 sm:flex-row sm:items-center sm:justify-between"
					>
						<div>
							<p class="ff-lcd-label">4-word verification fingerprint</p>
							<p
								class="mt-0.5 font-mono text-sm font-semibold tracking-wide text-ink"
								data-testid="verify-code"
							>
								{transfer.verifyWords.join(' · ')}
							</p>
						</div>
						<p class="max-w-xs text-xs text-ink-muted">
							Match these four BIP-39 words out of band with your recipient{transfer.requiresPassphrase
								? ' to confirm key & passphrase'
								: ''}.
						</p>
					</div>
				</div>

				{#if showQr}
					<div
						class="flex flex-col items-center gap-3 rounded-xl border border-border bg-surface-raised p-4 text-center md:col-span-4"
					>
						<div class="flex w-full items-center justify-between gap-2 text-xs">
							<span class="font-semibold text-ink">On-device QR</span>
							<span class="font-mono text-ink-muted">
								{includeKeyInQr ? 'With #k=' : 'Link only'}
							</span>
						</div>
						<div class="ff-qr-frame" data-testid="share-qr-frame">
							<svg
								class="ff-qr-svg"
								viewBox={`0 0 ${qrSvg.size} ${qrSvg.size}`}
								role="img"
								aria-label={includeKeyInQr
									? 'QR code for encrypted transfer link including decryption key'
									: 'QR code for encrypted transfer link without decryption key'}
								shape-rendering="crispEdges"
							>
								<path d={qrSvg.path} fill="currentColor" />
							</svg>
						</div>
						<label class="flex cursor-pointer items-center gap-2 text-xs text-ink-secondary">
							<input type="checkbox" class="h-4 w-4 accent-teal" bind:checked={includeKeyInQr} />
							<span>Include #k= key in QR</span>
						</label>
					</div>
				{/if}
			</div>
		{/if}

		{#if burnError}
			<div class="ff-alert ff-alert-crimson" role="alert">
				<Icon name="warning" size="sm" />
				<span>{burnError}</span>
			</div>
		{/if}
	</div>

	<div
		class="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-raised px-5 py-3.5 sm:px-6"
	>
		<div class="flex flex-wrap items-center gap-2" role="group" aria-label="Burn transfer controls">
			{#if !burned}
				{#if !confirmBurn}
					<button
						bind:this={burnTriggerEl}
						type="button"
						class="ff-btn ff-btn-danger"
						onclick={() => void openBurnConfirm()}
					>
						<Icon name="burn" size="sm" />
						<span>Burn now</span>
					</button>
				{:else}
					<button
						bind:this={confirmBurnEl}
						type="button"
						class="ff-btn ff-btn-danger"
						disabled={burning}
						onkeydown={handleBurnConfirmKeydown}
						onclick={() => void executeBurn()}
					>
						<Icon name="burn" size="sm" />
						<span>{burning ? 'Burning…' : 'Confirm permanent burn'}</span>
					</button>
					<button
						type="button"
						class="ff-btn ff-btn-ghost"
						disabled={burning}
						onkeydown={handleBurnConfirmKeydown}
						onclick={() => void cancelBurnConfirm()}
					>
						Keep link
					</button>
				{/if}
			{/if}
		</div>

		<button type="button" class="ff-btn ff-btn-secondary" onclick={onReset}>
			<Icon name="upload" size="sm" />
			<span>Send another</span>
		</button>
	</div>
</section>
