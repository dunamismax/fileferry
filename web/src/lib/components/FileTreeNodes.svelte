<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import type { ManifestFileV1 } from '#lib/crypto/manifest.js';
	import { formatBytes, glyphForFile } from '#lib/transfer/format.js';
	import { classifySafePreview, type TreeNode } from '#lib/transfer/tree.js';
	import FileTreeNodes from './FileTreeNodes.svelte';

	interface FileTreeNodesProps {
		nodes: readonly TreeNode[];
		disabled?: boolean;
		busyPreviewPath?: string | null;
		onDownloadFile: (file: ManifestFileV1) => void;
		onPreviewFile: (file: ManifestFileV1) => void;
	}

	let {
		nodes,
		disabled = false,
		busyPreviewPath = null,
		onDownloadFile,
		onPreviewFile
	}: FileTreeNodesProps = $props();
</script>

<ul class="flex flex-col gap-2" aria-label="Decrypted transfer files">
	{#each nodes as node (node.kind === 'folder' ? `dir:${node.path}` : `file:${node.path}`)}
		{#if node.kind === 'folder'}
			<li class="rounded-md border border-border bg-surface-raised">
				<details open>
					<summary
						class="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 select-none"
					>
						<div class="flex min-w-0 items-center gap-2">
							<span class="shrink-0 text-amber">
								<Icon name="folder" size="sm" />
							</span>
							<span class="truncate font-mono text-xs font-semibold text-ink sm:text-sm">
								{node.name}/
							</span>
						</div>
						<span class="shrink-0 font-mono text-xs text-ink-muted">
							{node.fileCount}
							{node.fileCount === 1 ? 'file' : 'files'} ·
							{formatBytes(node.totalSize)}
						</span>
					</summary>
					<div class="border-t border-border p-2.5 pl-4">
						<FileTreeNodes
							nodes={node.children}
							{disabled}
							{busyPreviewPath}
							{onDownloadFile}
							{onPreviewFile}
						/>
					</div>
				</details>
			</li>
		{:else}
			{@const previewKind = classifySafePreview(node.file)}
			<li
				class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-well px-3 py-2.5"
			>
				<div class="flex min-w-0 items-center gap-2.5">
					<span class="shrink-0 text-teal">
						<Icon name={glyphForFile(node.file.path, node.file.mime)} size="sm" />
					</span>
					<div class="flex min-w-0 flex-col">
						<span
							class="truncate font-mono text-xs font-medium text-ink sm:text-sm"
							title={node.path}
						>
							{node.name}
						</span>
						<span class="font-mono text-xs text-ink-muted">
							{formatBytes(node.file.size)}
						</span>
					</div>
				</div>

				<div class="flex shrink-0 items-center gap-2">
					{#if previewKind}
						<button
							type="button"
							class="ff-btn ff-btn-ghost min-h-8 px-2.5 py-1 text-xs"
							disabled={disabled || busyPreviewPath !== null}
							aria-label={`Preview ${node.file.path}`}
							onclick={() => onPreviewFile(node.file)}
						>
							{busyPreviewPath === node.file.path ? 'Decrypting…' : 'Preview'}
						</button>
					{/if}
					<button
						type="button"
						class="ff-btn ff-btn-secondary min-h-8 px-2.5 py-1 text-xs"
						{disabled}
						aria-label={`Download ${node.file.path}`}
						onclick={() => onDownloadFile(node.file)}
					>
						<Icon name="download" size="sm" />
						<span>Download</span>
					</button>
				</div>
			</li>
		{/if}
	{/each}
</ul>
