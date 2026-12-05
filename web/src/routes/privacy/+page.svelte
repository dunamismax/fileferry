<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import PublicPage from '#lib/components/PublicPage.svelte';
	import { PRIVACY_POLICY, SUPPORT_CHANNELS } from '#lib/site/policies.js';
</script>

<PublicPage pageKey="privacy">
	<section class="ff-card flex flex-col gap-4 p-5 sm:p-6" aria-label="Zero tracking commitments">
		<div class="flex items-center gap-2">
			<Icon name="shield" size="sm" />
			<h2 class="text-lg font-semibold text-ink">Zero tracking, zero access logs</h2>
		</div>
		<ul class="flex flex-col gap-2.5 text-sm leading-relaxed text-ink-secondary">
			<li>
				<strong class="text-ink">Zero third-party scripts or trackers:</strong> FileFerry loads zero analytics,
				zero ad networks, zero attribution pixels, and zero crash-reporting SDKs.
			</li>
			<li>
				<strong class="text-ink">Zero web server access logs:</strong> Our reverse proxy (Caddy) is
				explicitly configured with access logging disabled on <code>fileferry.app</code> so visitor
				IP addresses and <code>/d/&lt;id&gt;</code> paths are never written to disk logs.
			</li>
			<li>
				<strong class="text-ink">Leak-free download links:</strong> Every <code>/d/*</code> page
				sends
				<code>X-Robots-Tag: {PRIVACY_POLICY.downloadRobotsDirective}</code>,
				<code>Referrer-Policy: {PRIVACY_POLICY.downloadReferrerPolicy}</code>, and transfer-agnostic
				OpenGraph tags so search crawlers and chat apps never learn anything about your transfer.
			</li>
			<li>
				<strong class="text-ink">In-memory keyed rate limiting:</strong> Abuse rate limits hash
				client network buckets (IPv4 or IPv6 <code>/64</code>) using a server secret; raw client IP
				addresses are never stored in PostgreSQL or written to logs.
			</li>
		</ul>
	</section>

	<section
		class="ff-card flex flex-col gap-4 p-5 sm:p-6"
		aria-label="Backup policy and ciphertext exclusion"
	>
		<div class="flex items-center gap-2">
			<Icon name="burn" size="sm" />
			<h2 class="text-lg font-semibold text-ink">Backups and ciphertext deletion</h2>
		</div>
		<div class="ff-alert ff-alert-amber">
			<Icon name="burn" size="sm" />
			<div>
				<strong>Ciphertext is never backed up.</strong>
				<p class="mt-1">{PRIVACY_POLICY.blobExclusionPromise}</p>
			</div>
		</div>
		<p class="text-sm leading-relaxed text-ink-secondary">
			{PRIVACY_POLICY.postgresBackupPolicy}
		</p>
	</section>

	<section
		class="ff-card flex flex-col gap-4 p-5 sm:p-6"
		aria-label="What stays in your browser and optional accounts"
	>
		<h2 class="text-lg font-semibold text-ink">Browser storage and optional Pro accounts</h2>
		<ul class="flex flex-col gap-2.5 text-sm leading-relaxed text-ink-secondary">
			<li>
				<strong class="text-ink">Free tier (no cookies):</strong> Anonymous uploads and downloads
				set zero tracking or session cookies. Your browser's <code>localStorage</code> stores only
				your theme preference (<code>ff-theme</code>) and optional local transfer history
				(early-burn tokens and local labels — never <code>#k=</code> decryption keys, and never sent to
				the server).
			</li>
			<li>
				<strong class="text-ink">Optional Pro accounts:</strong> If you choose to sign in with Google
				for Pro ($9/mo via Stripe), we store your Google account ID, email address, display name, hashed
				session token, Stripe customer/subscription IDs, and API key hashes. You can export every stored
				account row or permanently delete your account (and burn active transfers) at any time.
			</li>
		</ul>
		<p class="text-xs text-ink-muted">
			Questions about privacy? Email
			<a href={`mailto:${SUPPORT_CHANNELS.supportEmail}`} class="font-mono text-teal underline">
				{SUPPORT_CHANNELS.supportEmail}
			</a>.
		</p>
	</section>
</PublicPage>
