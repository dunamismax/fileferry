/// <reference lib="webworker" />

// FileFerry Zero-Cache Streaming Download Service Worker.
//
// Strictly handles TWO things only (AGENTS.md §8, BUILD.md P1.4):
// 1. `/_ff-stream/<token>`: pull-driven MessageChannel streaming downloads for
//    Firefox, Safari, and Chromium fallback (`Cache-Control: no-store`,
//    `X-Content-Type-Options: nosniff`, RFC 5987 `Content-Disposition: attachment`,
//    ZERO bytes ever written to CacheStorage or IndexedDB).
// 2. Offline fallback: caches ONLY `/offline` and static build stylesheets/icons
//    for offline navigation (NEVER caches `/d/*`, `/api/*`, or transfer data).

import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import {
	type ClientToSwMessage,
	formatContentDisposition,
	safeDownloadMime,
	STREAM_TOKEN_RE,
	SW_PING_PATH,
	SW_STREAM_PREFIX,
	type SwRegisterStreamMessage,
	type SwToClientMessage
} from '../lib/transfer/stream-protocol.ts';

declare const self: ServiceWorkerGlobalScope;

const OFFLINE_CACHE = `ff-offline-${version}`;
const OFFLINE_URL = '/offline';
const STREAM_TTL_MS = 60_000;

interface PendingStream {
	port: MessagePort;
	filename: string;
	mime: string;
	size?: number;
	expiresAt: number;
}

const pendingStreams = new Map<string, PendingStream>();

function pruneExpiredStreams(): void {
	const now = Date.now();
	for (const [token, entry] of pendingStreams) {
		if (entry.expiresAt <= now) {
			pendingStreams.delete(token);
			try {
				entry.port.postMessage({ type: 'ff:cancel' } satisfies SwToClientMessage);
				entry.port.close();
			} catch {
				// Port already closed.
			}
		}
	}
}

function isOfflineAsset(pathname: string): boolean {
	if (
		pathname === OFFLINE_URL ||
		pathname === '/favicon.svg' ||
		pathname === '/manifest.webmanifest'
	) {
		return true;
	}
	if (pathname.startsWith('/icons/')) return true;
	if (pathname.startsWith('/_app/immutable/') && pathname.endsWith('.css')) return true;
	return false;
}

self.addEventListener('install', (event) => {
	const precache = [
		OFFLINE_URL,
		...immutable
			.map((item) => (item.path.startsWith('/') ? item.path : `/${item.path}`))
			.filter((path) => path.endsWith('.css')),
		...assets
			.map((item) => `/${item.path}`)
			.filter(
				(path) =>
					path === '/favicon.svg' || path === '/manifest.webmanifest' || path.startsWith('/icons/')
			)
	];

	event.waitUntil(
		caches
			.open(OFFLINE_CACHE)
			.then(async (cache) => {
				for (const asset of precache) {
					try {
						const res = await fetch(asset, { cache: 'reload' });
						if (res.ok) {
							await cache.put(asset, res);
						}
					} catch {
						// Ignore transient offline install failure for optional assets.
					}
				}
			})
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((k) => k !== OFFLINE_CACHE).map((k) => caches.delete(k)))
			)
			.then(() => self.clients.claim())
	);
});

self.addEventListener('message', (event) => {
	const data = event.data as SwRegisterStreamMessage | null | undefined;
	if (!data || data.type !== 'ff:register-stream') return;

	pruneExpiredStreams();

	const port = event.ports[0];
	if (!port || typeof data.token !== 'string' || !STREAM_TOKEN_RE.test(data.token)) {
		return;
	}

	pendingStreams.set(data.token, {
		port,
		filename:
			typeof data.filename === 'string' && data.filename.length > 0 ? data.filename : 'download',
		mime: safeDownloadMime(data.mime),
		size:
			typeof data.size === 'number' && Number.isSafeInteger(data.size) && data.size >= 0
				? data.size
				: undefined,
		expiresAt: Date.now() + STREAM_TTL_MS
	});

	port.postMessage({ type: 'ff:ready' } satisfies SwToClientMessage);
});

