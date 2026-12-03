import { randomBytes } from 'node:crypto';
import { encodeBase64Url } from '../src/lib/crypto/base64url.ts';
import { utf8Encode } from '../src/lib/crypto/constants.ts';
import { deriveTransferKeys } from '../src/lib/crypto/hkdf.ts';
import { decryptChunk, encryptChunk, encryptManifest } from '../src/lib/crypto/stream.ts';
import { expect, sparePort, test } from './fixtures.ts';
import { SiteServer } from './server.ts';

test('serves GET /api/config and rejects cross-origin unsafe requests and oversized JSON bodies', async ({
	request,
	server
}) => {
	const cfgRes = await request.get('/api/config');
	expect(cfgRes.status()).toBe(200);
	expect(cfgRes.headers()['cache-control']).toBe('no-store');
	const cfg = await cfgRes.json();
	expect(cfg).toMatchObject({
		protocolVersion: 1,
		mode: 'selfhost',
		storageMode: 'proxy',
		chunkSizeBytes: 5_242_880,
		features: {
			accounts: false,
			billing: false,
			directUpload: false
		}
	});

	// Cross-origin POST must be refused with 403 before routing.
	const crossOrigin = await request.post('/api/config', {
		headers: { origin: 'https://evil.example' },
		data: {}
	});
	expect(crossOrigin.status()).toBe(403);
	expect(await crossOrigin.json()).toEqual({
		code: 'forbidden',
		message: 'Cross-origin request rejected.'
	});

	// Oversized JSON body (> 64 KiB) must be refused with 413.
	const oversized = await request.post('/api/nope', {
		headers: {
			origin: server.url,
			'content-type': 'application/json'
		},
		data: 'a'.repeat(65 * 1024)
	});
	expect(oversized.status()).toBe(413);
	expect((await oversized.json()).code).toBe('payload_too_large');

	// Unknown /api/* routes return JSON 404 rather than SvelteKit HTML.
	const notFound = await request.get('/api/does-not-exist');
	expect(notFound.status()).toBe(404);
	expect(await notFound.json()).toEqual({
		code: 'not_found',
		message: 'Unknown API route: /api/does-not-exist'
	});
});

// eslint-disable-next-line no-empty-pattern
test('rate limits per IPv6 /64 prefix and enforces candidate read-only mode', async ({}, testInfo) => {
	const port = sparePort(testInfo.parallelIndex) + 20;
	const limited = new SiteServer(port, {
		candidate: true,
		env: {
			FILEFERRY_RATE_LIMIT_MAX: '2',
			FILEFERRY_RATE_LIMIT_WINDOW_MS: '60000'
		}
	});
	await limited.start();
	try {
		// Candidate mode healthz answers 200.
		const health = await fetch(`${limited.url}/healthz`);
		expect(health.status).toBe(200);

		// Two hosts in the same IPv6 /64 share one rate-limit bucket (loopback XFF trusted).
		const r1 = await fetch(`${limited.url}/api/config`, {
			headers: { 'x-forwarded-for': '2001:db8:cafe:1::1' }
		});
		expect(r1.status).toBe(200);

		const r2 = await fetch(`${limited.url}/api/config`, {
			headers: { 'x-forwarded-for': '2001:db8:cafe:1::beef' }
		});
		expect(r2.status).toBe(200);

		const r3 = await fetch(`${limited.url}/api/config`, {
			headers: { 'x-forwarded-for': '2001:db8:cafe:1::9999' }
		});
		expect(r3.status).toBe(429);
		expect(Number(r3.headers.get('retry-after'))).toBeGreaterThan(0);

		// Different IPv6 /64 gets its own bucket; candidate rejects unsafe POST with 503.
		const mutate = await fetch(`${limited.url}/api/transfers`, {
			method: 'POST',
			headers: {
				origin: limited.url,
				'x-forwarded-for': '2001:db8:cafe:2::1'
			},
			body: '{}'
		});
		expect(mutate.status).toBe(503);
		expect(await mutate.json()).toEqual({
			code: 'candidate_readonly',
			message: 'Release candidate server does not accept mutations.'
		});
	} finally {
		await limited.stop();
	}
});

