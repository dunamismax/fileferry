<svelte:head>
	<title>FileFerry — Zero-knowledge encrypted file transfer</title>
	<meta
		name="description"
		content="End-to-end encrypted ephemeral file transfer. Drag a file, share a #k= link the server never sees, and burn after download."
	/>
</svelte:head>

<main class="mx-auto flex min-h-svh max-w-3xl flex-col justify-center gap-6 px-6 py-12">
	<header class="flex flex-col gap-2">
		<p class="font-mono text-sm tracking-wider text-teal-300 uppercase">FileFerry · Phase 0</p>
		<h1 class="text-4xl font-semibold tracking-tight text-slate-100">
			Zero-knowledge encrypted file transfer
		</h1>
	</header>
	<p class="max-w-prose text-base text-slate-300">
		Every file, filename, folder structure, and optional note is encrypted in your browser with
		AES-256-GCM before a single byte leaves your device. The decryption secret stays strictly in the
		URL fragment.
	</p>
	<section
		aria-label="Platform status"
		class="rounded-xl border border-slate-700 bg-slate-900/80 p-5 text-sm text-slate-200"
	>
		<p class="font-mono text-xs tracking-wider text-teal-300 uppercase">Cargo Bay · Preparing</p>
		<p class="mt-2 text-slate-300">
			The Phase 0 shell is live. Client-side Container v1 encryption, atomic burn-after-download,
			and streaming multi-gigabyte transfers are rolling out next.
		</p>
	</section>
</main>
