import { createHash } from 'node:crypto';
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { expect, test as base, type Page } from '@playwright/test';
import { SiteServer } from '../server.ts';

async function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = createNetServer();
		srv.once('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const addr = srv.address();
			const port = typeof addr === 'object' && addr ? addr.port : 0;
			srv.close(() => resolve(port));
		});
	});
}

async function readIncomingBody(req: IncomingMessage): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	return chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks);
}

interface StoredTapTransfer {
	authHashHex: string;
	chunkSize: number;
	totalChunks: number;
	requiresPassphrase: boolean;
	encryptedManifestB64: string;
	manifestIvB64: string;
	chunks: Map<number, Buffer>;
}

type TamperMode = 'none' | 'bit-flip' | 'swap-chunks' | 'truncate-final';

/**
 * Real wire-level HTTP tap proxy in front of `SiteServer`.
 * Captures every HTTP URL, header set, and raw request body sent by Chromium,
 * Firefox, or WebKit (even with an active Service Worker), and hosts the
 * adversarial `/_ff-tap/**` transfer relay with injectable tamper modes.
 */
class WireTapProxy {
	readonly url: string;
	readonly server: Server;
	readonly urls: string[] = [];
	readonly headers: string[] = [];
	readonly bodies: Buffer[] = [];
	readonly store = new Map<string, StoredTapTransfer>();
	tamperMode: TamperMode = 'none';

	constructor(
		readonly port: number,
		readonly upstreamUrl: string
	) {
		this.url = `http://127.0.0.1:${port}`;
		this.server = createHttpServer((req, res) => {
			void this.#handle(req, res);
		});
	}

	async start(): Promise<void> {
		await new Promise<void>((resolve, reject) => {
			this.server.once('error', reject);
			this.server.listen(this.port, '127.0.0.1', () => resolve());
		});
	}

	async stop(): Promise<void> {
		await new Promise<void>((resolve) => {
			this.server.closeAllConnections();
			this.server.close(() => resolve());
		});
	}

	resetTap(): void {
		this.urls.length = 0;
		this.headers.length = 0;
		this.bodies.length = 0;
		this.store.clear();
		this.tamperMode = 'none';
	}

	async #handle(req: IncomingMessage, res: import('node:http').ServerResponse): Promise<void> {
		const rawUrl = req.url ?? '/';
		const method = (req.method ?? 'GET').toUpperCase();
		const body =
			method === 'GET' || method === 'HEAD' ? Buffer.alloc(0) : await readIncomingBody(req);

		this.urls.push(`${method} ${rawUrl}`);
		this.headers.push(JSON.stringify(req.headers));
		if (body.byteLength > 0) this.bodies.push(body);

		if (rawUrl.startsWith('/_ff-tap/')) {
			const rel = rawUrl.slice('/_ff-tap'.length);
			const createMatch = /^\/transfers\/([^/]+)$/.exec(rel);
			if (method === 'POST' && createMatch) {
				const id = createMatch[1]!;
				const parsed = JSON.parse(body.toString('utf8')) as Omit<StoredTapTransfer, 'chunks'>;
				this.store.set(id, { ...parsed, chunks: new Map() });
				res.writeHead(201, { 'content-type': 'application/json', 'cache-control': 'no-store' });
				res.end('{"ok":true}');
				return;
			}

			const chunkMatch = /^\/transfers\/([^/]+)\/chunks\/(\d+)$/.exec(rel);
			if (method === 'PUT' && chunkMatch) {
				const id = chunkMatch[1]!;
				const idx = Number(chunkMatch[2]);
				this.store.get(id)!.chunks.set(idx, Buffer.from(body));
				res.writeHead(204, { 'cache-control': 'no-store' });
				res.end();
				return;
			}

			const metaMatch = /^\/transfers\/([^/]+)\/meta$/.exec(rel);
			if (method === 'GET' && metaMatch) {
				const id = metaMatch[1]!;
				const item = this.store.get(id)!;
				const payload = JSON.stringify({
					encryptedManifestB64: item.encryptedManifestB64,
					manifestIvB64: item.manifestIvB64,
					totalChunks: item.totalChunks,
					chunkSize: item.chunkSize
				});
				res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
				res.end(payload);
				return;
			}

			if (method === 'GET' && chunkMatch) {
				const id = chunkMatch[1]!;
				const idx = Number(chunkMatch[2]);
				const item = this.store.get(id)!;

				if (this.tamperMode === 'truncate-final' && idx === item.totalChunks - 1) {
					res.writeHead(404, { 'cache-control': 'no-store' });
					res.end('truncated');
					return;
				}

				const serveIdx =
					this.tamperMode === 'swap-chunks' ? (idx === 0 ? 1 : idx === 1 ? 0 : idx) : idx;
				const raw = Buffer.from(item.chunks.get(serveIdx)!);
				if (this.tamperMode === 'bit-flip' && idx === 1) {
					raw[0] = raw[0]! ^ 0x01;
				}
				res.writeHead(200, {
					'content-type': 'application/octet-stream',
					'cache-control': 'no-store',
					'content-length': String(raw.byteLength)
				});
				res.end(raw);
				return;
			}

			res.writeHead(404, { 'cache-control': 'no-store' });
			res.end('not found');
			return;
		}