test('supports full HTTP resumable transfer upload, /status, /complete, /meta, and DELETE burn', async ({
	request,
	server
}) => {
	test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

	const chunkSize = 64;
	const plain0 = new Uint8Array(64).fill(0x55);
	const plain1 = new Uint8Array(12).fill(0x66);
	const totalCiphertextBytes = 64 + 16 + (12 + 16);

	const createRes = await request.post('/api/transfers', {
		headers: { origin: server.url },
		data: {
			chunkSize,
			chunkCount: 2,
			totalCiphertextBytes,
			retentionSeconds: 3600,
			maxDownloads: 2,
			requiresPassphrase: false
		}
	});
	expect(createRes.status()).toBe(201);
	const created = await createRes.json();
	const { transferId, ownerToken } = created as { transferId: string; ownerToken: string };

	const masterSecret = new Uint8Array(randomBytes(32));
	const keys = await deriveTransferKeys({ masterSecret, transferId, usage: 'encrypt' });
	const authHash = keys.authHashHex;
	const kAuthHeader = keys.authProofBase64Url;

	const ct0 = await encryptChunk({
		keys,
		chunkIndex: 0,
		isFinal: false,
		plaintext: plain0,
		chunkSize
	});
	const ct1 = await encryptChunk({
		keys,
		chunkIndex: 1,
		isFinal: true,
		plaintext: plain1,
		chunkSize
	});

	// Upload chunk 1 first, verify /status shows [1], then upload chunk 0.
	const put1 = await request.put(`/api/transfers/${transferId}/chunks/1`, {
		headers: {
			origin: server.url,
			'content-type': 'application/octet-stream',
			'x-fileferry-owner': ownerToken
		},
		data: Buffer.from(ct1)
	});
	expect(put1.status()).toBe(200);

	const statusRes = await request.get(`/api/transfers/${transferId}/status`, {
		headers: { 'x-fileferry-owner': ownerToken }
	});
	expect(statusRes.status()).toBe(200);
	expect((await statusRes.json()).uploadedChunkIndices).toEqual([1]);

	const put0 = await request.put(`/api/transfers/${transferId}/chunks/0`, {
		headers: {
			origin: server.url,
			'content-type': 'application/octet-stream',
			'x-fileferry-owner': ownerToken
		},
		data: Buffer.from(ct0)
	});
	expect(put0.status()).toBe(200);

	const encM = await encryptManifest({
		keys,
		manifestBytes: utf8Encode(JSON.stringify({ version: 1, files: [] }))
	});
	const completeRes = await request.post(`/api/transfers/${transferId}/complete`, {
		headers: { origin: server.url, 'x-fileferry-owner': ownerToken },
		data: {
			authHash,
			encryptedManifest: encodeBase64Url(encM.encryptedManifest),
			manifestIv: encodeBase64Url(encM.manifestIv)
		}
	});
	expect(completeRes.status()).toBe(200);

	// /meta requires K_auth and never decrements downloadsRemaining.
	const unauthMeta = await request.get(`/api/transfers/${transferId}/meta`);
	expect(unauthMeta.status()).toBe(401);

	const metaRes = await request.get(`/api/transfers/${transferId}/meta`, {
		headers: { 'x-fileferry-auth': kAuthHeader }
	});
	expect(metaRes.status()).toBe(200);
	expect(await metaRes.json()).toMatchObject({
		transferId,
		downloadsUsed: 0,
		downloadsRemaining: 2
	});

	// Owner DELETE burns immediately -> /meta returns 410 Gone.
	const burnRes = await request.delete(`/api/transfers/${transferId}`, {
		headers: { origin: server.url, 'x-fileferry-owner': ownerToken }
	});
	expect(burnRes.status()).toBe(200);

	const afterBurn = await request.get(`/api/transfers/${transferId}/meta`, {
		headers: { 'x-fileferry-auth': kAuthHeader }
	});
	expect(afterBurn.status()).toBe(410);
});

