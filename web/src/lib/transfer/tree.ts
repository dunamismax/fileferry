// Folder tree builder and safe opt-in preview classifier for decrypted manifests (P3.3).

import type { ManifestFileV1 } from '#lib/crypto/manifest.js';

export const MAX_PREVIEW_BYTES = 16 * 1024 * 1024; // 16 MiB

export type SafePreviewKind = 'image' | 'text' | null;

export interface TreeFileNode {
	kind: 'file';
	name: string;
	path: string;
	file: ManifestFileV1;
}

export interface TreeFolderNode {
	kind: 'folder';
	name: string;
	path: string;
	fileCount: number;
	totalSize: number;
	children: TreeNode[];
}

export type TreeNode = TreeFolderNode | TreeFileNode;

const SAFE_IMAGE_MIMES = new Set([
	'image/png',
	'image/jpeg',
	'image/webp',
	'image/gif',
	'image/avif',
	'image/bmp',
	'image/svg+xml'
]);

const SAFE_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg']);

const SAFE_TEXT_MIMES = new Set([
	'text/plain',
	'text/markdown',
	'text/csv',
	'text/tab-separated-values',
	'text/css',
	'application/json',
	'application/xml',
	'text/xml'
]);

const SAFE_TEXT_EXTS = new Set([
	'txt',
	'md',
	'markdown',
	'csv',
	'tsv',
	'json',
	'yaml',
	'yml',
	'toml',
	'ini',
	'log',
	'env',
	'ts',
	'tsx',
	'js',
	'jsx',
	'mjs',
	'cjs',
	'svelte',
	'css',
	'scss',
	'sql',
	'sh',
	'rs',
	'go',
	'py',
	'rb',
	'c',
	'h',
	'cpp',
	'java',
	'kt',
	'swift',
	'xml'
]);

// Explicitly never preview active web documents as HTML (render only as plain text if ever,
// or keep HTML/XHTML download-only to prevent any confusion).
const NEVER_PREVIEW_MIMES = new Set(['text/html', 'application/xhtml+xml']);
const NEVER_PREVIEW_EXTS = new Set(['html', 'htm', 'xhtml', 'mhtml']);

function fileExtension(path: string): string {
	const base = path.split('/').pop() ?? path;
	const dot = base.lastIndexOf('.');
	return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * Classifies whether a decrypted manifest file is eligible for safe opt-in preview
 * (`<= 16 MiB` raster/SVG images rendered strictly inside `<img>`, or plain text
 * rendered strictly as textContent inside `<pre>`). Zero active HTML/script execution.
 */
export function classifySafePreview(
	file: Pick<ManifestFileV1, 'path' | 'mime' | 'size'>
): SafePreviewKind {
	if (file.size <= 0 || file.size > MAX_PREVIEW_BYTES) return null;
	const mime = (file.mime || '').split(';')[0]?.trim().toLowerCase() ?? '';
	const ext = fileExtension(file.path);

	if (NEVER_PREVIEW_MIMES.has(mime) || NEVER_PREVIEW_EXTS.has(ext)) {
		return null;
	}
	if (SAFE_IMAGE_MIMES.has(mime) || SAFE_IMAGE_EXTS.has(ext)) {
		return 'image';
	}
	if (SAFE_TEXT_MIMES.has(mime) || SAFE_TEXT_EXTS.has(ext)) {
		return 'text';
	}
	return null;
}

export function previewImageMime(file: Pick<ManifestFileV1, 'path' | 'mime'>): string {
	const mime = (file.mime || '').split(';')[0]?.trim().toLowerCase() ?? '';
	if (SAFE_IMAGE_MIMES.has(mime)) return mime;
	switch (fileExtension(file.path)) {
		case 'png':
			return 'image/png';
		case 'jpg':
		case 'jpeg':
			return 'image/jpeg';
		case 'webp':
			return 'image/webp';
		case 'gif':
			return 'image/gif';
		case 'avif':
			return 'image/avif';
		case 'bmp':
			return 'image/bmp';
		case 'svg':
			return 'image/svg+xml';
		default:
			return 'application/octet-stream';
	}
}

interface MutableFolder {
	name: string;
	path: string;
	folders: Map<string, MutableFolder>;
	files: TreeFileNode[];
}

function finalizeFolder(dir: MutableFolder): TreeFolderNode {
	const childFolders = Array.from(dir.folders.values())
		.sort((a, b) => a.name.localeCompare(b.name))
		.map(finalizeFolder);
	const childFiles = [...dir.files].sort((a, b) => a.name.localeCompare(b.name));
	const children: TreeNode[] = [...childFolders, ...childFiles];

	let fileCount = childFiles.length;
	let totalSize = childFiles.reduce((sum, f) => sum + f.file.size, 0);
	for (const folder of childFolders) {
		fileCount += folder.fileCount;
		totalSize += folder.totalSize;
	}

	return {
		kind: 'folder',
		name: dir.name,
		path: dir.path,
		fileCount,
		totalSize,
		children
	};
}

/**
 * Converts a flat sanitized `ManifestFileV1[]` list into a deterministic folder tree
 * (folders first alphabetically, then files alphabetically).
 */
export function buildFileTree(files: readonly ManifestFileV1[]): TreeNode[] {
	const root: MutableFolder = {
		name: '',
		path: '',
		folders: new Map(),
		files: []
	};

	for (const file of files) {
		const segments = file.path.split('/').filter(Boolean);
		if (segments.length === 0) continue;

		let cursor = root;
		for (let i = 0; i < segments.length - 1; i += 1) {
			const seg = segments[i]!;
			const folderPath = segments.slice(0, i + 1).join('/');
			let next = cursor.folders.get(seg);
			if (!next) {
				next = { name: seg, path: folderPath, folders: new Map(), files: [] };
				cursor.folders.set(seg, next);
			}
			cursor = next;
		}
		cursor.files.push({
			kind: 'file',
			name: segments[segments.length - 1]!,
			path: file.path,
			file
		});
	}

	return finalizeFolder(root).children;
}
