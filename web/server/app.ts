// Custom FileFerry Node HTTP server: mounts `/api/*`, `/healthz`,
// `/crypto-files.json`, and `/.well-known/*` ahead of SvelteKit's adapter-node
// handler, with baseline security headers on every response.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { ApiHttpHandler } from './api.ts';

export type Handler = (req: IncomingMessage, res: ServerResponse, next?: () => void) => void;

/** A /healthz check: resolves true when healthy; a rejection counts as unhealthy. */
export type HealthCheck = () => Promise<boolean>;

export interface AndroidAppLinks {
	packageName: string;
	sha256CertFingerprints: readonly string[];
}

export interface Options {
	/** SvelteKit's request handler from build/handler.js. */
	handler: Handler;
	/** HTTP API handler for `/api/*`, mounted ahead of SvelteKit. */
	api?: ApiHttpHandler | null;
	/** Milliseconds a shutdown waits for open requests before forcing close. */
	shutdownTimeoutMs?: number;
	/** Commit SHA from the release's REVISION file, or null outside a release. */
	revision?: string | null;
	/** Named readiness checks included in /healthz (`"ok"` or `"error"`). */
	checks?: Record<string, HealthCheck>;
	/** Serialized `/crypto-files.json` bundle hash manifest, when present. */
	cryptoFiles?: string | null;
	/** Apple Universal Link app IDs (`<team>.com.fileferry.app`) for post-1.0 iOS app. */
	appleAppIds?: readonly string[];
	/** Android App Links package + SHA-256 cert fingerprints for post-1.0 Android app. */
	androidApp?: AndroidAppLinks | null;
}

/** Baseline security headers applied to every response. */
export const SECURITY_HEADERS: Record<string, string> = {
	'x-content-type-options': 'nosniff',
	'x-frame-options': 'DENY',
	'referrer-policy': 'strict-origin-when-cross-origin',
	'permissions-policy': 'camera=(), microphone=(), geolocation=()'
};

export const CRYPTO_FILES_PATH = '/crypto-files.json';
export const APPLE_SITE_ASSOCIATION_PATH = '/.well-known/apple-app-site-association';
export const ANDROID_ASSET_LINKS_PATH = '/.well-known/assetlinks.json';

const APPLE_APP_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/;
const ANDROID_PACKAGE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
const SHA256_FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

export function appleAppIdsFrom(raw: string | undefined): string[] {
	return (raw ?? '')
		.split(',')
		.map((id) => id.trim())
		.filter(Boolean);
}

export function androidAppFrom(
	packageName: string | undefined,
	fingerprints: string | undefined
): AndroidAppLinks | null {
	const pkg = packageName?.trim();
	const certs = (fingerprints ?? '')
		.split(',')
		.map((fp) => fp.trim().toUpperCase())
		.filter(Boolean);
	if (!pkg || certs.length === 0) return null;
	return { packageName: pkg, sha256CertFingerprints: certs };
}

export function appleSiteAssociation(appIds: readonly string[]): string {
	for (const id of appIds) {
		if (!APPLE_APP_ID.test(id)) throw new RangeError(`invalid Apple app ID: ${id}`);
	}
	return (
		JSON.stringify({
			applinks: {
				details: [
					{
						appIDs: [...appIds],
						components: [{ '/': '/d/*', comment: 'FileFerry encrypted transfer link' }]
					}
				]
			}
		}) + '\n'
	);
}

export function androidAssetLinks(app: AndroidAppLinks): string {
	if (!ANDROID_PACKAGE.test(app.packageName)) {
		throw new RangeError(`invalid Android package: ${app.packageName}`);
	}
	for (const fp of app.sha256CertFingerprints) {
		if (!SHA256_FINGERPRINT.test(fp)) {
			throw new RangeError(`invalid Android SHA-256 cert fingerprint: ${fp}`);
		}
	}
	return (
		JSON.stringify([
			{
				relation: ['delegate_permission/common.handle_all_urls'],
				target: {
					namespace: 'android_app',
					package_name: app.packageName,
					sha256_cert_fingerprints: [...app.sha256CertFingerprints]
				}
			}
		]) + '\n'
	);
}

export function isApiPath(path: string): boolean {
	return path === '/api' || path.startsWith('/api/');
}

export interface App {
	server: Server;
	/** Stop taking new requests, drain active ones up to shutdownTimeoutMs, then close. */
	close(): Promise<void>;
}

function pathOf(req: IncomingMessage): string {
	const url = req.url ?? '/';
	const end = url.search(/[?#]/);
	return end === -1 ? url : url.slice(0, end);
}

export function createApp({
	handler,
	api = null,
	shutdownTimeoutMs = 10_000,
	revision = null,
	checks = {},
	cryptoFiles = null,
	appleAppIds = [],
	androidApp = null
}: Options): App {
	const appleAssociation = appleAppIds.length > 0 ? appleSiteAssociation(appleAppIds) : null;
	const assetLinks = androidApp ? androidAssetLinks(androidApp) : null;
	let closing = false;

	function sendJsonText(
		req: IncomingMessage,
		res: ServerResponse,
		text: string,
		cacheControl: string
	): void {
		res.writeHead(200, {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': cacheControl,
			'content-length': String(Buffer.byteLength(text))
		});
		res.end(req.method === 'HEAD' ? undefined : text);
	}

	async function health(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const body: Record<string, string | null> = { status: 'ok', revision };
		let healthy = !closing;
		const entries = Object.entries(checks);
		const results = await Promise.all(
			entries.map(async ([name, check]) => {
				try {
					return [name, await check()] as const;
				} catch {
					return [name, false] as const;
				}
			})
		);
		for (const [name, ok] of results) {
			body[name] = ok ? 'ok' : 'error';
			if (!ok) healthy = false;
		}
		if (!healthy) body.status = 'error';
		const json = JSON.stringify(body) + '\n';
		res.writeHead(healthy ? 200 : 503, {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': 'no-store',
			'content-length': String(Buffer.byteLength(json))
		});
		res.end(req.method === 'HEAD' ? undefined : json);
	}

	const server = createServer((req, res) => {
		for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
			res.setHeader(name, value);
		}
		const path = pathOf(req);
		const isGetOrHead = req.method === 'GET' || req.method === 'HEAD';

		if (path === '/healthz' && isGetOrHead) {
			void health(req, res);
			return;
		}
		if (path === CRYPTO_FILES_PATH && cryptoFiles !== null && isGetOrHead) {
			sendJsonText(req, res, cryptoFiles, 'no-store');
			return;
		}
		if (path === APPLE_SITE_ASSOCIATION_PATH && appleAssociation !== null && isGetOrHead) {
			sendJsonText(req, res, appleAssociation, 'public, max-age=3600');
			return;
		}
		if (path === ANDROID_ASSET_LINKS_PATH && assetLinks !== null && isGetOrHead) {
			sendJsonText(req, res, assetLinks, 'public, max-age=3600');
			return;
		}
		if (api && isApiPath(path)) {
			void api(req, res);
			return;
		}
		handler(req, res);
	});

	async function close(): Promise<void> {
		closing = true;
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				server.closeAllConnections();
			}, shutdownTimeoutMs);
			timer.unref();
			server.close((error) => {
				clearTimeout(timer);
				if (error) reject(error);
				else resolve();
			});
			server.closeIdleConnections();
		});
	}

	return { server, close };
}
