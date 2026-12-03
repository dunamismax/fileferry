import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../../deploy/ci-status.mjs';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);

type RouteHandler = (path: string) => { status?: number; body: unknown };

let server: Server;
let baseUrl: string;
let routeHandler: RouteHandler = () => ({ status: 404, body: { message: 'not found' } });

beforeAll(async () => {
	server = createServer((req, res) => {
		const path = req.url ?? '/';
		const { status = 200, body } = routeHandler(path);
		res.writeHead(status, { 'content-type': 'application/json' });
		res.end(JSON.stringify(body));
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address() as AddressInfo;
	baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
	await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
});

describe('deploy/ci-status.mjs', () => {
	it('returns 2 on invalid commit arguments', async () => {
		const errs: string[] = [];
		const code = await main(['not-a-sha'], {
			env: { FILEFERRY_CI_API: baseUrl },
			out: () => {},
			err: (m) => errs.push(String(m))
		});
		expect(code).toBe(2);
		expect(errs[0]).toContain('usage');
	});

	it('returns 0 when changes and quick both passed', async () => {
		routeHandler = (path) => {
			if (path.includes(`head_sha=${SHA_A}`)) {
				return {
					body: {
						workflow_runs: [
							{
								id: 10,
								path: '.github/workflows/test.yml',
								status: 'completed',
								created_at: '2026-12-03T12:00:00Z',
								run_attempt: 1,
								html_url: 'https://example.test/runs/10'
							}
						]
					}
				};
			}
			if (path.includes('/runs/10/jobs')) {
				return {
					body: {
						jobs: [
							{ name: 'changes', status: 'completed', conclusion: 'success' },
							{ name: 'quick', status: 'completed', conclusion: 'success' }
						]
					}
				};
			}
			return { status: 404, body: {} };
		};
		const lines: string[] = [];
		const code = await main([SHA_A], {
			env: { FILEFERRY_CI_API: baseUrl },
			out: (m) => lines.push(String(m)),
			err: () => {}
		});
		expect(code).toBe(0);
		expect(lines[0]).toContain('CI passed');
	});

	it('inherits a passing verdict from parent when quick was skipped on docs-only commit', async () => {
		routeHandler = (path) => {
			if (path.includes(`head_sha=${SHA_B}`)) {
				return {
					body: {
						workflow_runs: [
							{
								id: 20,
								path: '.github/workflows/test.yml',
								status: 'completed',
								created_at: '2026-12-03T12:05:00Z',
								run_attempt: 1
							}
						]
					}
				};
			}
			if (path.includes('/runs/20/jobs')) {
				return {
					body: {
						jobs: [
							{ name: 'changes', status: 'completed', conclusion: 'success' },
							{ name: 'quick', status: 'completed', conclusion: 'skipped' }
						]
					}
				};
			}
			if (path.endsWith(`/commits/${SHA_B}`)) {
				return { body: { parents: [{ sha: SHA_A }] } };
			}
			if (path.includes(`head_sha=${SHA_A}`)) {
				return {
					body: {
						workflow_runs: [
							{
								id: 10,
								path: '.github/workflows/test.yml',
								status: 'completed',
								created_at: '2026-12-03T12:00:00Z',
								run_attempt: 1
							}
						]
					}
				};
			}
			if (path.includes('/runs/10/jobs')) {
				return {
					body: {
						jobs: [
							{ name: 'changes', status: 'completed', conclusion: 'success' },
							{ name: 'quick', status: 'completed', conclusion: 'success' }
						]
					}
				};
			}
			return { status: 404, body: {} };
		};
		const lines: string[] = [];
		const code = await main([SHA_B], {
			env: { FILEFERRY_CI_API: baseUrl },
			out: (m) => lines.push(String(m)),
			err: () => {}
		});
		expect(code).toBe(0);
		expect(lines[0]).toContain('passed earlier');
	});

	it('returns 1 when a required job failed or API is unreadable', async () => {
		routeHandler = (path) => {
			if (path.includes(`head_sha=${SHA_C}`)) {
				return {
					body: {
						workflow_runs: [
							{
								id: 30,
								path: '.github/workflows/test.yml',
								status: 'completed',
								created_at: '2026-12-03T12:10:00Z',
								run_attempt: 1
							}
						]
					}
				};
			}
			if (path.includes('/runs/30/jobs')) {
				return {
					body: {
						jobs: [
							{ name: 'changes', status: 'completed', conclusion: 'success' },
							{ name: 'quick', status: 'completed', conclusion: 'failure' }
						]
					}
				};
			}
			return { status: 503, body: {} };
		};
		const lines: string[] = [];
		const code = await main([SHA_C], {
			env: { FILEFERRY_CI_API: baseUrl },
			out: (m) => lines.push(String(m)),
			err: () => {}
		});
		expect(code).toBe(1);
		expect(lines[0]).toContain('ended failure');
	});
});
