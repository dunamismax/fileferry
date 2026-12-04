import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';

// In development the custom Node server owns /api and /healthz on another port.
// Vite forwards /api and /healthz so the browser stays same-origin.
const backend = process.env.FILEFERRY_BACKEND ?? 'http://127.0.0.1:4327';
const proxy = {
	'/api': { target: backend, changeOrigin: true },
	'/healthz': { target: backend, changeOrigin: true }
};

// Compute SHA-256 CSP hashes for any inline pre-paint <script> in src/app.html
// (e.g. theme bootstrap) so script-src stays strict with zero 'unsafe-inline'.
function appHtmlScriptHashes(): `sha256-${string}`[] {
	const html = readFileSync(resolve(import.meta.dirname, 'src/app.html'), 'utf8');
	const hashes: `sha256-${string}`[] = [];
	for (const [, attrs, code] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
		if (/\ssrc=/.test(attrs)) continue;
		const digest = createHash('sha256').update(code).digest('base64');
		hashes.push(`sha256-${digest}`);
	}
	return hashes;
}

// SvelteKit's route announcer hides itself with an inline style attribute,
// which our strict CSP (`style-src 'self'`) blocks. Strip the attribute and
// hide `#svelte-announcer` via app.css instead; fail loudly if SvelteKit's
// markup changes.
function announcerWithoutInlineStyle(): Plugin {
	return {
		name: 'fileferry:announcer-without-inline-style',
		enforce: 'pre',
		transform(code, id) {
			if (!id.split('?')[0].endsWith('@sveltejs/kit/src/runtime/components/root.svelte')) return;
			const pattern = /(id="svelte-announcer"[^>]*?)\s+style="[^"]*"/;
			if (!pattern.test(code)) {
				throw new Error('SvelteKit root.svelte changed: re-check the announcer for inline styles.');
			}
			return code.replace(pattern, '$1');
		}
	};
}

export default defineConfig({
	plugins: [
		tailwindcss(),
		announcerWithoutInlineStyle(),
		sveltekit({
			compilerOptions: {
				// Force Svelte 5 runes mode for project files, excluding dependencies.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			// Strict hash CSP: zero 'wasm-unsafe-eval', zero inline styles.
			// SvelteKit adds the hash of its own startup script automatically;
			// appHtmlScriptHashes() whitelists the pre-paint theme bootstrap script.
			// Caddy must never set CSP on HTML or asset responses (AGENTS.md §8).
			csp: {
				mode: 'hash',
				directives: {
					'default-src': ['self'],
					'img-src': ['self', 'data:', 'blob:'],
					'style-src': ['self'],
					'script-src': ['self', ...appHtmlScriptHashes()],
					'connect-src': ['self'],
					'object-src': ['none'],
					'frame-ancestors': ['none'],
					'base-uri': ['self'],
					'form-action': ['self']
				}
			}
		})
	],
	build: {
		// Keep JS and SVG assets external so CSP stays strict and assets cache as immutable.
		assetsInlineLimit: (file) => (/\.(js|svg)$/.test(file) ? false : undefined)
	},
	server: { proxy },
	preview: { proxy },
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'unit',
					environment: 'node',
					include: [
						'src/**/*.{test,spec}.{js,ts}',
						'server/**/*.{test,spec}.ts',
						'scripts/**/*.spec.ts'
					],
					exclude: ['src/**/*.db.spec.ts', 'src/**/races.spec.ts']
				}
			},
			{
				extends: './vite.config.ts',
				test: {
					name: 'db',
					environment: 'node',
					include: ['src/**/*.db.spec.ts', 'src/**/races.spec.ts'],
					globalSetup: ['src/lib/server/db/vitest-global.ts'],
					setupFiles: ['src/lib/server/db/vitest-worker.ts'],
					maxWorkers: 4,
					sequence: { groupOrder: 1 },
					testTimeout: 30_000
				}
			}
		]
	}
});
