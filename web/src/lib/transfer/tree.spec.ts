import { describe, expect, it } from 'vitest';
import type { ManifestFileV1 } from '#lib/crypto/manifest.js';
import { buildFileTree, classifySafePreview, MAX_PREVIEW_BYTES } from './tree.ts';

const HASH = '0'.repeat(64);

function makeFile(path: string, size: number, mime = 'application/octet-stream'): ManifestFileV1 {
	return { path, size, mime, byteOffset: 0, sha256: HASH };
}

describe('recipient manifest folder tree and safe preview classifier', () => {
	it('builds nested folder trees with accurate folder totals and alphabetical sorting', () => {
		const tree = buildFileTree([
			makeFile('readme.md', 100, 'text/markdown'),
			makeFile('assets/logo.png', 500, 'image/png'),
			makeFile('assets/icons/lock.svg', 200, 'image/svg+xml'),
			makeFile('notes.txt', 50, 'text/plain')
		]);

		expect(tree.map((n) => `${n.kind}:${n.name}`)).toEqual([
			'folder:assets',
			'file:notes.txt',
			'file:readme.md'
		]);

		const assets = tree[0];
		expect(assets?.kind).toBe('folder');
		if (assets?.kind === 'folder') {
			expect(assets.fileCount).toBe(2);
			expect(assets.totalSize).toBe(700);
			expect(assets.children.map((n) => `${n.kind}:${n.name}`)).toEqual([
				'folder:icons',
				'file:logo.png'
			]);
		}
	});

	it('allows safe images and plain text up to 16 MiB and blocks HTML/oversized files', () => {
		expect(classifySafePreview(makeFile('photo.png', 1024, 'image/png'))).toBe('image');
		expect(classifySafePreview(makeFile('vector.svg', 512, 'image/svg+xml'))).toBe('image');
		expect(classifySafePreview(makeFile('notes.txt', 256, 'text/plain'))).toBe('text');
		expect(classifySafePreview(makeFile('config.json', 256, 'application/json'))).toBe('text');

		// HTML documents, binaries, empty files, and > 16 MiB files must never be previewed.
		expect(classifySafePreview(makeFile('index.html', 256, 'text/html'))).toBeNull();
		expect(
			classifySafePreview(makeFile('payload.bin', 256, 'application/octet-stream'))
		).toBeNull();
		expect(classifySafePreview(makeFile('empty.txt', 0, 'text/plain'))).toBeNull();
		expect(
			classifySafePreview(makeFile('huge.png', MAX_PREVIEW_BYTES + 1, 'image/png'))
		).toBeNull();
	});
});
