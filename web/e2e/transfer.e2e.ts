import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, noOverflow, test } from './fixtures.ts';

// Minimal valid 1x1 transparent PNG (67 bytes) for safe image preview testing.
const ONE_BY_ONE_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
	'base64'
);

test.describe('Phase 3 Cargo Bay upload flows (P3.1)', () => {
	test('encrypts and uploads a single file, multi-file batch, and folder with relative paths', async ({
		page,
		cspViolations
	}) => {
		test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		const configReady = page.waitForResponse('**/api/config');
		await page.goto('/');
		await configReady;
		await expect(page.getByText('Drop files or a folder to encrypt')).toBeVisible();
		await noOverflow(page);

		// Stage a single file via the file input.
		const fileInput = page.locator('input[aria-label="Choose files to encrypt"]');
		await fileInput.setInputFiles([
			{
				name: 'secret-plan.txt',
				mimeType: 'text/plain',
				buffer: Buffer.from('FileFerry P3.1 single-file plaintext payload')
			}
		]);

		await expect(page.getByText('Staged cargo (1 file)')).toBeVisible();
		await expect(page.getByText('secret-plan.txt')).toBeVisible();

		// Add a second file and an encrypted note, then upload.
		await fileInput.setInputFiles([
			{
				name: 'diagram.png',
				mimeType: 'image/png',
				buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])
			}
		]);
		await expect(page.getByText('Staged cargo (2 files)')).toBeVisible();
		await page.getByLabel(/Encrypted sender note/i).fill('Handle with care');

		// Choose 1h retention and 3 downloads.
		await page.getByRole('button', { name: '1h', exact: true }).click();
		await page.getByRole('button', { name: '3', exact: true }).click();
		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();

		const shareUrlEl = page.getByTestId('completed-share-url');
		await expect(shareUrlEl).toBeVisible({ timeout: 20_000 });
		const shareUrl = (await shareUrlEl.textContent())?.trim() ?? '';
		expect(shareUrl).toMatch(/\/d\/[A-Za-z0-9_-]+#k=[A-Za-z0-9_-]{43}$/);

		await noOverflow(page);

		// Reset and verify folder/relative-path staging via DataTransfer drop.
		await page.getByRole('button', { name: 'Send another' }).click();
		await expect(page.getByText('Drop files or a folder to encrypt')).toBeVisible();

		await page.evaluate(() => {
			const folderInput = document.querySelector<HTMLInputElement>(
				'input[aria-label="Choose a folder to encrypt"]'
			);
			if (!folderInput) throw new Error('folder input missing');
			const dt = new DataTransfer();
			const f = new globalThis.File(['nested file body'], 'readme.md', {
				type: 'text/markdown'
			});
			Object.defineProperty(f, 'webkitRelativePath', { value: 'docs/specs/readme.md' });
			dt.items.add(f);
			folderInput.files = dt.files;
			folderInput.dispatchEvent(new Event('change', { bubbles: true }));
		});

		await expect(page.getByText('docs/specs/readme.md')).toBeVisible();
		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();
		await expect(page.getByTestId('completed-share-url')).toBeVisible({ timeout: 20_000 });

		expect(cspViolations).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test('supports passphrase-locked uploads, size-limit validation, pause/resume, and cancel cleanup', async ({
		page,
		cspViolations
	}) => {
		test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		// 1. Verify size-limit error when staged cargo exceeds server tier limit.
		await page.route('**/api/config', async (route) => {
			const res = await route.fetch();
			const cfg = await res.json();
			cfg.free.maxTransferBytes = 64;
			await route.fulfill({ response: res, json: cfg });
		});

		const configReady = page.waitForResponse('**/api/config');
		await page.goto('/');
		await configReady;
		await expect(page.getByText(/Up to 64 B per transfer/)).toBeVisible();
		const fileInput = page.locator('input[aria-label="Choose files to encrypt"]');
		await fileInput.setInputFiles([
			{
				name: 'too-big.bin',
				mimeType: 'application/octet-stream',
				buffer: Buffer.alloc(128, 0x42)
			}
		]);
		await expect(page.getByRole('alert')).toContainText('Transfer exceeds tier limit');
		await expect(page.getByRole('button', { name: 'Encrypt & Upload' })).toBeDisabled();
		await page.unroute('**/api/config');

		// 2. Verify Pause -> Resume (with /status reconciliation) and Cancel (with DELETE cleanup).
		// Gate chunk PUT via window.fetch so WebKit with an active Service Worker stays deterministic (AGENTS.md §9).
		const configReady2 = page.waitForResponse('**/api/config');
		await page.goto('/');
		await configReady2;
		await fileInput.setInputFiles([
			{
				name: 'resumable.bin',
				mimeType: 'application/octet-stream',
				buffer: Buffer.alloc(2048, 0x2a)
			}
		]);

		let statusChecks = 0;
		page.on('request', (req) => {
			if (req.url().includes('/status') && req.method() === 'GET') {
				statusChecks += 1;
			}
		});

		await page.evaluate(() => {
			const orig = window.fetch.bind(window);
			const state = { hold: true, release: null as (() => void) | null };
			(window as unknown as { __ffChunkGate?: typeof state }).__ffChunkGate = state;
			window.fetch = async (input, init) => {
				const url =
					typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
				const method = (init?.method ?? 'GET').toUpperCase();
				if (method === 'PUT' && url.includes('/chunks/') && state.hold) {
					await new Promise<void>((resolve, reject) => {
						state.release = resolve;
						init?.signal?.addEventListener('abort', () => {
							reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
						});
					});
				}
				return orig(input, init);
			};
		});

		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();
		await expect(page.getByRole('button', { name: 'Pause upload' })).toBeVisible({
			timeout: 10_000
		});

		await page.getByRole('button', { name: 'Pause upload' }).click();
		await page.evaluate(() => {
			const g = (
				window as unknown as { __ffChunkGate?: { hold: boolean; release: (() => void) | null } }
			).__ffChunkGate;
			if (g) {
				g.hold = false;
				g.release?.();
			}
		});
		await expect(page.getByRole('button', { name: 'Resume upload' })).toBeVisible();

		await page.getByRole('button', { name: 'Resume upload' }).click();
		await expect(page.getByTestId('completed-share-url')).toBeVisible({ timeout: 20_000 });
		expect(statusChecks).toBeGreaterThanOrEqual(1);

		// 3. Verify Cancel sends DELETE to clean up partial transfer on server.
		await page.getByRole('button', { name: 'Send another' }).click();
		await fileInput.setInputFiles([
			{
				name: 'cancel-me.bin',
				mimeType: 'application/octet-stream',
				buffer: Buffer.alloc(1024, 0x11)
			}
		]);

		await page.evaluate(() => {
			const g = (
				window as unknown as { __ffChunkGate?: { hold: boolean; release: (() => void) | null } }
			).__ffChunkGate;
			if (g) {
				g.hold = true;
				g.release = null;
			}
		});
		let deletedStatus = 0;
		page.on('response', (res) => {
			if (res.request().method() === 'DELETE' && res.url().includes('/api/transfers/')) {
				deletedStatus = res.status();
			}
		});

		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();
		// Wait until POST /api/transfers finishes and chunk upload starts (Pause enabled)
		// before cancelling, so a server-side transfer exists to DELETE.
		await expect(page.getByRole('button', { name: 'Pause upload' })).toBeEnabled({
			timeout: 10_000
		});
		await page.getByRole('button', { name: 'Cancel & wipe' }).click();
		await page.evaluate(() => {
			const g = (
				window as unknown as { __ffChunkGate?: { hold: boolean; release: (() => void) | null } }
			).__ffChunkGate;
			if (g) {
				g.hold = false;
				g.release?.();
			}
		});

		await expect(page.getByText('Staged cargo (1 file)')).toBeVisible();
		await expect.poll(() => deletedStatus).toBe(200);

		// 4. Verify passphrase-locked upload with Show/Hide and strength meter.
		await page.getByLabel(/Require an extra passphrase/i).check();
		const passInput = page.getByLabel('Transfer passphrase');
		await passInput.fill('correct horse battery staple!');
		await expect(page.getByText('Strong passphrase')).toBeVisible();
		await page.getByRole('button', { name: 'Show', exact: true }).click();
		await expect(passInput).toHaveAttribute('type', 'text');

		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();
		await expect(page.getByTestId('completed-share-url')).toBeVisible({ timeout: 25_000 });

		expect(cspViolations).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test('renders Share Card with split-channel copy, on-device QR, Burn Now, and zero-key local history (P3.2)', async ({
		page,
		cspViolations
	}) => {
		test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

		const pageErrors: string[] = [];
		const outboundRequests: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));
		page.on('request', (req) => {
			outboundRequests.push(`${req.method()} ${req.url()} ${req.postData() ?? ''}`);
		});

		const configReady = page.waitForResponse('**/api/config');
		await page.goto('/');
		await configReady;

		const fileInput = page.locator('input[aria-label="Choose files to encrypt"]');
		await fileInput.setInputFiles([
			{
				name: 'invoice-2026.pdf',
				mimeType: 'application/pdf',
				buffer: Buffer.from('%PDF-1.7 FileFerry P3.2 ShareCard test')
			}
		]);
		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();

		const fullUrlEl = page.getByTestId('completed-share-url');
		await expect(fullUrlEl).toBeVisible({ timeout: 20_000 });
		const fullUrl = (await fullUrlEl.textContent())?.trim() ?? '';
		const secret = fullUrl.split('#k=')[1] ?? '';
		expect(secret).toHaveLength(43);

		// Verify 4-word BIP-39 fingerprint and on-device QR SVG are visible.
		const verifyText = (await page.getByTestId('verify-code').textContent())?.trim() ?? '';
		expect(verifyText.split(' · ')).toHaveLength(4);

		const qrPathLocator = page.locator('[data-testid="share-qr-frame"] svg path');
		const qrWithKeyPath = await qrPathLocator.getAttribute('d');
		expect(qrWithKeyPath).toBeTruthy();

		// Toggle split-channel mode: separates link and key and updates QR to omit #k=.
		await page.getByRole('button', { name: 'Split-channel copy' }).click();
		const linkOnly = (await page.getByTestId('split-link-url').textContent())?.trim() ?? '';
		const keyOnly = (await page.getByTestId('split-key-secret').textContent())?.trim() ?? '';
		expect(linkOnly).not.toContain('#k=');
		expect(keyOnly).toBe(secret);

		const qrWithoutKeyPath = await qrPathLocator.getAttribute('d');
		expect(qrWithoutKeyPath).toBeTruthy();
		expect(qrWithoutKeyPath).not.toBe(qrWithKeyPath);

		// Verify localStorage history records transfer WITHOUT #k= secret, and never sends it to server.
		const rawHistory = await page.evaluate(() => localStorage.getItem('ff-recent-transfers-v1'));
		expect(rawHistory).toBeTruthy();
		expect(rawHistory).toContain('invoice-2026.pdf');
		expect(rawHistory).not.toContain(secret);
		expect(rawHistory).not.toContain('#k=');

		// Burn Now from Share Card with confirmation.
		await page.getByRole('button', { name: 'Burn now' }).click();
		await page.getByRole('button', { name: 'Confirm permanent burn' }).click();
		await expect(page.getByTestId('share-burned-badge')).toBeVisible();

		// Send a second file and burn it from the collapsible Recent Transfers drawer, then clear history.
		await page.getByRole('button', { name: 'Send another' }).click();
		await fileInput.setInputFiles([
			{
				name: 'second-drop.txt',
				mimeType: 'text/plain',
				buffer: Buffer.from('Burn me from local history')
			}
		]);
		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();
		await expect(page.getByTestId('completed-share-url')).toBeVisible({ timeout: 20_000 });
		await page.getByRole('button', { name: 'Send another' }).click();

		await page.getByRole('button', { name: /Recent transfers \(this browser\)/i }).click();
		await expect(page.getByText('second-drop.txt')).toBeVisible();
		await expect(page.getByText('invoice-2026.pdf')).toBeVisible();

		await page
			.locator('li', { hasText: 'second-drop.txt' })
			.getByRole('button', { name: 'Burn now' })
			.click();
		await expect(
			page.locator('li', { hasText: 'second-drop.txt' }).getByText('Burned', { exact: true })
		).toBeVisible();

		await page.getByRole('button', { name: 'Clear local history' }).click();
		await expect(
			page.getByRole('button', { name: /Recent transfers \(this browser\)/i })
		).toHaveCount(0);
		expect(await page.evaluate(() => localStorage.getItem('ff-recent-transfers-v1'))).toBeNull();

		// Confirm #k= and local filenames were never transmitted in any HTTP request.
		const allTraffic = outboundRequests.join('\n');
		expect(allTraffic).not.toContain(secret);
		expect(allTraffic).not.toContain('invoice-2026.pdf');
		expect(allTraffic).not.toContain('second-drop.txt');

		await noOverflow(page);
		expect(cspViolations).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test('completes burn-after-1 upload -> /d/[id] decrypt & download -> second visit sees Burned (P3.3)', async ({
		page,
		context,
		cspViolations
	}) => {
		test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		const payloadText = 'FileFerry end-to-end verified secret cargo payload 2026!';

		const configReady = page.waitForResponse('**/api/config');
		await page.goto('/');
		await configReady;

		await page.locator('input[aria-label="Choose files to encrypt"]').setInputFiles([
			{
				name: 'launch-codes.txt',
				mimeType: 'text/plain',
				buffer: Buffer.from(payloadText)
			}
		]);
		await page.getByLabel(/Encrypted sender note/i).fill('Verify the 4 words over voice.');
		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();

		const shareUrl = ((await page.getByTestId('completed-share-url').textContent()) ?? '').trim();
		const senderWords = ((await page.getByTestId('verify-code').textContent()) ?? '').trim();
		expect(shareUrl).toContain('#k=');
		expect(senderWords.split(' · ')).toHaveLength(4);

		// Open recipient page in a clean tab (disable native save picker so browser emits standard download event).
		const recipient = await context.newPage();
		const recipientErrors: string[] = [];
		recipient.on('pageerror', (err) => recipientErrors.push(err.message));
		await recipient.addInitScript(() => {
			Object.defineProperty(window, 'showSaveFilePicker', {
				value: undefined,
				configurable: true
			});
		});

		await recipient.goto(shareUrl);
		await expect(recipient.getByRole('heading', { level: 1 })).toContainText('launch-codes.txt', {
			timeout: 15_000
		});
		await expect(recipient.getByTestId('decrypted-note')).toContainText(
			'Verify the 4 words over voice.'
		);
		await expect(recipient.getByTestId('burns-after-this-badge')).toBeVisible();

		// Open Verification & Telemetry Sheet and match the 4-word safety code.
		await recipient.getByRole('button', { name: /Encrypted · AES-256-GCM/i }).click();
		await expect(recipient.getByTestId('recipient-verify-code')).toHaveText(senderWords);
		await recipient.keyboard.press('Escape');
		await expect(recipient.getByTestId('recipient-verify-code')).toBeHidden();

		await noOverflow(recipient);
		const axe = await new AxeBuilder({ page: recipient })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(axe.violations).toEqual([]);

		// Trigger Decrypt & Download and verify exact plaintext bytes.
		const downloadPromise = recipient.waitForEvent('download');
		await recipient.getByRole('button', { name: 'Decrypt & Download' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe('launch-codes.txt');
		const savedPath = await download.path();
		expect(savedPath).toBeTruthy();
		expect(readFileSync(savedPath!, 'utf8')).toBe(payloadText);

		await expect(recipient.getByTestId('download-complete-banner')).toBeVisible();
		await expect(recipient.getByTestId('burned-after-download-badge')).toBeVisible();

		// Second visitor to the same link must see Already Burned.
		const secondVisit = await context.newPage();
		await secondVisit.goto(shareUrl);
		await expect(secondVisit.getByTestId('state-burned')).toBeVisible({ timeout: 15_000 });
		await secondVisit.close();
		await recipient.close();

		expect(cspViolations).toEqual([]);
		expect(pageErrors).toEqual([]);
		expect(recipientErrors).toEqual([]);
	});

	test('supports multi-file folder tree, safe text/image preview, single-file range download, and streaming ZIP (P3.3)', async ({
		page,
		context,
		cspViolations
	}) => {
		test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

		const configReady = page.waitForResponse('**/api/config');
		await page.goto('/');
		await configReady;

		// Stage a multi-file folder bundle with 5 downloads allowed.
		await page.evaluate((pngB64) => {
			const folderInput = document.querySelector<HTMLInputElement>(
				'input[aria-label="Choose a folder to encrypt"]'
			);
			if (!folderInput) throw new Error('folder input missing');
			const dt = new DataTransfer();

			const txt = new globalThis.File(['Guide contents <script>alert(1)</script>'], 'guide.txt', {
				type: 'text/plain'
			});
			Object.defineProperty(txt, 'webkitRelativePath', { value: 'kit/docs/guide.txt' });
			dt.items.add(txt);

			const raw = atob(pngB64);
			const pngBytes = new Uint8Array(raw.length);
			for (let i = 0; i < raw.length; i += 1) pngBytes[i] = raw.charCodeAt(i);
			const img = new globalThis.File([pngBytes], 'pixel.png', { type: 'image/png' });
			Object.defineProperty(img, 'webkitRelativePath', { value: 'kit/images/pixel.png' });
			dt.items.add(img);

			const bin = new globalThis.File([new Uint8Array([1, 2, 3, 4, 5])], 'data.bin', {
				type: 'application/octet-stream'
			});
			Object.defineProperty(bin, 'webkitRelativePath', { value: 'kit/data.bin' });
			dt.items.add(bin);

			folderInput.files = dt.files;
			folderInput.dispatchEvent(new Event('change', { bubbles: true }));
		}, ONE_BY_ONE_PNG.toString('base64'));

		await page.getByRole('button', { name: '5', exact: true }).click();
		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();
		const shareUrl = ((await page.getByTestId('completed-share-url').textContent()) ?? '').trim();

		const recipient = await context.newPage();
		const recipientErrors: string[] = [];
		recipient.on('pageerror', (err) => recipientErrors.push(err.message));
		await recipient.addInitScript(() => {
			Object.defineProperty(window, 'showSaveFilePicker', {
				value: undefined,
				configurable: true
			});
		});

		await recipient.goto(shareUrl);
		await expect(recipient.getByRole('heading', { level: 1 })).toContainText('3 encrypted files', {
			timeout: 15_000
		});
		await expect(recipient.getByText('kit/')).toBeVisible();
		await expect(recipient.getByText('guide.txt')).toBeVisible();
		await expect(recipient.getByText('pixel.png')).toBeVisible();

		// Safe opt-in text preview (rendered strictly as text, zero HTML execution).
		await recipient.getByRole('button', { name: 'Preview kit/docs/guide.txt' }).click();
		await expect(recipient.getByTestId('safe-preview-text')).toContainText(
			'Guide contents <script>alert(1)</script>'
		);
		await recipient
			.getByRole('dialog', { name: 'Safe decrypted file preview' })
			.getByRole('button', { name: 'Close' })
			.click();

		// Safe opt-in image preview via blob: URL.
		await recipient.getByRole('button', { name: 'Preview kit/images/pixel.png' }).click();
		const previewImg = recipient.getByTestId('safe-preview-image');
		await expect(previewImg).toBeVisible();
		await expect.poll(() => previewImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
		await recipient
			.getByRole('dialog', { name: 'Safe decrypted file preview' })
			.getByRole('button', { name: 'Close' })
			.click();

		// Single-file random-access download from bundle.
		const singleDlPromise = recipient.waitForEvent('download');
		await recipient.getByRole('button', { name: 'Download kit/docs/guide.txt' }).click();
		const singleDl = await singleDlPromise;
		expect(singleDl.suggestedFilename()).toBe('guide.txt');
		expect(readFileSync((await singleDl.path())!, 'utf8')).toBe(
			'Guide contents <script>alert(1)</script>'
		);

		// Primary Download All (ZIP) streaming ZIP download.
		const zipDlPromise = recipient.waitForEvent('download');
		await recipient.getByRole('button', { name: 'Download all (ZIP)' }).click();
		const zipDl = await zipDlPromise;
		expect(zipDl.suggestedFilename()).toBe('kit.zip');
		const zipBytes = readFileSync((await zipDl.path())!);
		// Standard PKZIP local file header magic `PK\x03\x04` and entry paths present.
		expect(zipBytes.subarray(0, 4).toString('binary')).toBe('PK\x03\x04');
		expect(zipBytes.toString('utf8')).toContain('kit/docs/guide.txt');
		expect(zipBytes.toString('utf8')).toContain('kit/images/pixel.png');
		expect(zipBytes.toString('utf8')).toContain('kit/data.bin');

		await recipient.close();
		expect(cspViolations).toEqual([]);
		expect(recipientErrors).toEqual([]);
	});

	test('handles missing #k= key paste, passphrase unlock, tampered ciphertext refusal, and 404 (P3.3)', async ({
		page,
		context,
		cspViolations
	}) => {
		test.skip(!process.env.FILEFERRY_TEST_DATABASE_URL, 'requires FILEFERRY_TEST_DATABASE_URL');

		const configReady = page.waitForResponse('**/api/config');
		await page.goto('/');
		await configReady;

		await page.locator('input[aria-label="Choose files to encrypt"]').setInputFiles([
			{
				name: 'vault-secret.txt',
				mimeType: 'text/plain',
				buffer: Buffer.from('Passphrase protected vault content')
			}
		]);
		await page.getByRole('button', { name: '3', exact: true }).click();
		await page.getByLabel(/Require an extra passphrase/i).check();
		await page.getByLabel('Transfer passphrase').fill('harbor compass lantern!');
		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();

		const fullUrl = ((await page.getByTestId('completed-share-url').textContent()) ?? '').trim();
		const [baseUrl, secret] = fullUrl.split('#k=');
		expect(baseUrl).toBeTruthy();
		expect(secret).toHaveLength(43);

		// 1. Open link WITHOUT #k= -> manual key paste -> passphrase prompt -> wrong passphrase -> right passphrase.
		const recipient = await context.newPage();
		await recipient.addInitScript(() => {
			Object.defineProperty(window, 'showSaveFilePicker', {
				value: undefined,
				configurable: true
			});
		});

		await recipient.goto(baseUrl!);
		await expect(recipient.getByRole('heading', { level: 1 })).toContainText(
			'Paste decryption key to unlock'
		);
		await recipient.getByLabel(/Decryption key or full #k= share link/i).fill(secret!);
		await recipient.getByRole('button', { name: 'Unlock transfer' }).click();

		await expect(recipient.getByRole('heading', { level: 1 })).toContainText(
			'Passphrase required',
			{ timeout: 15_000 }
		);

		// Submit wrong passphrase -> error + remaining attempts warning.
		await recipient.getByLabel('Transfer passphrase').fill('wrong-passphrase');
		await recipient.getByRole('button', { name: /Unlock & inspect files/i }).click();
		await expect(recipient.getByRole('alert')).toContainText('Incorrect passphrase', {
			timeout: 15_000
		});

		// Submit correct passphrase -> decrypted filename visible.
		await recipient.getByLabel('Transfer passphrase').fill('harbor compass lantern!');
		await recipient.getByRole('button', { name: /Unlock & inspect files/i }).click();
		await expect(recipient.getByRole('heading', { level: 1 })).toContainText('vault-secret.txt', {
			timeout: 15_000
		});

		// 2. Tamper 1 bit in chunk 0 on the wire -> AES-GCM must refuse & show Tampered alert.
		// Wrap window.fetch instead of page.route so WebKit with an active Service Worker also intercepts cleanly (AGENTS.md §9).
		await recipient.evaluate(() => {
			const orig = window.fetch.bind(window);
			window.fetch = async (input, init) => {
				const res = await orig(input, init);
				const url =
					typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
				if (url.includes('/chunks/0')) {
					const buf = new Uint8Array(await res.arrayBuffer());
					buf[0] = (buf[0] ?? 0) ^ 0xff;
					return new Response(buf, { status: res.status, headers: res.headers });
				}
				return res;
			};
		});

		await recipient.getByRole('button', { name: 'Decrypt & Download' }).click();
		await expect(recipient.getByTestId('state-tampered')).toBeVisible({ timeout: 15_000 });

		// 3. Unknown transfer ID with valid key format -> Not Found state.
		const notFoundUrl = `${new URL(baseUrl!).origin}/d/nonexistent-transfer-id#k=${secret}`;
		await recipient.goto(notFoundUrl);
		await expect(recipient.getByTestId('state-not-found')).toBeVisible({ timeout: 15_000 });

		await recipient.close();
		expect(cspViolations).toEqual([]);
	});
});
