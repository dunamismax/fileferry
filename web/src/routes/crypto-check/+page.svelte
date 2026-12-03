<script lang="ts">
	import { onMount } from 'svelte';
	import {
		decodeBase64Url,
		encodeBase64Url,
		encodeMasterSecret,
		generateMasterSecret,
		parseKeyFragment
	} from '#lib/crypto/base64url.js';
	import { utf8Decode, utf8Encode } from '#lib/crypto/constants.js';
	import {
		buildManifest,
		hashFileStreams,
		parseManifest,
		serializeManifest
	} from '#lib/crypto/manifest.js';
	import { runCanonicalVectorSelfTest, type SelfTestReport } from '#lib/crypto/self-test.js';
	import { CryptoStreamError, sliceSourceIntoChunks } from '#lib/crypto/stream.js';
	import { CryptoWorkerClient } from '#lib/crypto/worker-client.js';
	import { createZipStream } from '#lib/crypto/zip-stream.js';
	import { saveDecryptedStream, SaveStreamError } from '#lib/transfer/save-stream.js';

	interface TapUploadInput {
		endpointBase: string;
		transferId: string;
		passphrase?: string;
		note?: string;
		chunkSize: number;
		files: Array<{ path: string; mime: string; text: string }>;
	}

	interface TapDownloadInput {
		endpointBase: string;
		transferId: string;
		passphrase?: string;
		downloadAsZip?: boolean;
		expectChunkCountOverride?: number;
	}

	interface TapDownloadOutput {
		strategy: string;
		bytesWritten: number;
		filename: string;
		swHeaders: Record<string, string>;
		downloadedText: string;
		manifestPaths: string[];
		manifestNote: string | null;
		verifyWords: string[];
	}

	interface BrowserCryptoHarness {
		runVectors: () => Promise<SelfTestReport>;
		uploadTransfer: (input: TapUploadInput) => Promise<{
			transferId: string;
			keyBase64Url: string;
			authHashHex: string;
			verifyWords: string[];
			totalChunks: number;
			usingWorker: boolean;
		}>;
		downloadViaServiceWorker: (input: TapDownloadInput) => Promise<TapDownloadOutput>;
		inspectClientStorage: () => Promise<{
			cacheNames: string[];
			cachedUrls: string[];
			indexedDbNames: string[];
		}>;
	}

	let running = $state(false);
	let report = $state<SelfTestReport | null>(null);
	let failure = $state<string | null>(null);
	let harnessReady = $state(false);

	async function runSelfTest(): Promise<void> {
		running = true;
		failure = null;
		try {
			report = await runCanonicalVectorSelfTest();
		} catch (error) {
			failure = error instanceof Error ? error.message : String(error);
		} finally {
			running = false;
		}
	}

	async function uploadTransfer(input: TapUploadInput) {
		const masterSecret = generateMasterSecret();
		const keyBase64Url = encodeMasterSecret(masterSecret);
		const worker = new CryptoWorkerClient();

		try {
			const session = await worker.initSession({
				transferId: input.transferId,
				masterSecret,
				usage: 'encrypt',
				passphrase: input.passphrase,
				pbkdf2Iterations: input.passphrase ? 20_000 : undefined
			});

			const encodedFiles = input.files.map((f) => ({
				path: f.path,
				mime: f.mime,
				bytes: utf8Encode(f.text)
			}));

			const hashed = await hashFileStreams(
				encodedFiles.map((f) => ({
					path: f.path,
					mime: f.mime,
					stream: [f.bytes]
				}))
			);

			const manifest = buildManifest({
				files: hashed.files,
				chunkSize: input.chunkSize,
				note: input.note,
				bundleSha256: hashed.bundleSha256
			});

			const { encryptedManifest, manifestIv } = await worker.encryptManifest({
				sessionId: session.sessionId,
				manifestBytes: serializeManifest(manifest)
			});

			// Upload opaque transfer metadata (zero plaintext, zero #k=).
			const createRes = await fetch(`${input.endpointBase}/transfers/${input.transferId}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					authHashHex: session.authHashHex,
					chunkSize: manifest.chunkSize,
					totalChunks: manifest.totalChunks,
					requiresPassphrase: Boolean(input.passphrase),
					encryptedManifestB64: encodeBase64Url(encryptedManifest),
					manifestIvB64: encodeBase64Url(manifestIv)
				})
			});
			if (!createRes.ok) {
				throw new Error(`Upload init failed: ${createRes.status}`);
			}

			let chunkIndex = 0;
			for await (const plainChunk of sliceSourceIntoChunks(
				encodedFiles.map((f) => f.bytes),
				manifest.chunkSize
			)) {
				const isFinal = chunkIndex === manifest.totalChunks - 1;
				const ciphertext = await worker.encryptChunk({
					sessionId: session.sessionId,
					chunkIndex,
					isFinal,
					plaintext: plainChunk,
					chunkSize: manifest.chunkSize,
					transferInput: true
				});
				const putRes = await fetch(
					`${input.endpointBase}/transfers/${input.transferId}/chunks/${chunkIndex}`,
					{
						method: 'PUT',
						headers: { 'content-type': 'application/octet-stream' },
						body: ciphertext
					}
				);
				if (!putRes.ok) {
					throw new Error(`Chunk ${chunkIndex} upload failed: ${putRes.status}`);
				}
				chunkIndex += 1;
			}

			await worker.closeSession(session.sessionId);
			return {
				transferId: input.transferId,
				keyBase64Url,
				authHashHex: session.authHashHex,
				verifyWords: [...session.verifyWords],
				totalChunks: manifest.totalChunks,
				usingWorker: worker.usingWorker
			};
		} finally {
			worker.terminate();
		}
	}

	async function downloadViaServiceWorker(input: TapDownloadInput): Promise<TapDownloadOutput> {
		const masterSecret = parseKeyFragment(window.location.hash);
		if (!masterSecret) {
			throw new Error('Missing #k= secret in URL fragment.');
		}

		const worker = new CryptoWorkerClient();
		try {
			const session = await worker.initSession({
				transferId: input.transferId,
				masterSecret,
				usage: 'decrypt',
				passphrase: input.passphrase,
				pbkdf2Iterations: input.passphrase ? 20_000 : undefined
			});

			const metaRes = await fetch(`${input.endpointBase}/transfers/${input.transferId}/meta`, {
				headers: { 'x-fileferry-auth': session.authProofBase64Url }
			});
			if (!metaRes.ok) {
				throw new Error(`Meta fetch failed: ${metaRes.status}`);
			}
			const meta = (await metaRes.json()) as {
				encryptedManifestB64: string;
				manifestIvB64: string;
				totalChunks: number;
				chunkSize: number;
			};

			const plainManifestBytes = await worker.decryptManifest({
				sessionId: session.sessionId,
				encryptedManifest: decodeBase64Url(meta.encryptedManifestB64),
				manifestIv: decodeBase64Url(meta.manifestIvB64)
			});
			const manifest = parseManifest(plainManifestBytes);
			const totalChunks = input.expectChunkCountOverride ?? manifest.totalChunks;

			async function* decryptedChunkStream(): AsyncGenerator<Uint8Array<ArrayBuffer>> {
				for (let index = 0; index < totalChunks; index++) {
					const chunkRes = await fetch(
						`${input.endpointBase}/transfers/${input.transferId}/chunks/${index}`
					);
					if (chunkRes.status === 404) {
						throw new CryptoStreamError(
							'missing_final_chunk',
							`Stream truncated at chunk ${index} of ${totalChunks}.`
						);
					}
					if (!chunkRes.ok) {
						throw new Error(`Chunk ${index} fetch failed: ${chunkRes.status}`);
					}
					const ct = new Uint8Array(await chunkRes.arrayBuffer());
					const isFinal = index === totalChunks - 1;
					const pt = await worker.decryptChunk({
						sessionId: session.sessionId,
						chunkIndex: index,
						isFinal,
						ciphertext: ct,
						chunkSize: manifest.chunkSize,
						transferInput: true
					});
					yield pt;
				}
			}

			const firstFile = manifest.files[0]!;
			const source = input.downloadAsZip
				? createZipStream([
						{
							path: firstFile.path,
							size: manifest.totalSize,
							stream: decryptedChunkStream()
						}
					])
				: decryptedChunkStream();

			let swHeaders: Record<string, string> = {};
			let fetchedBytes = new Uint8Array(0);
			let fetchError: Error | null = null;
			let swFetchPromise: Promise<void> | null = null;

			// Route through the REAL active Service Worker `/_ff-stream/<token>` URL!
			const result = await saveDecryptedStream({
				filename: input.downloadAsZip ? 'bundle.zip' : firstFile.path,
				mime: input.downloadAsZip ? 'application/zip' : firstFile.mime,
				size: input.downloadAsZip ? undefined : manifest.totalSize,
				preferredStrategy: 'service-worker',
				source,
				env: {
					triggerStreamDownload: (url) => {
						swFetchPromise = (async () => {
							try {
								const res = await fetch(url);
								if (!res.ok) {
									throw new Error(`SW stream returned ${res.status}`);
								}
								swHeaders = Object.fromEntries(res.headers.entries());
								fetchedBytes = new Uint8Array(await res.arrayBuffer());
							} catch (err) {
								fetchError = err instanceof Error ? err : new Error(String(err));
							}
						})();
						return () => {};
					}
				}
			});

			await swFetchPromise;
			if (fetchError) {
				throw fetchError;
			}

			await worker.closeSession(session.sessionId);
			return {
				strategy: result.strategy,
				bytesWritten: result.bytesWritten,
				filename: result.filename,
				swHeaders,
				downloadedText: input.downloadAsZip ? '' : utf8Decode(fetchedBytes),
				manifestPaths: manifest.files.map((f) => f.path),
				manifestNote: manifest.note ?? null,
				verifyWords: [...session.verifyWords]
			};
		} catch (error) {
			if (error instanceof SaveStreamError && error.cause instanceof CryptoStreamError) {
				throw error.cause;
			}
			throw error;
		} finally {
			worker.terminate();
		}
	}

	async function inspectClientStorage() {
		const cacheNames = typeof caches !== 'undefined' ? await caches.keys() : [];
		const cachedUrls: string[] = [];
		for (const name of cacheNames) {
			const cache = await caches.open(name);
			const reqs = await cache.keys();
			for (const req of reqs) {
				cachedUrls.push(req.url);
			}
		}

		const indexedDbNames: string[] = [];
		if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
			const dbs = await indexedDB.databases();
			for (const db of dbs) {
				if (db.name) indexedDbNames.push(db.name);
			}
		}
		return { cacheNames, cachedUrls, indexedDbNames };
	}

	onMount(() => {
		const harness: BrowserCryptoHarness = {
			runVectors: runCanonicalVectorSelfTest,
			uploadTransfer,
			downloadViaServiceWorker,
			inspectClientStorage
		};
		(window as unknown as { __ffCryptoCheck?: BrowserCryptoHarness }).__ffCryptoCheck = harness;
		harnessReady = true;
	});
</script>

<svelte:head>
	<title>Crypto Verification · FileFerry</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="mx-auto max-w-2xl px-6 py-14">
	<section class="ff-vault p-8" data-harness-ready={harnessReady ? 'true' : 'false'}>
		<div class="mb-4 flex items-center gap-2">
			<span class="ff-tag ff-tag-teal">Container v1</span>
			<span class="ff-tag">WebCrypto + Worker</span>
		</div>

		<h1 class="text-2xl font-semibold tracking-tight text-ink-strong">
			In-Browser Cryptographic Verification
		</h1>
		<p class="mt-2 text-sm text-ink-muted">
			Runs FileFerry Container v1 canonical test vectors directly in this browser's native WebCrypto
			engine and dedicated Web Worker.
		</p>

		<div class="mt-6">
			<button type="button" class="ff-btn ff-btn-primary" disabled={running} onclick={runSelfTest}>
				{running ? 'Running vectors…' : 'Run Container v1 Self-Test'}
			</button>
		</div>

		{#if report}
			<div class="ff-alert ff-alert-teal mt-6" role="status">
				<p class="font-mono text-sm">
					Verified {report.positivePassed} positive vectors and {report.negativePassed} negative tamper
					proofs (worker={String(report.usingWorker)}).
				</p>
			</div>
		{/if}

		{#if failure}
			<div class="ff-alert ff-alert-crimson mt-6" role="alert">
				<p class="font-mono text-sm">{failure}</p>
			</div>
		{/if}
	</section>
</main>
