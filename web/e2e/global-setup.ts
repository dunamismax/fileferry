import { execSync } from 'node:child_process';

// Every browser test drives the production build served by node build/start.js.
// CI builds in its own step and can set E2E_SKIP_BUILD=1.
export default function globalSetup() {
	if (!process.env.E2E_SKIP_BUILD) {
		execSync('pnpm build', { stdio: 'inherit' });
	}
}
