<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import PublicPage from '#lib/components/PublicPage.svelte';
	import {
		CRYPTO_POLICY,
		PRIVACY_POLICY,
		SITE_ORIGIN,
		SUPPORT_CHANNELS
	} from '#lib/site/policies.js';
	import { formatBytes } from '#lib/transfer/format.js';
	import type { PageData } from './$types.js';

	let { data }: { data: PageData } = $props();

	let liveStatus = $state<'idle' | 'checking' | 'ok' | 'error'>('idle');
	let liveMessage = $state('');

	async function verifyLiveManifest(): Promise<void> {
		if (liveStatus === 'checking') return;
		liveStatus = 'checking';
		liveMessage = 'Fetching /crypto-files.json and verifying live client assets…';
		try {
			const res = await fetch(CRYPTO_POLICY.cryptoFilesPath, { cache: 'no-store' });
			if (!res.ok) {
				liveStatus = 'error';
				liveMessage = `Server returned HTTP ${res.status} for ${CRYPTO_POLICY.cryptoFilesPath}.`;
				return;
			}
			const manifest = (await res.json()) as {
				version: number;
				algorithm: string;
				files: Array<{ path: string; sha256: string; bytes: number }>;
			};
			if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
				liveStatus = 'error';
				liveMessage = 'Manifest contained zero asset entries.';
				return;
			}
			const sample =
				manifest.files.find((f) => f.path === '/service-worker.js') ?? manifest.files[0]!;
			const assetRes = await fetch(sample.path, { cache: 'no-store' });
			if (!assetRes.ok) {
				liveStatus = 'error';
				liveMessage = `Unable to fetch ${sample.path} for SHA-256 check.`;
				return;
			}
			const buf = await assetRes.arrayBuffer();
			const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
			const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
			if (hex !== sample.sha256) {
				liveStatus = 'error';
				liveMessage = `SHA-256 mismatch on ${sample.path}!`;
				return;
			}
			liveStatus = 'ok';
			liveMessage = `Verified ${manifest.files.length} published asset hashes (live SHA-256 of ${sample.path} matches ${hex.slice(0, 16)}…).`;
		} catch {
			liveStatus = 'error';
			liveMessage = 'Could not reach /crypto-files.json from this browser.';
		}
	}
</script>

<PublicPage pageKey="security">
	<section class="ff-card flex flex-col gap-4 p-5 sm:p-6" aria-label="Threat model">
		<div class="flex items-center gap-2">
			<Icon name="shield" size="sm" />
			<h2 class="text-lg font-semibold text-ink">Threat model</h2>
		</div>
		<p class="text-sm leading-relaxed text-ink-secondary">
			FileFerry is designed under the assumption that the server, object storage bucket, reverse
			proxy, and network path between sender and recipient may be observed or compromised. Plaintext
			file contents, filenames, MIME types, folder trees, and sender notes never leave the browser.
			There is <strong>zero plaintext fallback</strong> — if WebCrypto is unavailable, encryption refuses
			to run.
		</p>
		<ul class="grid gap-3 text-sm text-ink-secondary sm:grid-cols-2">
			<li class="rounded-md border border-border bg-well p-3.5">
				<strong class="block text-ink">Strict Content-Security-Policy</strong>
				<span>
					<code>script-src 'self'</code> with hash-mode bootstrap, zero
					<code>'wasm-unsafe-eval'</code>, zero inline styles, and
					<code>Permissions-Policy: {PRIVACY_POLICY.permissionsPolicy}</code>.
				</span>
			</li>
			<li class="rounded-md border border-border bg-well p-3.5">
				<strong class="block text-ink">Path &amp; preview isolation</strong>
				<span>
					Every decrypted path is sanitized against <code>../</code> zip-slip, control characters, and
					RTL overrides. Safe previews are strictly opt-in and never execute untrusted HTML or scripts.
				</span>
			</li>
		</ul>
	</section>

	<section class="ff-card flex flex-col gap-4 p-5 sm:p-6" aria-label="Container v1 cipher suite">
		<div class="flex items-center gap-2">
			<Icon name="vault-lock" size="sm" />
			<h2 class="text-lg font-semibold text-ink">
				FileFerry Container v{CRYPTO_POLICY.containerVersion} cipher suite
			</h2>
		</div>
		<dl class="grid gap-3 text-sm sm:grid-cols-2">
			<div class="rounded-md border border-border bg-well p-3.5">
				<dt class="ff-lcd-label">Authenticated encryption</dt>
				<dd class="mt-1 font-mono text-ink">
					{CRYPTO_POLICY.cipherSuite} ({CRYPTO_POLICY.gcmIvBytes}-byte nonce, {CRYPTO_POLICY.gcmTagBytes}-byte
					tag)
				</dd>
			</div>
			<div class="rounded-md border border-border bg-well p-3.5">
				<dt class="ff-lcd-label">Key derivation</dt>
				<dd class="mt-1 font-mono text-ink">
					{CRYPTO_POLICY.keyDerivation} from {CRYPTO_POLICY.masterKeyBits}-bit #k= secret
				</dd>
			</div>
			<div class="rounded-md border border-border bg-well p-3.5">
				<dt class="ff-lcd-label">STREAM chunk geometry</dt>
				<dd class="mt-1 font-mono text-ink">
					{CRYPTO_POLICY.chunkSizeLabel} ({CRYPTO_POLICY.chunkSizeBytes.toLocaleString('en-US')} B) plaintext
					chunks
				</dd>
			</div>
			<div class="rounded-md border border-border bg-well p-3.5">
				<dt class="ff-lcd-label">Optional passphrase mixing</dt>
				<dd class="mt-1 font-mono text-ink">
					{CRYPTO_POLICY.passphraseKdf} · {CRYPTO_POLICY.pbkdf2IterationsLabel} iterations (Web Worker)
				</dd>
			</div>
			<div class="rounded-md border border-border bg-well p-3.5">
				<dt class="ff-lcd-label">Out-of-band fingerprint</dt>
				<dd class="mt-1 font-mono text-ink">
					{CRYPTO_POLICY.verifyWordCount} words · {CRYPTO_POLICY.verifyWordlistName}
				</dd>
			</div>
			<div class="rounded-md border border-border bg-well p-3.5">
				<dt class="ff-lcd-label">Online brute-force lockout</dt>
				<dd class="mt-1 font-mono text-ink">
					Max {CRYPTO_POLICY.maxAuthFailures} failed K_auth proofs → immediate burn
				</dd>
			</div>
		</dl>
	</section>

	<section
		class="ff-card flex flex-col gap-4 p-5 sm:p-6"
		aria-label="Verifiable web bundle manifest"
		data-testid="crypto-files-section"
	>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<div class="flex items-center gap-2">
				<Icon name="check" size="sm" />
				<h2 class="text-lg font-semibold text-ink">
					Verifiable web bundle (<code>{CRYPTO_POLICY.cryptoFilesPath}</code>)
				</h2>
			</div>
			<!-- eslint-disable svelte/no-navigation-without-resolve -- served directly by Node server ahead of SvelteKit -->
			<a
				href={CRYPTO_POLICY.cryptoFilesPath}
				class="ff-btn ff-btn-ghost min-h-9 px-3 py-1.5 font-mono text-xs"
			>
				Open raw JSON
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</div>

		<p class="text-sm leading-relaxed text-ink-secondary">
			Every production build publishes <code>{CRYPTO_POLICY.cryptoFilesPath}</code> with
			<code>Cache-Control: no-store</code>, listing the SHA-256 digest and exact byte length of
			every JavaScript module, stylesheet, Web Worker, and Service Worker served by this server. You
			can reproduce the build from the open-source Git commit reported by <code>/healthz</code> and compare
			every hash independently.
		</p>

		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<pre
			class="ff-lcd text-xs"
			tabindex="0"
			aria-label="Shell commands to verify /crypto-files.json"><code
				>curl -sS {SITE_ORIGIN}{CRYPTO_POLICY.cryptoFilesPath}
