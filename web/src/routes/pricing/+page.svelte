<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import PublicPage from '#lib/components/PublicPage.svelte';
	import { FREE_TIER_POLICY, PRO_TIER_POLICY, SELFHOST_TIER_POLICY } from '#lib/site/policies.js';
	import { formatBytes, formatRetentionLabel } from '#lib/transfer/format.js';
	import type { PageData } from './$types.js';

	let { data }: { data: PageData } = $props();

	const isSelfHost = $derived(data.mode === 'selfhost');
	const showStripeCta = $derived(data.mode === 'hosted' && data.billingEnabled);
</script>

<PublicPage pageKey="pricing">
	{#if isSelfHost}
		<div class="ff-alert ff-alert-teal" role="status" data-testid="selfhost-pricing-notice">
			<Icon name="shield" size="sm" />
			<div>
				<strong>Self-hosted instance active (paywall-free MIT mode).</strong>
				<p class="mt-1">
					Accounts and billing are disabled on this deployment. Operator-configured limits apply to
					every transfer: up to <strong>{formatBytes(data.freeLimits.maxTransferBytes)}</strong>,
					retention up to
					<strong>{formatRetentionLabel(data.freeLimits.maxRetentionSeconds)}</strong>, and
					<strong>
						{data.freeLimits.maxDownloads === null
							? 'Unlimited downloads'
							: `up to ${data.freeLimits.maxDownloads} downloads`}
					</strong>.
				</p>
			</div>
		</div>
	{/if}

	<section class="grid gap-4 md:grid-cols-3" aria-label="Plan comparison cards">
		<article class="ff-card flex flex-col justify-between gap-5 p-5">
			<div class="flex flex-col gap-3">
				<div class="flex items-center justify-between gap-2">
					<h2 class="text-lg font-semibold text-ink">{FREE_TIER_POLICY.name}</h2>
					<span class="ff-tag ff-tag-teal">{FREE_TIER_POLICY.priceLabel}</span>
				</div>
				<p class="text-xs font-mono text-ink-muted">{FREE_TIER_POLICY.subtitle}</p>
				<ul class="flex flex-col gap-2 text-sm text-ink-secondary">
					<li>• Up to <strong>{FREE_TIER_POLICY.maxTransferLabel}</strong> per transfer</li>
					<li>• Retention: <strong>{FREE_TIER_POLICY.retentionLabel}</strong></li>
					<li>• Downloads: <strong>{FREE_TIER_POLICY.downloadsLabel}</strong></li>
					<li>• Multi-file folders, streaming ZIP, passphrase &amp; on-device QR</li>
					<li>• Zero account, zero email, zero tracking</li>
				</ul>
			</div>
			<a href={resolve('/')} class="ff-btn ff-btn-primary w-full">
				<Icon name="upload" size="sm" />
				<span>Send free now</span>
			</a>
		</article>

		<article class="ff-card flex flex-col justify-between gap-5 p-5">
			<div class="flex flex-col gap-3">
				<div class="flex items-center justify-between gap-2">
					<h2 class="text-lg font-semibold text-ink">{PRO_TIER_POLICY.name}</h2>
					<span class="ff-tag ff-tag-amber">{PRO_TIER_POLICY.priceLabel}</span>
				</div>
				<p class="text-xs font-mono text-ink-muted">{PRO_TIER_POLICY.subtitle}</p>
				<ul class="flex flex-col gap-2 text-sm text-ink-secondary">
					<li>• Up to <strong>{PRO_TIER_POLICY.maxTransferLabel}</strong> per transfer</li>
					<li>• Retention: <strong>{PRO_TIER_POLICY.retentionLabel}</strong></li>
					<li>• Downloads: <strong>{PRO_TIER_POLICY.downloadsLabel}</strong></li>
					<li>• <strong>{PRO_TIER_POLICY.activeStorageQuotaLabel}</strong></li>
					<li>• Cross-device zero-knowledge dashboard, early burn &amp; CLI API keys</li>
				</ul>
			</div>
			{#if showStripeCta}
				<a
					href={resolve('/support')}
					class="ff-btn ff-btn-primary w-full"
					data-testid="pro-stripe-cta"
				>
					<span>Upgrade to Pro ({PRO_TIER_POLICY.priceLabel})</span>
				</a>
			{:else if isSelfHost}
				<p class="ff-lcd text-center text-xs text-ink-muted">
					Billing disabled on self-hosted instances
				</p>
			{:else}
				<p class="ff-lcd text-center text-xs text-ink-muted">
					Optional Pro billing launches in Phase 4 · Free 2 GB tier is live now
				</p>
			{/if}
		</article>

		<article class="ff-card flex flex-col justify-between gap-5 p-5">
			<div class="flex flex-col gap-3">
				<div class="flex items-center justify-between gap-2">
					<h2 class="text-lg font-semibold text-ink">{SELFHOST_TIER_POLICY.name}</h2>
					<span class="ff-tag ff-tag-ok">{SELFHOST_TIER_POLICY.priceLabel}</span>
				</div>
				<p class="text-xs font-mono text-ink-muted">{SELFHOST_TIER_POLICY.subtitle}</p>
				<ul class="flex flex-col gap-2 text-sm text-ink-secondary">
					<li>• Size limit: <strong>{SELFHOST_TIER_POLICY.maxTransferLabel}</strong></li>
					<li>• Retention: <strong>{SELFHOST_TIER_POLICY.retentionLabel}</strong></li>
					<li>• Downloads: <strong>{SELFHOST_TIER_POLICY.downloadsLabel}</strong></li>
					<li>• Storage: <strong>{SELFHOST_TIER_POLICY.storageLabel}</strong></li>
					<li>• Zero paywalls, zero external auth/billing dependencies</li>
				</ul>
			</div>
			<a href={resolve('/self-host')} class="ff-btn ff-btn-secondary w-full">
				<Icon name="ferry" size="sm" />
				<span>60-second Docker kit</span>
			</a>
		</article>
	</section>

	<section class="ff-card flex flex-col gap-4 p-5 sm:p-6" aria-label="Feature comparison table">
		<h2 class="text-lg font-semibold text-ink">Side-by-side comparison</h2>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="overflow-x-auto rounded-md border border-border"
			tabindex="0"
			role="region"
			aria-label="Plan feature comparison table"
		>
			<table class="w-full border-collapse text-left text-sm">
				<thead class="border-b border-border bg-surface-raised font-mono text-xs text-ink-muted">
					<tr>
						<th class="px-3 py-2.5 font-semibold">Feature</th>
						<th class="px-3 py-2.5 font-semibold">Free</th>
						<th class="px-3 py-2.5 font-semibold">Pro ({PRO_TIER_POLICY.priceLabel})</th>
						<th class="px-3 py-2.5 font-semibold">Self-Hosted (MIT)</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-border bg-well text-ink-secondary">
					<tr>
						<th class="px-3 py-2.5 font-medium text-ink">Account required</th>
						<td class="px-3 py-2.5">None</td>
						<td class="px-3 py-2.5">Optional Google sign-in</td>
						<td class="px-3 py-2.5">None</td>
					</tr>
					<tr>
						<th class="px-3 py-2.5 font-medium text-ink">Max transfer size</th>
						<td class="px-3 py-2.5 font-mono">{FREE_TIER_POLICY.maxTransferLabel}</td>
						<td class="px-3 py-2.5 font-mono">{PRO_TIER_POLICY.maxTransferLabel}</td>
						<td class="px-3 py-2.5">Operator-configured</td>
					</tr>
					<tr>
						<th class="px-3 py-2.5 font-medium text-ink">Retention window</th>
						<td class="px-3 py-2.5">{FREE_TIER_POLICY.retentionLabel}</td>
						<td class="px-3 py-2.5">{PRO_TIER_POLICY.retentionLabel}</td>
						<td class="px-3 py-2.5">Operator-configured</td>
					</tr>
					<tr>
						<th class="px-3 py-2.5 font-medium text-ink">Max downloads</th>
						<td class="px-3 py-2.5">{FREE_TIER_POLICY.downloadsLabel}</td>
						<td class="px-3 py-2.5">{PRO_TIER_POLICY.downloadsLabel}</td>
						<td class="px-3 py-2.5">Operator-configured</td>
					</tr>
					<tr>
						<th class="px-3 py-2.5 font-medium text-ink">Client-side AES-256-GCM</th>
						<td class="px-3 py-2.5">Included</td>
						<td class="px-3 py-2.5">Included</td>
						<td class="px-3 py-2.5">Included</td>
					</tr>
					<tr>
						<th class="px-3 py-2.5 font-medium text-ink">Active storage quota</th>
						<td class="px-3 py-2.5">Anonymous fair-use</td>
						<td class="px-3 py-2.5 font-mono">{PRO_TIER_POLICY.activeStorageQuotaLabel}</td>
						<td class="px-3 py-2.5">Your disk or bucket</td>
					</tr>
				</tbody>
			</table>
		</div>
	</section>
</PublicPage>