function createStreamingDownloadResponse(entry: PendingStream): Response {
	const { port, filename, mime, size } = entry;
	let closed = false;

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			port.onmessage = (event: MessageEvent<ClientToSwMessage>) => {
				if (closed) return;
				const msg = event.data;
				if (!msg) return;

				if (msg.type === 'ff:chunk') {
					controller.enqueue(new Uint8Array(msg.data));
				} else if (msg.type === 'ff:end') {
					closed = true;
					controller.close();
					port.postMessage({ type: 'ff:done' } satisfies SwToClientMessage);
					port.close();
				} else if (msg.type === 'ff:error') {
					closed = true;
					controller.error(new Error(msg.message || 'Decryption stream aborted.'));
					port.postMessage({ type: 'ff:done' } satisfies SwToClientMessage);
					port.close();
				}
			};
		},
		pull() {
			if (closed) return;
			port.postMessage({ type: 'ff:pull' } satisfies SwToClientMessage);
		},
		cancel() {
			if (closed) return;
			closed = true;
			try {
				port.postMessage({ type: 'ff:cancel' } satisfies SwToClientMessage);
				port.close();
			} catch {
				// Already closed.
			}
		}
	});

	const headers = new Headers({
		'content-type': mime,
		'content-disposition': formatContentDisposition(filename),
		'cache-control': 'no-store',
		'x-content-type-options': 'nosniff',
		'cross-origin-resource-policy': 'same-origin'
	});
	if (size !== undefined) {
		headers.set('content-length', String(size));
	}

	return new Response(stream, { status: 200, headers });
}

self.addEventListener('fetch', (event) => {
	const url = new URL(event.request.url);
	if (url.origin !== self.location.origin) return;

	// 1. Streaming download routes (`/_ff-stream/*`) — NEVER touch CacheStorage or IndexedDB.
	if (url.pathname === SW_PING_PATH) {
		event.respondWith(
			new Response(null, {
				status: 204,
				headers: { 'cache-control': 'no-store' }
			})
		);
		return;
	}

	if (url.pathname.startsWith(SW_STREAM_PREFIX)) {
		if (event.request.method !== 'GET') {
			event.respondWith(
				new Response('Method Not Allowed', {
					status: 405,
					headers: { 'cache-control': 'no-store' }
				})
			);
			return;
		}
		pruneExpiredStreams();
		const token = url.pathname.slice(SW_STREAM_PREFIX.length);
		const entry = pendingStreams.get(token);
		if (!entry) {
			event.respondWith(
				new Response('Download stream expired or unknown.', {
					status: 404,
					headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
				})
			);
			return;
		}
		pendingStreams.delete(token);
		event.respondWith(createStreamingDownloadResponse(entry));
		return;
	}

	// Never intercept or cache transfer pages, API calls, or bundle manifests.
	if (
		url.pathname.startsWith('/d/') ||
		url.pathname.startsWith('/api/') ||
		url.pathname === '/crypto-files.json' ||
		url.pathname === '/healthz'
	) {
		return;
	}

	// 2. Offline fallback for GET navigations and static offline assets only.
	if (event.request.method !== 'GET') return;

	if (event.request.mode === 'navigate') {
		event.respondWith(
			fetch(event.request).catch(async () => {
				const cached = await caches.match(OFFLINE_URL);
				if (cached) return cached;
				return new Response('FileFerry is offline. Reconnect to send or receive files.', {
					status: 503,
					headers: {
						'content-type': 'text/plain; charset=utf-8',
						'cache-control': 'no-store'
					}
				});
			})
		);
		return;
	}

	if (isOfflineAsset(url.pathname)) {
		event.respondWith(
			fetch(event.request).catch(async () => {
				const cached = await caches.match(event.request);
				if (cached) return cached;
				return new Response('', { status: 503, headers: { 'cache-control': 'no-store' } });
			})
		);
	}
});
