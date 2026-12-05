<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import PublicPage from '#lib/components/PublicPage.svelte';
	import { SUPPORT_CHANNELS } from '#lib/site/policies.js';
</script>

<PublicPage pageKey="support">
	<section class="grid gap-4 sm:grid-cols-2" aria-label="Direct contact channels">
		<article class="ff-card flex flex-col gap-3 p-5">
			<div class="flex items-center gap-2">
				<Icon name="ferry" size="sm" />
				<h2 class="text-lg font-semibold text-ink">General support &amp; billing</h2>
			</div>
			<p class="text-sm leading-relaxed text-ink-secondary">
				Need help with a transfer, a self-hosted deployment, or an optional Pro subscription? Send
				us an email directly:
			</p>
			<a
				href={`mailto:${SUPPORT_CHANNELS.supportEmail}`}
				class="ff-lcd font-semibold text-teal no-underline hover:underline"
			>
				{SUPPORT_CHANNELS.supportEmail}
			</a>
		</article>

		<article class="ff-card flex flex-col gap-3 p-5">
			<div class="flex items-center gap-2">
				<Icon name="shield" size="sm" />
				<h2 class="text-lg font-semibold text-ink">Security &amp; vulnerability reports</h2>
			</div>
			<p class="text-sm leading-relaxed text-ink-secondary">
				Report cryptographic flaws, CSP issues, or server vulnerabilities privately via GitHub
				Private Vulnerability Reporting or email:
			</p>
			<a
				href={`mailto:${SUPPORT_CHANNELS.securityEmail}`}
				class="ff-lcd font-semibold text-teal no-underline hover:underline"
			>
				{SUPPORT_CHANNELS.securityEmail}
			</a>
			<!-- eslint-disable svelte/no-navigation-without-resolve -- external GitHub URLs -->
			<div class="flex flex-wrap gap-2 pt-1">
				<a
					href={SUPPORT_CHANNELS.privateAdvisoryUrl}
					rel="noopener noreferrer"
					class="ff-btn ff-btn-secondary text-sm"
				>
					GitHub Private Advisory
				</a>
				<a
					href={SUPPORT_CHANNELS.securityPolicyUrl}
					rel="noopener noreferrer"
					class="ff-btn ff-btn-ghost text-sm"
				>
					SECURITY.md
				</a>
			</div>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</article>
	</section>

	<section class="ff-card flex flex-col gap-4 p-5 sm:p-6" aria-label="Public issue trackers">
		<h2 class="text-lg font-semibold text-ink">Bug reports &amp; feature requests</h2>
		<p class="text-sm leading-relaxed text-ink-secondary">
			For non-sensitive bugs, browser compatibility notes, or self-hosting feedback, open an issue
			on either mirror (both stay synchronized):
		</p>
		<!-- eslint-disable svelte/no-navigation-without-resolve -- external issue tracker URLs -->
		<div class="flex flex-wrap gap-3">
			<a
				href={SUPPORT_CHANNELS.githubIssuesUrl}
				rel="noopener noreferrer"
				class="ff-btn ff-btn-primary text-sm"
			>
				GitHub Issues
			</a>
			<a
				href={SUPPORT_CHANNELS.codebergIssuesUrl}
				rel="noopener noreferrer"
				class="ff-btn ff-btn-secondary text-sm"
			>
				Codeberg Issues
			</a>
		</div>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</section>
</PublicPage>
