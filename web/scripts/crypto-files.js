// Post-build generator emitting `build/crypto-files.json` with SHA-256 hashes
// of every JavaScript, stylesheet, and Service Worker file emitted into the
// client build (`build/client/`), served at `GET /crypto-files.json` with
// `cache-control: no-store` (D-8, P1.5).

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_BUILD_DIR = new URL('../build', import.meta.url).pathname;

/**
 * Computes deterministic SHA-256 manifest entries for every `.js` and `.css`
 * file under `clientDir` (excluding Vite internal `.vite/` metadata).
 * @param {string} clientDir
 */
export function collectCryptoFiles(clientDir) {
	if (!existsSync(clientDir)) {
		throw new Error(`Client build directory not found: ${clientDir}`);
	}

	const entries = [];
	const items = readdirSync(clientDir, { withFileTypes: true, recursive: true });
	for (const entry of items) {
		if (!entry.isFile()) continue;
		if (!entry.name.endsWith('.js') && !entry.name.endsWith('.css')) continue;

		const fullPath = join(entry.parentPath, entry.name);
		const rel = relative(clientDir, fullPath).split(sep).join('/');
		if (rel.startsWith('.vite/')) continue;

		const contents = readFileSync(fullPath);
		const sha256 = createHash('sha256').update(contents).digest('hex');
		entries.push({
			path: `/${rel}`,
			sha256,
			bytes: contents.byteLength
		});
	}

	entries.sort((a, b) => a.path.localeCompare(b.path));
	return entries;
}

export function buildCryptoFilesManifest(buildDir = DEFAULT_BUILD_DIR) {
	const clientDir = join(buildDir, 'client');
	const files = collectCryptoFiles(clientDir);

	const hasJs = files.some((f) => f.path.startsWith('/_app/immutable/') && f.path.endsWith('.js'));
	const hasCss = files.some(
		(f) => f.path.startsWith('/_app/immutable/') && f.path.endsWith('.css')
	);
	const hasSw = files.some((f) => f.path === '/service-worker.js');

	if (!hasJs || !hasCss || !hasSw) {
		throw new Error(
			`Incomplete client build for crypto-files.json (js=${hasJs}, css=${hasCss}, sw=${hasSw}).`
		);
	}

	const manifest = {
		version: 1,
		algorithm: 'SHA-256',
		files
	};

	const outPath = join(buildDir, 'crypto-files.json');
	writeFileSync(outPath, JSON.stringify(manifest, null, '\t') + '\n', 'utf8');
	return { outPath, manifest };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	const { manifest } = buildCryptoFilesManifest();
	console.log(`Wrote build/crypto-files.json (${manifest.files.length} hashed client assets).`);
}
