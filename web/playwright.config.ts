import { defineConfig, devices } from '@playwright/test';

const desktop = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 375, height: 812 }, hasTouch: true };

export default defineConfig({
	testDir: 'e2e',
	outputDir: 'test-results',
	testMatch: '**/*.e2e.ts',
	globalSetup: ['./e2e/global-setup.ts'],
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	timeout: 60_000,
	reporter: process.env.CI
		? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
		: 'list',
	// Keep DOM snapshots on failure, without screencast screenshots that stall WebKit in CI.
	use: { trace: { mode: 'retain-on-failure', screenshots: false } },
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'], ...desktop } },
		{ name: 'firefox', use: { ...devices['Desktop Firefox'], ...desktop } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'], ...desktop } },
		{ name: 'chromium-phone', use: { ...devices['Desktop Chrome'], ...phone } },
		{ name: 'firefox-phone', use: { ...devices['Desktop Firefox'], ...phone } },
		{ name: 'webkit-phone', use: { ...devices['Desktop Safari'], ...phone } }
	]
});