test('supports atomic claim -> streaming chunk download -> decrypt -> ack -> burned over HTTP', async ({
	request,
	server
}) => {
	test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

	const chunkSize = 64;
	const plain0 = new Uint8Array(64).fill(0x21);
	const plain1 = new Uint8Array(18).fill(0x22);
	const totalCiphertextBytes = 64 + 16 + (18 + 16);

	const createRes = await request.post('/api/transfers', {
		headers: { origin: server.url },
		data: {
			chunkSize,
			chunkCount: 2,
			totalCiphertextBytes,
			retentionSeconds: 3600,
			maxDownloads: 1,
			requiresPassphrase: false
		}
	});
	expect(createRes.status()).toBe(201);
	const { transferId, ownerToken } = (await createRes.json()) as {
		transferId: string;
		ownerToken: string;
	};

	const masterSecret = new Uint8Array(randomBytes(32));
	const encKeys = await deriveTransferKeys({ masterSecret, transferId, usage: 'encrypt' });
	const decKeys = await deriveTransferKeys({ masterSecret, transferId, usage: 'decrypt' });

	const ct0 = await encryptChunk({
		keys: encKeys,
		chunkIndex: 0,
		isFinal: false,
		plaintext: plain0,
		chunkSize
	});
	const ct1 = await encryptChunk({
		keys: encKeys,
		chunkIndex: 1,
		isFinal: true,
		plaintext: plain1,
		chunkSize
	});

	expect(
		(
			await request.put(`/api/transfers/${transferId}/chunks/0`, {
				headers: {
					origin: server.url,
					'content-type': 'application/octet-stream',
					'x-fileferry-owner': ownerToken
				},
				data: Buffer.from(ct0)
			})
		).status()
	).toBe(200);
	expect(
		(
			await request.put(`/api/transfers/${transferId}/chunks/1`, {
				headers: {
					origin: server.url,
					'content-type': 'application/octet-stream',
					'x-fileferry-owner': ownerToken
				},
				data: Buffer.from(ct1)
			})
		).status()
	).toBe(200);

	const encM = await encryptManifest({
		keys: encKeys,
		manifestBytes: utf8Encode(JSON.stringify({ version: 1 }))
	});
	expect(
		(
			await request.post(`/api/transfers/${transferId}/complete`, {
				headers: { origin: server.url, 'x-fileferry-owner': ownerToken },
				data: {
					authHash: encKeys.authHashHex,
					encryptedManifest: encodeBase64Url(encM.encryptedManifest),
					manifestIv: encodeBase64Url(encM.manifestIv)
				}
			})
		).status()
	).toBe(200);

	// Claim burn-after-1 lease; a second claim immediately fails with 410 Gone.
	const claim1 = await request.post(`/api/transfers/${transferId}/claim`, {
		headers: { origin: server.url, 'x-fileferry-auth': decKeys.authProofBase64Url }
	});
	expect(claim1.status()).toBe(200);
	const { leaseToken } = (await claim1.json()) as { leaseToken: string };

	const claim2 = await request.post(`/api/transfers/${transferId}/claim`, {
		headers: { origin: server.url, 'x-fileferry-auth': decKeys.authProofBase64Url }
	});
	expect(claim2.status()).toBe(410);

	// Stream and decrypt both chunks using the lease.
	const dl0 = await request.get(`/api/transfers/${transferId}/chunks/0`, {
		headers: { 'x-fileferry-lease': leaseToken }
	});
	expect(dl0.status()).toBe(200);
	expect(dl0.headers()['cache-control']).toBe('no-store');
	const dec0 = await decryptChunk({
		keys: decKeys,
		chunkIndex: 0,
		isFinal: false,
		ciphertext: new Uint8Array(await dl0.body()),
		chunkSize
	});
	expect(dec0).toEqual(plain0);

	const dl1 = await request.get(`/api/transfers/${transferId}/chunks/1`, {
		headers: { 'x-fileferry-lease': leaseToken }
	});
	expect(dl1.status()).toBe(200);
	const dec1 = await decryptChunk({
		keys: decKeys,
		chunkIndex: 1,
		isFinal: true,
		ciphertext: new Uint8Array(await dl1.body()),
		chunkSize
	});
	expect(dec1).toEqual(plain1);

	// Acknowledge download -> immediately burns transfer.
	const ackRes = await request.post(`/api/transfers/${transferId}/ack`, {
		headers: { origin: server.url, 'x-fileferry-lease': leaseToken }
	});
	expect(ackRes.status()).toBe(200);
	expect(await ackRes.json()).toMatchObject({ transferId, burned: true });

	// Subsequent chunk read or /meta is rejected.
	const afterAck = await request.get(`/api/transfers/${transferId}/chunks/0`, {
		headers: { 'x-fileferry-lease': leaseToken }
	});
	expect([401, 410]).toContain(afterAck.status());
});

