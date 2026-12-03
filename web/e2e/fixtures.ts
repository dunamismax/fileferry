import { test as base, expect, type Page } from '@playwright/test';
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
			const server = new SiteServer(9100 + workerInfo.parallelIndex);
			await server.start();
			await use(server);
			await server.stop();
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