		// Forward everything else transparently to the real built Node server.
		const upstreamRes = await fetch(`${this.upstreamUrl}${rawUrl}`, {
			method,
			headers: {
				accept: req.headers.accept ?? '*/*',
				'user-agent': req.headers['user-agent'] ?? 'fileferry-crypto-check'
			}
		});
		const outHeaders: Record<string, string> = {};
		upstreamRes.headers.forEach((value, key) => {
			if (key !== 'content-encoding' && key !== 'transfer-encoding' && key !== 'content-length') {
				outHeaders[key] = value;
			}
		});
		const outBody = Buffer.from(await upstreamRes.arrayBuffer());
		outHeaders['content-length'] = String(outBody.byteLength);
		res.writeHead(upstreamRes.status, outHeaders);
		res.end(method === 'HEAD' ? undefined : outBody);
	}
}

const test = base.extend<object, { site: SiteServer; tapProxy: WireTapProxy }>({
	site: [
		// eslint-disable-next-line no-empty-pattern
		async ({}, use) => {
			const port = await freePort();
			const server = new SiteServer(port);
			await server.start();
			try {
				await use(server);
			} finally {
				await server.stop();
			}
		},
		{ scope: 'worker' }
	],
	tapProxy: [
		async ({ site }, use) => {
			const port = await freePort();
			const tap = new WireTapProxy(port, site.url);
			await tap.start();
			try {
				await use(tap);
			} finally {
				await tap.stop();
			}
		},
		{ scope: 'worker' }
	]
});

async function waitForHarnessAndSw(page: Page, url: string): Promise<void> {
	await page.goto(url);
	await page.locator('[data-harness-ready="true"]').waitFor({ state: 'attached', timeout: 15_000 });

	// Wait for the SvelteKit Service Worker to activate and claim control (required in Firefox/WebKit).
	await page.evaluate(async () => {
		if (!('serviceWorker' in navigator)) {
			throw new Error('navigator.serviceWorker unavailable');
		}
		const reg =
			(await navigator.serviceWorker.getRegistration('/')) ??
			(await navigator.serviceWorker.register('/service-worker.js', {
				type: 'module',
				scope: '/'
			}));
		await navigator.serviceWorker.ready;
		if (!navigator.serviceWorker.controller && reg.active) {
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, 5_000);
				navigator.serviceWorker.addEventListener(
					'controllerchange',
					() => {
						clearTimeout(timer);
						resolve();
					},
					{ once: true }
				);
			});
		}
		if (!navigator.serviceWorker.controller) {
			location.reload();
		}
	});

	await page.locator('[data-harness-ready="true"]').waitFor({ state: 'attached', timeout: 15_000 });
	const hasController = await page.evaluate(() => Boolean(navigator.serviceWorker?.controller));
	expect(hasController).toBe(true);
}

