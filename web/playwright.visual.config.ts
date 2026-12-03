import { defineConfig, devices } from '@playwright/test';

// Captures fixed Dark & Light visual scenes (`pnpm visual`, P0.5) across
// Chromium, Firefox, and WebKit for pixel-for-pixel diffing via `pnpm visual:compare`.
export default defineConfig({
	testDir: 'e2e/visual',
	testMatch: '**/*.visual.ts',
	outputDir: 'test-results-visual',
	globalSetup: './e2e/global-setup.ts',
	forbidOnly: !!process.env.CI,
	timeout: 300_000,
	reporter: 'list',
	use: { trace: 'off' },
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'] } },
		{ name: 'firefox', use: { ...devices['Desktop Firefox'] } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'] } }
	]
});
