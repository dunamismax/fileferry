// Spawns the real production Node server (`node build/start.js`) for Playwright tests.

import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';

const WEB = resolve(import.meta.dirname, '..');

export class Child {
	#process: ChildProcess | null = null;
	#output = '';

	constructor(
		readonly name: string,
		readonly ready: string,
		readonly command: string,
		readonly args: string[],
		readonly cwd: string,
		readonly env: NodeJS.ProcessEnv
	) {}

	async start(): Promise<void> {
		const child = spawn(this.command, this.args, {
			cwd: this.cwd,
			stdio: ['ignore', 'pipe', 'pipe'],
			detached: true,
			env: this.env
		});
		this.#process = child;
		this.#output = '';
		child.stdout?.on('data', (chunk) => (this.#output += chunk));
		child.stderr?.on('data', (chunk) => (this.#output += chunk));
		const deadline = Date.now() + 60_000;
		while (Date.now() < deadline) {
			if (child.exitCode !== null) break;
			try {
				if ((await fetch(this.ready)).ok) return;
			} catch {
				// Not listening yet.
			}
			await new Promise((r) => setTimeout(r, 200));
		}
		throw new Error(`${this.name} did not start (${this.ready}):\n${this.#output}`);
	}

	get output(): string {
		return this.#output;
	}

	async stop(): Promise<void> {
		const child = this.#process;
		this.#process = null;
		if (!child || child.exitCode !== null) return;
		const exited = new Promise((r) => child.once('exit', r));
		process.kill(-child.pid!, 'SIGKILL');
		await exited;
		const deadline = Date.now() + 10_000;
		while (Date.now() < deadline) {
			try {
				await fetch(this.ready);
			} catch {
				return;
			}
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`${this.name} is still answering after being killed`);
	}
}

export interface SiteOptions {
	databaseUrl?: string;
	candidate?: boolean;
	env?: NodeJS.ProcessEnv;
}

export class SiteServer {
	readonly url: string;
	readonly #web: Child;

	constructor(
		readonly port: number,
		{ databaseUrl = '', candidate = false, env = {} }: SiteOptions = {}
	) {
		this.url = `http://127.0.0.1:${port}`;
		this.#web = new Child(
			'fileferry-web',
			`${this.url}/healthz`,
			process.execPath,
			['build/start.js'],
			WEB,
			{
				...process.env,
				HOST: '127.0.0.1',
				PORT: String(port),
				ORIGIN: this.url,
				DATABASE_URL: databaseUrl,
				FILEFERRY_CANDIDATE: candidate ? '1' : '',
				...env
			}
		);
	}

	async start(): Promise<void> {
		await this.#web.start();
	}

	async stop(): Promise<void> {
		await this.#web.stop();
	}

	get output(): string {
		return this.#web.output;
	}

	async restart(): Promise<void> {
		await this.stop();
		await this.start();
	}
}
