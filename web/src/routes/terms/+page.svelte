<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import PublicPage from '#lib/components/PublicPage.svelte';
	import { LICENSE_NAME, SUPPORT_CHANNELS } from '#lib/site/policies.js';
</script>

<PublicPage pageKey="terms">
	<section class="ff-card flex flex-col gap-4 p-5 sm:p-6" aria-label="Hosted service terms">
		<h2 class="text-lg font-semibold text-ink">Using fileferry.app</h2>
		<ul class="flex flex-col gap-2.5 text-sm leading-relaxed text-ink-secondary">
			<li>
				<strong class="text-ink">Ephemeral transfers only:</strong> FileFerry is a short-term encrypted
				transfer tool, not permanent cloud storage. Transfers are automatically wiped when their download
				limit is reached or their expiry timer elapses.
			</li>
			<li>
				<strong class="text-ink">Zero key recovery:</strong> Because <code>#k=</code> and optional passphrases
				never leave your device, FileFerry cannot recover lost links, reset forgotten passphrases, or
				decrypt transfers on your behalf.
			</li>
			<li>
				<strong class="text-ink">Acceptable use:</strong> Do not use <code>fileferry.app</code> to distribute
				malware, infringe copyright, harass others, violate applicable law, or attempt to overload shared
				service resources. Because transfers are end-to-end encrypted, we cannot inspect contents; we
				act on valid transfer-ID abuse reports by removing reported ciphertext IDs and enforcing network
				rate limits.
			</li>
			<li>
				<strong class="text-ink">Optional Pro subscriptions:</strong> Paid Pro plans renew monthly via
				Stripe and may be cancelled at any time from the Stripe Billing Portal. Active transfers follow
				the policy active when created and vanish automatically on expiry or burn.
			</li>
		</ul>
	</section>

	<section class="ff-card flex flex-col gap-4 p-5 sm:p-6" aria-label="MIT open-source license">
		<div class="flex items-center gap-2">
			<Icon name="check" size="sm" />
			<h2 class="text-lg font-semibold text-ink">Open-source {LICENSE_NAME}</h2>
		</div>
		<p class="text-sm leading-relaxed text-ink-secondary">
			FileFerry's source code, Container v1 cryptographic implementation, CLI, and Docker
			self-hosting kit are licensed under the <strong>{LICENSE_NAME}</strong>. You are free to
			inspect, audit, modify, and self-host FileFerry for personal or commercial use without
			paywalls or license fees, provided you retain the copyright and permission notice.
		</p>
		<div class="flex flex-wrap gap-3 pt-1">
			<!-- eslint-disable svelte/no-navigation-without-resolve -- external GitHub URL -->
			<a
				href={SUPPORT_CHANNELS.licenseUrl}
				rel="noopener noreferrer"
				class="ff-btn ff-btn-secondary text-sm"
			>
				View MIT LICENSE
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
			<a href={`mailto:${SUPPORT_CHANNELS.supportEmail}`} class="ff-btn ff-btn-ghost text-sm">
				Contact {SUPPORT_CHANNELS.supportEmail}
			</a>
		</div>
	</section>
</PublicPage>