test.describe('P1.5 · Cryptographic network-tap proof & /crypto-files.json', () => {
	test('serves verified SHA-256 /crypto-files.json with no-store matching every live asset byte-for-byte', async ({
		site,
		request
	}) => {
		const res = await request.get(`${site.url}/crypto-files.json`);
		expect(res.status()).toBe(200);
		expect(res.headers()['cache-control']).toBe('no-store');

		const manifest = (await res.json()) as {
			version: number;
			algorithm: string;
			files: Array<{ path: string; sha256: string; bytes: number }>;
		};
		expect(manifest.version).toBe(1);
		expect(manifest.algorithm).toBe('SHA-256');
		expect(manifest.files.length).toBeGreaterThan(5);
		expect(manifest.files.some((f) => f.path === '/service-worker.js')).toBe(true);
		expect(manifest.files.some((f) => f.path.endsWith('.css'))).toBe(true);

		for (const entry of manifest.files) {
			const assetRes = await request.get(`${site.url}${entry.path}`);
			expect(assetRes.status(), `fetch ${entry.path}`).toBe(200);
			const body = await assetRes.body();
			expect(body.byteLength, `length ${entry.path}`).toBe(entry.bytes);
			const actualHash = createHash('sha256').update(body).digest('hex');
			expect(actualHash, `sha256 ${entry.path}`).toBe(entry.sha256);
		}
	});

	test('runs 100% of crypto-vectors.json inside the real browser engine and Web Worker', async ({
		page,
		site
	}) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await page.goto(`${site.url}/crypto-check`);
		await page.locator('[data-harness-ready="true"]').waitFor({ state: 'attached' });

		const report = await page.evaluate(async () => {
			const h = (
				window as unknown as {
					__ffCryptoCheck: {
						runVectors: () => Promise<{
							positivePassed: number;
							negativePassed: number;
							usingWorker: boolean;
						}>;
					};
				}
			).__ffCryptoCheck;
			return await h.runVectors();
		});

		expect(pageErrors).toEqual([]);
		expect(report.usingWorker).toBe(true);
		expect(report.positivePassed).toBeGreaterThanOrEqual(7);
		expect(report.negativePassed).toBe(7);
	});

	test('proves zero-knowledge network isolation, zero SW CacheStorage/IndexedDB transfer persistence, and proxy tamper refusals', async ({
		page,
		site,
		tapProxy
	}) => {
		tapProxy.resetTap();
		const consoleMessages: string[] = [];
		page.on('console', (msg) => consoleMessages.push(msg.text()));

		await waitForHarnessAndSw(page, `${tapProxy.url}/crypto-check`);

		const canaries = {
			passphrase: 'CANARY-PASSPHRASE-9173',
			folderPath: 'CANARY-FOLDER-X9',
			filename: 'CANARY-SECRET-FILENAME.txt',
			mime: 'text/x-canary-fileferry',
			note: 'CANARY-NOTE-DO-NOT-LEAK-4821',
			plaintext:
				'CANARY-PLAINTEXT-PAYLOAD-ALPHA-OMEGA-7731 :: ' +
				'Zero-knowledge multi-chunk streaming verification payload. '.repeat(6)
		};

		const uploadRes = await page.evaluate(
			async ({ endpointBase, c }) => {
				const h = (
					window as unknown as {
						__ffCryptoCheck: {
							uploadTransfer: (input: unknown) => Promise<{
								transferId: string;
								keyBase64Url: string;
								totalChunks: number;
								verifyWords: string[];
								usingWorker: boolean;
							}>;
						};
					}
				).__ffCryptoCheck;
				return await h.uploadTransfer({
					endpointBase,
					transferId: 'ff_tap_proof_000001',
					passphrase: c.passphrase,
					note: c.note,
					chunkSize: 128,
					files: [{ path: `${c.folderPath}/${c.filename}`, mime: c.mime, text: c.plaintext }]
				});
			},
			{ endpointBase: `${tapProxy.url}/_ff-tap`, c: canaries }
		);

		expect(uploadRes.usingWorker).toBe(true);
		expect(uploadRes.totalChunks).toBeGreaterThanOrEqual(3);

		// Navigate with `#k=` strictly in URL fragment and stream-decrypt through the REAL Service Worker!
		await page.goto(`${tapProxy.url}/crypto-check#k=${uploadRes.keyBase64Url}`);
		await page.locator('[data-harness-ready="true"]').waitFor({ state: 'attached' });

		const downloadRes = await page.evaluate(
			async ({ endpointBase, passphrase }) => {
				const h = (
					window as unknown as {
						__ffCryptoCheck: {
							downloadViaServiceWorker: (input: unknown) => Promise<{
								strategy: string;
								bytesWritten: number;
								filename: string;
								swHeaders: Record<string, string>;
								downloadedText: string;
								manifestPaths: string[];
								manifestNote: string | null;
								verifyWords: string[];
							}>;
						};
					}
				).__ffCryptoCheck;
				return await h.downloadViaServiceWorker({
					endpointBase,
					transferId: 'ff_tap_proof_000001',
					passphrase
				});
			},
			{ endpointBase: `${tapProxy.url}/_ff-tap`, passphrase: canaries.passphrase }
		);

		expect(downloadRes.strategy).toBe('service-worker');
		expect(downloadRes.downloadedText).toBe(canaries.plaintext);
		expect(downloadRes.manifestPaths).toEqual([`${canaries.folderPath}/${canaries.filename}`]);
		expect(downloadRes.manifestNote).toBe(canaries.note);
		expect(downloadRes.verifyWords).toEqual(uploadRes.verifyWords);
		expect(downloadRes.swHeaders['cache-control']).toBe('no-store');
		expect(downloadRes.swHeaders['x-content-type-options']).toBe('nosniff');
		expect(downloadRes.swHeaders['content-disposition']).toContain('attachment;');
		expect(downloadRes.swHeaders['content-disposition']).toContain(canaries.filename);

		// ZERO-KNOWLEDGE WIRE-LEVEL NETWORK-TAP PROOF:
		// Assert #k=, passphrase, filename, folder path, MIME, note, and plaintext NEVER
		// appeared in any HTTP URL, header, body, browser console log, or server log!
		expect(tapProxy.urls.some((u) => u.includes('/_ff-tap/transfers/ff_tap_proof_000001'))).toBe(
			true
		);
		expect(tapProxy.bodies.length).toBeGreaterThanOrEqual(4); // metadata + 3+ chunks

		const forbiddenStrings = [
			uploadRes.keyBase64Url,
			canaries.passphrase,
			canaries.folderPath,
			canaries.filename,
			canaries.mime,
			canaries.note,
			'CANARY-PLAINTEXT-PAYLOAD-ALPHA-OMEGA-7731'
		];

		const combinedWireAndLogs = [
			...tapProxy.urls,
			...tapProxy.headers,
			...consoleMessages,
			site.output
		].join('\n');

		for (const secret of forbiddenStrings) {
			expect(combinedWireAndLogs, `leaked "${secret}" in URL/headers/logs`).not.toContain(secret);
			const needle = Buffer.from(secret, 'utf8');
			for (const body of tapProxy.bodies) {
				expect(body.includes(needle), `leaked "${secret}" in HTTP wire body`).toBe(false);
			}
		}

		// ZERO-CACHE PROOF: CacheStorage & IndexedDB must contain zero transfer data!
		const storage = await page.evaluate(async () => {
			const h = (
				window as unknown as {
					__ffCryptoCheck: {
						inspectClientStorage: () => Promise<{
							cacheNames: string[];
							cachedUrls: string[];
							indexedDbNames: string[];
						}>;
					};
				}
			).__ffCryptoCheck;
			return await h.inspectClientStorage();
		});
		expect(storage.indexedDbNames).toEqual([]);
		for (const cachedUrl of storage.cachedUrls) {
			expect(cachedUrl).not.toContain('/_ff-stream/');
			expect(cachedUrl).not.toContain('/_ff-tap/');
			expect(cachedUrl).not.toContain('/d/');
			expect(cachedUrl).not.toContain('/api/');
		}

		// WIRE-LEVEL PROXY TAMPER PROOFS: 1-bit flip, chunk swap, and final-chunk truncation MUST abort cleanly!
		for (const mode of ['bit-flip', 'swap-chunks', 'truncate-final'] as const) {
			tapProxy.tamperMode = mode;
			const outcome = await page.evaluate(
				async ({ endpointBase, passphrase }) => {
					const h = (
						window as unknown as {
							__ffCryptoCheck: {
								downloadViaServiceWorker: (input: unknown) => Promise<unknown>;
							};
						}
					).__ffCryptoCheck;
					try {
						await h.downloadViaServiceWorker({
							endpointBase,
							transferId: 'ff_tap_proof_000001',
							passphrase
						});
						return { rejected: false, message: '' };
					} catch (err) {
						return {
							rejected: true,
							message: err instanceof Error ? err.message : String(err)
						};
					}
				},
				{ endpointBase: `${tapProxy.url}/_ff-tap`, passphrase: canaries.passphrase }
			);
			expect(outcome.rejected, `wire tamper mode "${mode}" must reject`).toBe(true);
		}
	});
});
