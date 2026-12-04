<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { formatBytes, formatCountdown } from '#lib/transfer/format.js';
	import type { LocalTransferRecord } from '#lib/transfer/history.js';

	interface RecentTransfersProps {
		records: readonly LocalTransferRecord[];
		onBurn: (transferId: string) => void;
		onClear: () => void;
	}

	let { records, onBurn, onClear }: RecentTransfersProps = $props();

	let open = $state(false);
	let burningId = $state<string | null>(null);
	let burnError = $state<string | null>(null);
	let nowMs = $state(Date.now());
	let toggleBtnEl = $state<HTMLButtonElement | null>(null);

	function handleDrawerKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && open) {
			event.preventDefault();
			open = false;
			toggleBtnEl?.focus();
		}
	}

	const activeCount = $derived(
		records.filter((r) => !r.burned && !formatCountdown(r.expiresAt, nowMs).expired).length
	);

	onMount(() => {
		const interval = setInterval(() => {
			nowMs = Date.now();
		}, 30_000);
		return () => clearInterval(interval);
	});

	async function burnRecord(record: LocalTransferRecord): Promise<void> {
		if (burningId) return;
		burningId = record.transferId;
		burnError = null;
		try {
			const res = await fetch(`/api/transfers/${record.transferId}`, {
				method: 'DELETE',
				headers: { 'x-fileferry-owner': record.ownerToken }
			});
			if (!res.ok && res.status !== 404 && res.status !== 410) {
				burnError = `Unable to burn ${record.label}. Please retry.`;
				return;
			}
			onBurn(record.transferId);
		} catch {
			burnError = `Network error while burning ${record.label}.`;
		} finally {
			burningId = null;
		}
	}
</script>

{#if records.length > 0}
	<section
		class="ff-card flex flex-col gap-3 p-4 sm:p-5"
		aria-label="Recent transfers in this browser"
	>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<button
				bind:this={toggleBtnEl}
				type="button"
				class="flex items-center gap-2.5 text-left font-semibold text-ink"
				aria-expanded={open}
				aria-controls="ff-recent-transfers-panel"
				onclick={() => {
					open = !open;
				}}
			>
				<Icon name="ferry" size="sm" />
				<span>Recent transfers (this browser)</span>
				<span class="ff-tag ff-tag-neutral">
					{activeCount} active · {records.length} total
				</span>
			</button>

			{#if open}
				<button
					type="button"
					class="ff-btn ff-btn-ghost min-h-8 px-2.5 py-1 text-xs"
					onclick={onClear}
				>
					Clear local history
				</button>
			{/if}
		</div>

		{#if open}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				id="ff-recent-transfers-panel"
				class="flex flex-col gap-3"
				onkeydown={handleDrawerKeydown}
			>
				<p class="text-xs text-ink-muted">
					Stored solely in this browser's local storage — never sent to the server. Decryption keys
					(#k=) are never saved here; only early-burn tokens are kept.
				</p>

				{#if burnError}
					<div class="ff-alert ff-alert-crimson" role="alert">
						<Icon name="warning" size="sm" />
						<span>{burnError}</span>
					</div>
				{/if}

				<ul class="flex flex-col gap-2" aria-label="Local transfer history">
					{#each records as record (record.transferId)}
						{@const cd = formatCountdown(record.expiresAt, nowMs)}
						<li
							class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-well px-3 py-2.5"
						>
							<div class="flex min-w-0 flex-col gap-0.5">
								<span class="truncate font-mono text-xs font-semibold text-ink sm:text-sm">
									{record.label}
								</span>
								<span class="font-mono text-xs text-ink-muted">
									{formatBytes(record.totalSize)} · {record.maxDownloads === null
										? 'Unlimited'
										: `${record.maxDownloads} dl`} · {record.burned ? 'Burned' : cd.label}
								</span>
							</div>

							<div class="flex shrink-0 items-center gap-2">
								{#if record.burned}
									<span class="ff-tag ff-tag-crimson">Burned</span>
								{:else if cd.expired}
									<span class="ff-tag ff-tag-neutral">Expired</span>
								{:else}
									<button
										type="button"
										class="ff-btn ff-btn-danger min-h-8 px-2.5 py-1 text-xs"
										disabled={burningId === record.transferId}
										onclick={() => void burnRecord(record)}
									>
										<Icon name="burn" size="sm" />
										<span>{burningId === record.transferId ? 'Burning…' : 'Burn now'}</span>
									</button>
								{/if}
							</div>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	</section>
{/if}
