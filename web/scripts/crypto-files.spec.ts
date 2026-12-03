import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCryptoFilesManifest } from './crypto-files.js';

describe('P1.5 · scripts/crypto-files.js', () => {
	it('hashes every client JS, CSS, and Service Worker file deterministically and ignores .vite metadata', () => {
		const dir = mkdtempSync(join(tmpdir(), 'fileferry-cf-'));
		try {
			const client = join(dir, 'client');
			mkdirSync(join(client, '_app', 'immutable', 'entry'), { recursive: true });
			mkdirSync(join(client, '_app', 'immutable', 'assets'), { recursive: true });
			mkdirSync(join(client, '.vite'), { recursive: true });

			const swBody = 'self.addEventListener("fetch", () => {});';
			const jsBody = 'export const ok = true;';
			const cssBody = 'body{color:#fff}';

			writeFileSync(join(client, 'service-worker.js'), swBody);
			writeFileSync(join(client, '_app', 'immutable', 'entry', 'app.js'), jsBody);
			writeFileSync(join(client, '_app', 'immutable', 'assets', '0.css'), cssBody);
			writeFileSync(join(client, '.vite', 'manifest.js'), 'ignored');
			writeFileSync(join(client, 'favicon.svg'), '<svg/>');

			const { outPath, manifest } = buildCryptoFilesManifest(dir);
			expect(manifest.version).toBe(1);
			expect(manifest.algorithm).toBe('SHA-256');
			expect(manifest.files.map((f) => f.path)).toEqual([
				'/_app/immutable/assets/0.css',
				'/_app/immutable/entry/app.js',
				'/service-worker.js'
			]);

			const swEntry = manifest.files.find((f) => f.path === '/service-worker.js')!;
			expect(swEntry.sha256).toBe(createHash('sha256').update(swBody).digest('hex'));
			expect(swEntry.bytes).toBe(Buffer.byteLength(swBody));

			const written = JSON.parse(readFileSync(outPath, 'utf8'));
			expect(written).toEqual(manifest);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
