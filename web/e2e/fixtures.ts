import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';
import { checkTestDatabaseUrl, TEST_DATABASE_ENV } from '../src/lib/server/db/testing.ts';
import { SiteServer } from './server.ts';

/** Records Content-Security-Policy violations so every page test asserts zero violations. */
export const withCsp = base.extend<{ cspViolations: string[] }>({
	cspViolations: async ({ page }, use) => {
		const violations: string[] = [];
		await page.exposeFunction('__reportCsp', (text: string) => violations.push(text));
		await page.addInitScript(() => {
			document.addEventListener('securitypolicyviolation', (e) => {
				(window as unknown as { __reportCsp: (t: string) => void }).__reportCsp(
					`${e.violatedDirective} ${e.blockedURI}`
				);
			});
		});
		await use(violations);
	}
});

// Ports 9100+ for worker servers (9150+ for per-test spare servers) to avoid colliding
// with other projects' local Playwright suites.
export const test = withCsp.extend<object, { server: SiteServer }>({
	server: [
		// eslint-disable-next-line no-empty-pattern
		async ({}, use, workerInfo) => {
			const blobDir = mkdtempSync(join(tmpdir(), `fileferry-e2e-w${workerInfo.parallelIndex}-`));
			const rawDbUrl = process.env[TEST_DATABASE_ENV];
			const databaseUrl = rawDbUrl ? checkTestDatabaseUrl(rawDbUrl) : '';
			const server = new SiteServer(9100 + workerInfo.parallelIndex, {
				databaseUrl,
				env: { FILEFERRY_BLOB_DIR: blobDir }
			});
			await server.start();
			try {
				await use(server);
			} finally {
				await server.stop();
				rmSync(blobDir, { recursive: true, force: true });
			}
		},
		{ scope: 'worker', timeout: 90_000 }
	],
	baseURL: async ({ server }, use) => use(server.url)
});

export { expect };

export function sparePort(parallelIndex: number): number {
	return 9150 + parallelIndex;
}

export async function noOverflow(page: Page): Promise<void> {
	const [scrollWidth, clientWidth] = await page.evaluate(() => [
		document.documentElement.scrollWidth,
		window.innerWidth
	]);
	expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}
