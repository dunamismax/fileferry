<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import PublicPage from '#lib/components/PublicPage.svelte';
	import {
		CRYPTO_POLICY,
		LICENSE_NAME,
		PRIVACY_POLICY,
		SUPPORT_CHANNELS
	} from '#lib/site/policies.js';
</script>

<PublicPage pageKey="self-host">
	<section
		class="ff-card flex flex-col gap-4 p-5 sm:p-6"
		aria-label="60-second Docker Compose quickstart"
	>
		<div class="flex flex-wrap items-center justify-between gap-2">
			<div class="flex items-center gap-2">
				<Icon name="ferry" size="sm" />
				<h2 class="text-lg font-semibold text-ink">60-second Docker Compose quickstart</h2>
			</div>
			<span class="ff-tag ff-tag-ok">{LICENSE_NAME} · Zero paywalls</span>
		</div>
		<p class="text-sm leading-relaxed text-ink-secondary">
			FileFerry runs cleanly on any 1 GB VPS, home server, or Raspberry Pi 4/5 using prebuilt
			multi-arch (<code>linux/amd64</code>, <code>linux/arm64</code>) images published to
			<code>{SUPPORT_CHANNELS.dockerImageRef}</code>. Only standard HTTPS ports (<code>80/tcp</code>
			and <code>443/tcp+udp</code>) are required. Accounts and billing stay completely off by
			default.
		</p>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<pre class="ff-lcd text-xs" tabindex="0" aria-label="Docker Compose quickstart commands"><code
				>git clone {SUPPORT_CHANNELS.githubRepoUrl}.git
cd fileferry/deploy/docker
cp .env.example .env
# Edit .env: set FILEFERRY_DOMAIN and POSTGRES_PASSWORD (openssl rand -hex 24)
docker compose up -d
./doctor.sh</code
			></pre>
		<p class="text-xs text-ink-muted">
			Prefer building locally from source? Run <code>docker compose up -d --build</code> instead of pulling
			prebuilt images.
		</p>
	</section>

	<section
		class="grid gap-4 sm:grid-cols-2"
		aria-label="Self-hosting verification and storage options"
	>
		<article class="ff-card flex flex-col gap-3 p-5">
			<h2 class="text-lg font-semibold text-ink">End-to-end <code>./doctor.sh</code> checks</h2>
			<p class="text-sm leading-relaxed text-ink-secondary">
				Every self-hosted install includes <code>./doctor.sh</code> to verify:
			</p>
			<ul class="flex flex-col gap-1.5 text-sm text-ink-secondary">
				<li>• Automatic HTTPS certificates and strict security headers</li>
				<li>• Zero Caddy access logs and preserved 304 CSP headers</li>
				<li>• <code>/healthz</code> readiness (PostgreSQL 18 + blob storage)</li>
				<li>• Root-only secret file permissions</li>
				<li>• Live encrypted upload, download, and burn round-trip</li>
			</ul>
		</article>

		<article class="ff-card flex flex-col gap-3 p-5">
			<h2 class="text-lg font-semibold text-ink">Local disk or S3 / R2 / MinIO</h2>
			<p class="text-sm leading-relaxed text-ink-secondary">
				By default, FileFerry stores {CRYPTO_POLICY.chunkSizeLabel} encrypted chunks atomically on local
				disk (<code>{PRIVACY_POLICY.blobStoragePath}</code>) with zero external services. Need
				high-throughput object storage? Set <code>STORAGE_BACKEND=s3</code> to enable the pure-Node AWS
				SigV4 backend for Cloudflare R2, AWS S3, Backblaze B2, or MinIO — including direct presigned chunk
				uploads and downloads.
			</p>
			<p class="font-mono text-xs text-ink-muted">
				Always exclude ciphertext directories and buckets from snapshots/backups so burned files
				vanish.
			</p>
		</article>
	</section>

	<section
		class="ff-card flex flex-col gap-3 p-5 sm:p-6"
		aria-label="Operator limits and source links"
	>
		<h2 class="text-lg font-semibold text-ink">Tune your own limits</h2>
		<p class="text-sm leading-relaxed text-ink-secondary">
			In self-host mode (<code>FILEFERRY_MODE=selfhost</code>), set
			<code>FILEFERRY_MAX_BYTES</code>, <code>FILEFERRY_MAX_RETENTION_SECONDS</code>, and
			<code>FILEFERRY_MAX_DOWNLOADS</code> (or <code>unlimited</code>) in <code>.env</code> to match your
			hardware and team policy.
		</p>
		<!-- eslint-disable svelte/no-navigation-without-resolve -- external repository URLs -->
		<div class="flex flex-wrap gap-3 pt-1">
			<a
				href={SUPPORT_CHANNELS.githubRepoUrl}
				rel="noopener noreferrer"
				class="ff-btn ff-btn-secondary text-sm"
			>
				Browse source on GitHub
			</a>
			<a
				href={SUPPORT_CHANNELS.codebergRepoUrl}
				rel="noopener noreferrer"
				class="ff-btn ff-btn-ghost text-sm"
			>
				Browse mirror on Codeberg
			</a>
		</div>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</section>
</PublicPage>
