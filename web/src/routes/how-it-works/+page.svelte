<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import PublicPage from '#lib/components/PublicPage.svelte';
	import { CRYPTO_POLICY } from '#lib/site/policies.js';
</script>

<PublicPage pageKey="how-it-works">
	<section
		class="grid gap-4 sm:grid-cols-2"
		aria-label="Four-step zero-knowledge transfer lifecycle"
	>
		<article class="ff-card flex flex-col gap-3 p-5">
			<div class="flex items-center justify-between gap-2">
				<span class="ff-tag ff-tag-teal">Step 1 · Browser Key</span>
				<Icon name="key" size="sm" />
			</div>
			<h2 class="text-lg font-semibold text-ink">256-bit secret stays in #k=</h2>
			<p class="text-sm leading-relaxed text-ink-secondary">
				When you drop files into the Cargo Bay, your browser generates a fresh
				{CRYPTO_POLICY.masterKeyBits}-bit random secret ({CRYPTO_POLICY.masterKeyBase64UrlLength}
				base64url characters). Using <strong>{CRYPTO_POLICY.keyDerivation}</strong> salted with the
				transfer ID, it derives non-extractable keys for metadata, chunk payloads, a non-secret
				download proof (<code>K_auth</code>), and a {CRYPTO_POLICY.verifyWordCount}-word BIP-39
				fingerprint.
			</p>
			<p class="font-mono text-xs text-ink-muted">
				https://fileferry.app/d/&lt;id&gt;#k=&lt;never sent over HTTP&gt;
			</p>
		</article>

		<article class="ff-card flex flex-col gap-3 p-5">
			<div class="flex items-center justify-between gap-2">
				<span class="ff-tag ff-tag-teal">Step 2 · STREAM AEAD</span>
				<Icon name="vault-lock" size="sm" />
			</div>
			<h2 class="text-lg font-semibold text-ink">
				{CRYPTO_POLICY.chunkSizeLabel} authenticated chunks
			</h2>
			<p class="text-sm leading-relaxed text-ink-secondary">
				Every file, filename, MIME type, folder structure, and optional note is encrypted in a Web
				Worker using <strong>{CRYPTO_POLICY.cipherSuite}</strong> before upload. Each
				{CRYPTO_POLICY.chunkSizeLabel} chunk binds its transfer ID, chunk index, and final-chunk flag
				into both its {CRYPTO_POLICY.gcmIvBytes}-byte nonce and AAD — making chunk reordering,
				truncation, or cross-transfer substitution cryptographically impossible.
			</p>
		</article>

		<article class="ff-card flex flex-col gap-3 p-5">
			<div class="flex items-center justify-between gap-2">
				<span class="ff-tag ff-tag-amber">Step 3 · Atomic Burn</span>
				<Icon name="burn" size="sm" />
			</div>
			<h2 class="text-lg font-semibold text-ink">Link previews never burn files</h2>
			<p class="text-sm leading-relaxed text-ink-secondary">
				Messaging apps and link unfurlers cannot read <code>#k=</code> and never decrement your
				download counter. Reading encrypted metadata requires proof of <code>K_auth</code>
				(constant-time checked, locked and burned after {CRYPTO_POLICY.maxAuthFailures} invalid attempts).
				Starting a download reserves an atomic PostgreSQL lease so multi-gigabyte transfers finish cleanly
				even on the final slot.
			</p>
		</article>

		<article class="ff-card flex flex-col gap-3 p-5">
			<div class="flex items-center justify-between gap-2">
				<span class="ff-tag ff-tag-ok">Step 4 · O(1) Stream</span>
				<Icon name="download" size="sm" />
			</div>
			<h2 class="text-lg font-semibold text-ink">Constant-memory decrypt &amp; wipe</h2>
			<p class="text-sm leading-relaxed text-ink-secondary">
				Recipients decrypt and verify each {CRYPTO_POLICY.chunkSizeLabel} chunk before a single byte is
				written to disk — directly via the File System Access API on Chromium, or via a zero-cache streaming
				Service Worker on Firefox and Safari. Multi-file drops support both on-the-fly streaming ZIPs
				and single-file random-access downloads. Once downloads hit the cap or expiry passes, ciphertext
				is wiped immediately.
			</p>
		</article>
	</section>

	<section
		class="ff-card flex flex-col gap-4 p-5 sm:p-6"
		aria-label="Browser versus server visibility"
	>
		<h2 class="text-lg font-semibold text-ink">What your browser sees vs. what the server sees</h2>
		<div class="grid gap-4 sm:grid-cols-2">
			<div class="rounded-md border border-border bg-surface-raised p-4">
				<h3 class="font-mono text-xs font-semibold tracking-wider text-teal uppercase">
					Strictly client-side (never transmitted)
				</h3>
				<ul class="mt-2.5 flex flex-col gap-1.5 text-sm text-ink-secondary">
					<li>• Master secret (<code>#k=</code>) and optional passphrase</li>
					<li>• File contents and streaming plaintext bytes</li>
					<li>• Filenames, MIME types, and folder paths</li>
					<li>• Optional sender notes and file counts</li>
					<li>• {CRYPTO_POLICY.verifyWordCount}-word BIP-39 verification code</li>
				</ul>
			</div>
			<div class="rounded-md border border-border bg-surface-raised p-4">
				<h3 class="font-mono text-xs font-semibold tracking-wider text-ink-muted uppercase">
					Server-side while live (wiped on burn/expiry)
				</h3>
				<ul class="mt-2.5 flex flex-col gap-1.5 text-sm text-ink-secondary">
					<li>• Opaque random transfer ID</li>
					<li>• Authenticated ciphertext chunks + encrypted manifest</li>
					<li>• Total ciphertext byte size and chunk count</li>
					<li>• SHA-256 hashes of <code>K_auth</code> and early-burn token</li>
					<li>• Download count/cap and expiry timestamp</li>
				</ul>
			</div>
		</div>

		<div class="flex flex-wrap items-center gap-3 pt-2">
			<a href={resolve('/')} class="ff-btn ff-btn-primary">
				<Icon name="vault-lock" size="sm" />
				<span>Try the Cargo Bay</span>
			</a>
			<a href={resolve('/security')} class="ff-btn ff-btn-secondary">
				<Icon name="shield" size="sm" />
				<span>Read the security model &amp; bundle hashes</span>
			</a>
		</div>
	</section>
</PublicPage>
