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
		<article class="ff-card flex flex-col justify-between gap-6 p-6">
			<div class="flex flex-col gap-4">
				<div>
					<p class="ff-lcd-label">FREE · NO SIGN-UP</p>
					<div class="mt-2.5 flex items-baseline gap-2">
						<h2 class="text-3xl font-semibold tracking-tight text-ink">
							{FREE_TIER_POLICY.priceLabel}
						</h2>
						<span class="text-xs text-ink-muted">{FREE_TIER_POLICY.name}</span>
					</div>
					<p class="mt-1 font-mono text-xs text-ink-muted">{FREE_TIER_POLICY.subtitle}</p>
				</div>
				<ul class="flex flex-col gap-2.5 border-t border-border pt-4 text-sm text-ink-secondary">
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Up to <strong>{FREE_TIER_POLICY.maxTransferLabel}</strong> per transfer</span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Retention: <strong>{FREE_TIER_POLICY.retentionLabel}</strong></span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Downloads: <strong>{FREE_TIER_POLICY.downloadsLabel}</strong></span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Multi-file folders, streaming ZIP, passphrase &amp; on-device QR</span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Zero account, zero email, zero tracking</span>
					</li>
				</ul>
			</div>
			<a href={resolve('/')} class="ff-btn ff-btn-secondary w-full">
				<Icon name="upload" size="sm" />
				<span>Send free now</span>
			</a>
		</article>

		<article class="ff-vault-frame flex flex-col justify-between gap-6 p-6">
			<div class="flex flex-col gap-4">
				<div>
					<p class="font-mono text-xs font-semibold tracking-wider text-teal uppercase">
						OPTIONAL · HOSTED PRO
					</p>
					<div class="mt-2.5 flex items-baseline gap-2">
						<h2 class="text-3xl font-semibold tracking-tight text-ink">
							{PRO_TIER_POLICY.priceLabel}
						</h2>
						<span class="text-xs text-ink-muted">{PRO_TIER_POLICY.name}</span>
					</div>
					<p class="mt-1 font-mono text-xs text-ink-muted">{PRO_TIER_POLICY.subtitle}</p>
				</div>
				<ul class="flex flex-col gap-2.5 border-t border-border pt-4 text-sm text-ink-secondary">
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Up to <strong>{PRO_TIER_POLICY.maxTransferLabel}</strong> per transfer</span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Retention: <strong>{PRO_TIER_POLICY.retentionLabel}</strong></span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Downloads: <strong>{PRO_TIER_POLICY.downloadsLabel}</strong></span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span><strong>{PRO_TIER_POLICY.activeStorageQuotaLabel}</strong></span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Cross-device zero-knowledge dashboard, early burn &amp; CLI API keys</span>
					</li>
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

		<article class="ff-card flex flex-col justify-between gap-6 p-6">
			<div class="flex flex-col gap-4">
				<div>
					<p class="ff-lcd-label">MIT LICENSED · FOREVER FREE</p>
					<div class="mt-2.5 flex items-baseline gap-2">
						<h2 class="text-3xl font-semibold tracking-tight text-ink">
							{SELFHOST_TIER_POLICY.priceLabel}
						</h2>
						<span class="text-xs text-ink-muted">{SELFHOST_TIER_POLICY.name}</span>
					</div>
					<p class="mt-1 font-mono text-xs text-ink-muted">{SELFHOST_TIER_POLICY.subtitle}</p>
				</div>
				<ul class="flex flex-col gap-2.5 border-t border-border pt-4 text-sm text-ink-secondary">
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Size limit: <strong>{SELFHOST_TIER_POLICY.maxTransferLabel}</strong></span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Retention: <strong>{SELFHOST_TIER_POLICY.retentionLabel}</strong></span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Downloads: <strong>{SELFHOST_TIER_POLICY.downloadsLabel}</strong></span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Storage: <strong>{SELFHOST_TIER_POLICY.storageLabel}</strong></span>
					</li>
					<li class="flex items-start gap-2">
						<span class="mt-0.5 shrink-0 text-teal"><Icon name="check" size="sm" /></span>
						<span>Zero paywalls, zero external auth/billing dependencies</span>
					</li>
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
			class="overflow-x-auto rounded-lg border border-border"
			tabindex="0"
			role="region"
			aria-label="Plan feature comparison table"
		>
			<table class="w-full border-collapse text-left text-sm">
				<thead class="border-b border-border bg-surface-raised font-mono text-xs text-ink-muted">
					<tr>
						<th class="px-4 py-3 font-semibold">Feature</th>
						<th class="px-4 py-3 font-semibold">Free</th>
						<th class="px-4 py-3 font-semibold">Pro ({PRO_TIER_POLICY.priceLabel})</th>
						<th class="px-4 py-3 font-semibold">Self-Hosted (MIT)</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-border bg-well text-ink-secondary">
					<tr>
						<th class="px-4 py-3 font-medium text-ink">Account required</th>
						<td class="px-4 py-3">None</td>
						<td class="px-4 py-3">Optional Google sign-in</td>
						<td class="px-4 py-3">None</td>
					</tr>
					<tr>
						<th class="px-4 py-3 font-medium text-ink">Max transfer size</th>
						<td class="px-4 py-3 font-mono">{FREE_TIER_POLICY.maxTransferLabel}</td>
						<td class="px-4 py-3 font-mono">{PRO_TIER_POLICY.maxTransferLabel}</td>
						<td class="px-4 py-3">Operator-configured</td>
					</tr>
					<tr>
						<th class="px-4 py-3 font-medium text-ink">Retention window</th>
						<td class="px-4 py-3">{FREE_TIER_POLICY.retentionLabel}</td>
						<td class="px-4 py-3">{PRO_TIER_POLICY.retentionLabel}</td>
						<td class="px-4 py-3">Operator-configured</td>
					</tr>
					<tr>
						<th class="px-4 py-3 font-medium text-ink">Max downloads</th>
						<td class="px-4 py-3">{FREE_TIER_POLICY.downloadsLabel}</td>
						<td class="px-4 py-3">{PRO_TIER_POLICY.downloadsLabel}</td>
						<td class="px-4 py-3">Operator-configured</td>
					</tr>
					<tr>
						<th class="px-4 py-3 font-medium text-ink">Client-side AES-256-GCM</th>
						<td class="px-4 py-3">Included</td>
						<td class="px-4 py-3">Included</td>
						<td class="px-4 py-3">Included</td>
					</tr>
					<tr>
						<th class="px-4 py-3 font-medium text-ink">Active storage quota</th>
						<td class="px-4 py-3">Anonymous fair-use</td>
						<td class="px-4 py-3 font-mono">{PRO_TIER_POLICY.activeStorageQuotaLabel}</td>
						<td class="px-4 py-3">Your disk or bucket</td>
					</tr>
				</tbody>
			</table>
		</div>
	</section>
</PublicPage>
