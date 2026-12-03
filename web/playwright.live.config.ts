import { defineConfig, devices } from '@playwright/test';

// Live deployment verification (`pnpm e2e:live`) against https://fileferry.app
// (or LIVE_URL). Performs zero state mutations; every request traverses Caddy.
// Set LIVE_IGNORE_HTTPS_ERRORS=1 for self-hosted local TLS tests.
export default defineConfig({
	testDir: 'e2e',
	outputDir: 'test-results-live',
	testMatch: '**/*.live.ts',
	forbidOnly: !!process.env.CI,
	timeout: 120_000,
	workers: 1,
	reporter: 'list',
	use: {
		baseURL: process.env.LIVE_URL ?? 'https://fileferry.app',
		ignoreHTTPSErrors: process.env.LIVE_IGNORE_HTTPS_ERRORS === '1',
		trace: { mode: 'retain-on-failure', screenshots: false }
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }
		},
		{
			name: 'webkit-phone',
			use: { ...devices['Desktop Safari'], viewport: { width: 375, height: 812 }, hasTouch: true }
		}
	]
});