test('serves zero-oracle leak-free /d/[id] HTML and never burns on social/bot previews', async ({
	request,
	server
}) => {
	test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

	// Create and complete a burn-after-1 transfer.
	const chunkSize = 64;
	const plain = new Uint8Array(16).fill(0x7a);
	const createRes = await request.post('/api/transfers', {
		headers: { origin: server.url },
		data: {
			chunkSize,
			chunkCount: 1,
			totalCiphertextBytes: 32,
			retentionSeconds: 3600,
			maxDownloads: 1,
			requiresPassphrase: false
		}
	});
	expect(createRes.status()).toBe(201);
	const { transferId, ownerToken } = (await createRes.json()) as {
		transferId: string;
		ownerToken: string;
	};

	const masterSecret = new Uint8Array(randomBytes(32));
	const encKeys = await deriveTransferKeys({ masterSecret, transferId, usage: 'encrypt' });
	const ct = await encryptChunk({
		keys: encKeys,
		chunkIndex: 0,
		isFinal: true,
		plaintext: plain,
		chunkSize
	});
	await request.put(`/api/transfers/${transferId}/chunks/0`, {
		headers: {
			origin: server.url,
			'content-type': 'application/octet-stream',
			'x-fileferry-owner': ownerToken
		},
		data: Buffer.from(ct)
	});
	const encM = await encryptManifest({
		keys: encKeys,
		manifestBytes: utf8Encode(JSON.stringify({ version: 1 }))
	});
	await request.post(`/api/transfers/${transferId}/complete`, {
		headers: { origin: server.url, 'x-fileferry-owner': ownerToken },
		data: {
			authHash: encKeys.authHashHex,
			encryptedManifest: encodeBase64Url(encM.encryptedManifest),
			manifestIv: encodeBase64Url(encM.manifestIv)
		}
	});

	// Simulate link-preview crawlers doing HEAD and GET on /d/<realId> and /d/<nonexistent>.
	const botAgents = [
		'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
		'Twitterbot/1.0',
		'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
		'facebookexternalhit/1.1'
	];

	for (const ua of botAgents) {
		const headRes = await request.head(`/d/${transferId}`, { headers: { 'user-agent': ua } });
		expect(headRes.status()).toBe(200);
		expect(headRes.headers()['x-robots-tag']).toBe('noindex, nofollow');
		expect(headRes.headers()['referrer-policy']).toBe('no-referrer');
	}

	const livePage = await request.get(`/d/${transferId}`, {
		headers: { 'user-agent': botAgents[0]! }
	});
	const randomPage = await request.get('/d/nonexistentRandomTransferId123', {
		headers: { 'user-agent': botAgents[0]! }
	});

	expect(livePage.status()).toBe(200);
	expect(randomPage.status()).toBe(200);
	expect(livePage.headers()['x-robots-tag']).toBe('noindex, nofollow');
	expect(livePage.headers()['referrer-policy']).toBe('no-referrer');
	expect(randomPage.headers()['x-robots-tag']).toBe('noindex, nofollow');
	expect(randomPage.headers()['referrer-policy']).toBe('no-referrer');

	const liveHtml = await livePage.text();
	const randomHtml = await randomPage.text();

	// Zero existence oracle: both pages emit identical leak-free HTML and generic OpenGraph tags.
	expect(liveHtml).toContain('<meta name="robots" content="noindex, nofollow"');
	expect(liveHtml).toContain(
		'<meta property="og:title" content="Encrypted file via FileFerry — End-to-end encrypted transfer"'
	);
	expect(liveHtml).toBe(randomHtml);

	// Bot visits must NOT have burned or decremented the burn-after-1 transfer!
	const metaRes = await request.get(`/api/transfers/${transferId}/meta`, {
		headers: { 'x-fileferry-auth': encKeys.authProofBase64Url }
	});
	expect(metaRes.status()).toBe(200);
	expect(await metaRes.json()).toMatchObject({
		downloadsUsed: 0,
		downloadsRemaining: 1
	});

	// Burn it and confirm /d/<burnedId> STILL returns the exact same zero-oracle HTML.
	await request.delete(`/api/transfers/${transferId}`, {
		headers: { origin: server.url, 'x-fileferry-owner': ownerToken }
	});
	const burnedPage = await request.get(`/d/${transferId}`);
	expect(burnedPage.status()).toBe(200);
	expect(await burnedPage.text()).toBe(randomHtml);
});

// eslint-disable-next-line no-empty-pattern
test('enforces layered create rate limit per network hash', async ({}, testInfo) => {
	test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

	const port = sparePort(testInfo.parallelIndex) + 30;
	const limited = new SiteServer(port, {
		databaseUrl: process.env.FILEFERRY_TEST_DATABASE_URL,
		env: {
			FILEFERRY_RL_CREATE_MAX: '2',
			FILEFERRY_RL_CREATE_WINDOW_MS: '60000'
		}
	});
	await limited.start();
	try {
		const payload = JSON.stringify({
			chunkSize: 64,
			chunkCount: 1,
			totalCiphertextBytes: 32,
			retentionSeconds: 3600,
			maxDownloads: 1,
			requiresPassphrase: false
		});
		const headers = {
			origin: limited.url,
			'content-type': 'application/json',
			'x-forwarded-for': '203.0.113.42'
		};

		expect(
			(await fetch(`${limited.url}/api/transfers`, { method: 'POST', headers, body: payload }))
				.status
		).toBe(201);
		expect(
			(await fetch(`${limited.url}/api/transfers`, { method: 'POST', headers, body: payload }))
				.status
		).toBe(201);

		const third = await fetch(`${limited.url}/api/transfers`, {
			method: 'POST',
			headers,
			body: payload
		});
		expect(third.status).toBe(429);
		expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
	} finally {
		await limited.stop();
	}
});
