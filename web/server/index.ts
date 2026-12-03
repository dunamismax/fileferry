// Start the FileFerry Node server: `node build/start.js` (`pnpm start`) after
// `pnpm build`, or `node server/index.ts`.
//
// Environment:
//   PORT, HOST                            bind address (4327 and 127.0.0.1 by default)
//   FILEFERRY_BUILD_DIR                   adapter-node build directory
//   FILEFERRY_MODE                        'selfhost' (default) or 'hosted'
//   FILEFERRY_CANDIDATE=1                 read-only release candidate (no reaper, no mutations, no secret creation)
//   FILEFERRY_SECRET_FILE / FILEFERRY_SECRET  site secret for keyed network hashing & signing
//   FILEFERRY_ALLOWED_ORIGINS             comma-separated extra allowed origins for unsafe API requests
//   FILEFERRY_BLOB_DIR                    local ciphertext storage directory (checked by /healthz)
//   FILEFERRY_APPLE_APP_IDS               comma-separated Apple Universal Link app IDs
//   FILEFERRY_ANDROID_PACKAGE             Android App Links package name
//   FILEFERRY_ANDROID_SHA256_CERT_FINGERPRINTS  comma-separated Android signing cert fingerprints
//   DATABASE_URL                          PostgreSQL 18 connection URL
//   SHUTDOWN_TIMEOUT                      seconds SIGTERM waits for active requests (10)
//   ORIGIN, PROTOCOL_HEADER, HOST_HEADER, ADDRESS_HEADER, XFF_DEPTH,
//   BODY_SIZE_LIMIT                       read by SvelteKit's adapter-node handler

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRuntime } from '../src/lib/server/api/runtime.ts';
import { createApiHttpHandler } from './api.ts';
import { androidAppFrom, appleAppIdsFrom, createApp, type Handler } from './app.ts';

const here = import.meta.dirname;
const build = resolve(
	process.env.FILEFERRY_BUILD_DIR ??
		(existsSync(resolve(here, 'handler.js')) ? here : resolve(here, '..', 'build'))
);
const { handler } = (await import(pathToFileURL(resolve(build, 'handler.js')).href)) as {
	handler: Handler;
};

function readRevision(file: string): string | null {
	if (!existsSync(file)) return null;
	const revision = readFileSync(file, 'utf8').split('\n')[0].trim();
	return /^[0-9a-f]{40}$/.test(revision) ? revision : null;
}

const port = Number(process.env.PORT ?? 4327);
const host = process.env.HOST ?? '127.0.0.1';
const candidate = process.env.FILEFERRY_CANDIDATE === '1';

const runtime = createRuntime(process.env, { candidate });
if (!candidate) await runtime.start();

const cryptoFilesPath = resolve(build, 'crypto-files.json');
const cryptoFiles = existsSync(cryptoFilesPath) ? readFileSync(cryptoFilesPath, 'utf8') : null;

const app = createApp({
	handler,
	api: createApiHttpHandler({
		router: runtime.api,
		site: runtime.site,
		rateLimiter: runtime.rateLimiter
	}),
	revision: readRevision(resolve(build, '..', 'REVISION')),
	checks: runtime.checks,
	cryptoFiles,
	appleAppIds: appleAppIdsFrom(process.env.FILEFERRY_APPLE_APP_IDS),
	androidApp: androidAppFrom(
		process.env.FILEFERRY_ANDROID_PACKAGE,
		process.env.FILEFERRY_ANDROID_SHA256_CERT_FINGERPRINTS
	),
	shutdownTimeoutMs: Number(process.env.SHUTDOWN_TIMEOUT ?? 10) * 1000
});

app.server.listen(port, host, () => {
	const modeLabel = candidate ? ' [candidate read-only]' : '';
	console.log(`FileFerry listening on http://${host}:${port}${modeLabel}`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
	process.once(signal, () => {
		console.log(`${signal}: finishing open requests`);
		app
			.close()
			.then(() => runtime.close())
			.then(
				() => process.exit(0),
				(error: unknown) => {
					console.error(error instanceof Error ? error.name : 'shutdown error');
					process.exit(1);
				}
			);
	});
}
