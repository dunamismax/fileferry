// Start the FileFerry Node server: `node build/start.js` (`pnpm start`) after
// `pnpm build`, or `node server/index.ts`.
//
// Environment:
//   PORT, HOST              bind address (4327 and 127.0.0.1 by default)
//   FILEFERRY_BUILD_DIR     adapter-node build directory
//   SHUTDOWN_TIMEOUT        seconds SIGTERM waits for active requests (10)
//   ORIGIN, PROTOCOL_HEADER, HOST_HEADER, ADDRESS_HEADER, XFF_DEPTH,
//   BODY_SIZE_LIMIT         read by SvelteKit's adapter-node handler

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkDatabase, createPool } from '../src/lib/server/db/pool.ts';
import { createApp, type Handler, type HealthCheck } from './app.ts';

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
const pool = process.env.DATABASE_URL ? createPool(process.env.DATABASE_URL) : null;
const checks: Record<string, HealthCheck> = pool ? { database: () => checkDatabase(pool) } : {};

const app = createApp({
	handler,
	revision: readRevision(resolve(build, '..', 'REVISION')),
	checks,
	shutdownTimeoutMs: Number(process.env.SHUTDOWN_TIMEOUT ?? 10) * 1000
});

app.server.listen(port, host, () => {
	console.log(`FileFerry listening on http://${host}:${port}`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
	process.once(signal, () => {
		console.log(`${signal}: finishing open requests`);
		app
			.close()
			.then(() => pool?.end())
			.then(
				() => process.exit(0),
				(error: unknown) => {
					console.error(error instanceof Error ? error.name : 'shutdown error');
					process.exit(1);
				}
			);
	});
}
