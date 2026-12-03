import { defineConfig } from 'vite';

// Bundles the custom Node entry (server/index.ts) beside the adapter-node
// build into build/start.js so a release runs without node_modules.
export default defineConfig({
	build: {
		ssr: true,
		outDir: 'build',
		emptyOutDir: false,
		target: 'node26',
		minify: false,
		rollupOptions: {
			input: {
				start: 'server/index.ts',
				migrate: 'scripts/db-migrate.ts'
			},
			output: {
				entryFileNames: '[name].js',
				chunkFileNames: 'server-chunks/[name]-[hash].js',
				format: 'esm'
			}
		}
	},
	ssr: { noExternal: true, target: 'node' }
});
