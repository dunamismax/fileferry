import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e/crypto',
	outputDir: 'test-results-crypto',
	testMatch: '**/*.spec.ts',
	globalSetup: ['./e2e/global-setup.ts'],
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	timeout: 90_000,
	reporter: process.env.CI
		? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-crypto' }]]
		: 'list',
	use: {
		serviceWorkers: 'allow',
		trace: { mode: 'retain-on-failure', screenshots: false }
	},
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'] } },
		{ name: 'firefox', use: { ...devices['Desktop Firefox'] } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'] } }
	]
});
