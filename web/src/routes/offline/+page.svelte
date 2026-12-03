<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
</script>

<svelte:head>
	<title>Offline · FileFerry</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-16">
	<section class="ff-vault p-8">
		<div class="mb-4 flex items-center gap-3">
			<span class="ff-tag ff-tag-amber">
				<Icon name="warning" size="sm" />
				Offline
			</span>
		</div>

		<h1 class="text-2xl font-semibold tracking-tight text-ink-strong">You are currently offline</h1>
		<p class="mt-3 text-sm leading-relaxed text-ink-muted">
			FileFerry never caches encrypted transfers on your device. Reconnect to the network to upload
			or decrypt files.
		</p>

		<div class="mt-6 flex flex-wrap gap-3">
			<a class="ff-btn ff-btn-primary" href={resolve('/')}>
				<Icon name="ferry" size="md" />
				Return to Cargo Bay
			</a>
		</div>
	</section>
</main>