curl -sS {SITE_ORIGIN}/service-worker.js | sha256sum</code
			></pre>

		<div class="flex flex-col gap-3">
			<div>
				<button
					type="button"
					class="ff-btn ff-btn-secondary text-sm"
					disabled={liveStatus === 'checking'}
					onclick={() => void verifyLiveManifest()}
				>
					<Icon name="shield" size="sm" />
					<span>
						{liveStatus === 'checking' ? 'Verifying hashes…' : 'Verify live /crypto-files.json'}
					</span>
				</button>
			</div>
			{#if liveStatus === 'ok'}
				<div class="ff-alert ff-alert-teal" role="status">
					<Icon name="check" size="sm" />
					<span>{liveMessage}</span>
				</div>
			{:else if liveStatus === 'error'}
				<div class="ff-alert ff-alert-crimson" role="alert">
					<Icon name="warning" size="sm" />
					<span>{liveMessage}</span>
				</div>
			{/if}
		</div>

		{#if data.cryptoFiles && data.cryptoFiles.files.length > 0}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				class="overflow-x-auto rounded-md border border-border"
				tabindex="0"
				role="region"
				aria-label="Published SHA-256 asset hashes"
			>
				<table class="w-full border-collapse text-left font-mono text-xs">
					<thead class="border-b border-border bg-surface-raised text-ink-muted">
						<tr>
							<th class="px-3 py-2 font-semibold">Asset path</th>
							<th class="px-3 py-2 font-semibold">Size</th>
							<th class="px-3 py-2 font-semibold">SHA-256</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-border bg-well text-ink">
						{#each data.cryptoFiles.files as item (item.path)}
							<tr>
								<td class="px-3 py-2 break-all">{item.path}</td>
								<td class="px-3 py-2 whitespace-nowrap text-ink-secondary">
									{formatBytes(item.bytes)}
								</td>
								<td class="px-3 py-2 break-all text-ink-secondary">{item.sha256}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<p class="ff-lcd text-xs text-ink-secondary">
				Production asset manifest is generated at build time (<code>pnpm build</code>) and served at
				<code>{CRYPTO_POLICY.cryptoFilesPath}</code>.
			</p>
		{/if}
	</section>

	<section class="ff-card flex flex-col gap-3 p-5 sm:p-6" aria-label="Vulnerability disclosure">
		<h2 class="text-lg font-semibold text-ink">Reporting a security vulnerability</h2>
		<p class="text-sm leading-relaxed text-ink-secondary">
			Please report cryptographic, zero-knowledge isolation, or server vulnerabilities privately via
			GitHub Private Vulnerability Reporting or email
			<a href={`mailto:${SUPPORT_CHANNELS.securityEmail}`} class="font-mono text-teal underline">
				{SUPPORT_CHANNELS.securityEmail}
			</a>
			rather than opening a public issue.
		</p>
		<!-- eslint-disable svelte/no-navigation-without-resolve -- external GitHub URLs -->
		<div class="flex flex-wrap gap-3 pt-1">
			<a
				href={SUPPORT_CHANNELS.securityPolicyUrl}
				rel="noopener noreferrer"
				class="ff-btn ff-btn-secondary text-sm"
			>
				Read SECURITY.md
			</a>
			<a
				href={SUPPORT_CHANNELS.privateAdvisoryUrl}
				rel="noopener noreferrer"
				class="ff-btn ff-btn-ghost text-sm"
			>
				Open Private Security Advisory
			</a>
		</div>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</section>
</PublicPage>
