/**
 * Global setup for Vitest's `db` project: creates one migrated template DB per
 * run so workers clone their own isolated DBs in parallel, then cleans up
 * clones from this run and any dead previous runs.
 */
import type { TestProject } from 'vitest/node';
import { migrate } from './migrate.ts';
import { createTemplate, dropRunDatabases, runDatabases, testDatabaseUrl } from './testing.ts';

declare module 'vitest' {
	export interface ProvidedContext {
		fileferryRun: { base: string; prefix: string; template: string } | null;
	}
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as { code?: string }).code === 'EPERM';
	}
}

async function tidy(work: () => Promise<unknown>): Promise<void> {
	try {
		await work();
	} catch (error) {
		const code = (error as { code?: string }).code ?? (error as Error).name;
		console.warn(`a test database was left for the next run to drop (${code})`);
	}
}

export default async function setup(project: TestProject): Promise<(() => Promise<void>) | void> {
	const base = testDatabaseUrl();
	if (!base) {
		project.provide('fileferryRun', null);
		return;
	}
	const run = runDatabases(base, process.pid);
	await tidy(() => dropRunDatabases(base, null, alive));
	await migrate(await createTemplate(run));
	project.provide('fileferryRun', run);
	return async () => {
		await tidy(() => dropRunDatabases(base, run, alive));
	};
}
