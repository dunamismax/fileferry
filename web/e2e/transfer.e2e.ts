import { expect, noOverflow, test } from './fixtures.ts';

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

		let holdChunk = true;
		const gate: { release: (() => void) | null } = { release: null };
		let statusChecks = 0;
		page.on('request', (req) => {
			if (req.url().includes('/status') && req.method() === 'GET') {
				statusChecks += 1;
			}
		});

		await page.route('**/api/transfers/*/chunks/*', async (route) => {
			if (route.request().method() === 'PUT' && holdChunk) {
				await new Promise<void>((resolve) => {
					gate.release = resolve;
				});
			}
			try {
				await route.continue();
			} catch {
				// Request was aborted by Pause/Cancel.
			}
		});

		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();
		await expect(page.getByRole('button', { name: 'Pause upload' })).toBeVisible({
			timeout: 10_000
		});

		await page.getByRole('button', { name: 'Pause upload' }).click();
		holdChunk = false;
		gate.release?.();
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

		holdChunk = true;
		let deletedStatus = 0;
		page.on('response', (res) => {
			if (res.request().method() === 'DELETE' && res.url().includes('/api/transfers/')) {
				deletedStatus = res.status();
			}
		});

		await page.getByRole('button', { name: 'Encrypt & Upload' }).click();
		await expect(page.getByRole('button', { name: 'Cancel & wipe' })).toBeVisible({
			timeout: 10_000
		});
		await page.getByRole('button', { name: 'Cancel & wipe' }).click();
		holdChunk = false;
		gate.release?.();

		await expect(page.getByText('Staged cargo (1 file)')).toBeVisible();
		await expect.poll(() => deletedStatus).toBe(200);
		await page.unroute('**/api/transfers/*/chunks/*');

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
});
