#!/usr/bin/env node
// Check whether GitHub Actions CI passed for a commit on main (P0.4).
//
//   node deploy/ci-status.mjs COMMIT
//
// Exits 0 when `.github/workflows/test.yml` passed `changes` and `quick` for
// COMMIT (or when `quick` was legitimately skipped by `changes` and the
// nearest earlier commit within MAX_HOPS passed). Exits 1 otherwise so
// `deploy/update.sh` runs Vitest on the host safely.
//
// Plain Node with zero npm dependencies so ubuntu-vm runs it before install.
import { pathToFileURL } from 'node:url';

export const REPOSITORY = 'dunamismax/fileferry';
export const WORKFLOW = '.github/workflows/test.yml';
export const REQUIRED = ['changes', 'quick'];
const CHANGES = 'changes';
export const POLL_SECONDS = 90;
const MAX_HOPS = 5;

/**
 * @typedef {{ id: number; path?: string; status?: string; created_at?: string; run_attempt?: number; html_url?: string }} WorkflowRun
 * @typedef {{ name?: string; status?: string; conclusion?: string | null }} WorkflowJob
 * @typedef {Record<string, string | undefined>} EnvMap
 */

export class Unreadable extends Error {}

/** @param {string} name */
const quote = (name) => `'${name}'`;

/**
 * @param {string} api
 * @param {string} path
 * @param {EnvMap} env
 * @returns {Promise<Record<string, unknown>>}
 */
async function get(api, path, env) {
	/** @type {Record<string, string>} */
	const headers = {
		Accept: 'application/vnd.github+json',
		'User-Agent': 'fileferry-deploy',
		'X-GitHub-Api-Version': '2022-11-28'
	};
	if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
	let response;
	try {
		response = await fetch(`${api}/repos/${REPOSITORY}/${path}`, {
			headers,
			signal: AbortSignal.timeout(15_000)
		});
	} catch (error) {
		const errObj = /** @type {{ cause?: { code?: string; message?: string }; message?: string }} */ (
			error
		);
		const reason = errObj?.cause?.code ?? errObj?.cause?.message ?? errObj?.message ?? String(error);
		throw new Unreadable(`GitHub API could not be reached (${reason})`);
	}
	if (!response.ok) {
		const limited = response.headers.get('X-RateLimit-Remaining') === '0';
		throw new Unreadable(
			`GitHub API answered ${response.status}` + (limited ? ' (rate limit exhausted)' : '')
		);
	}
	try {
		return /** @type {Record<string, unknown>} */ (await response.json());
	} catch {
		throw new Unreadable('GitHub API returned non-JSON');
	}
}

/**
 * @param {string} api
 * @param {string} commit
 * @param {EnvMap} env
 * @returns {Promise<WorkflowRun | null>}
 */
async function findRun(api, commit, env) {
	const data = await get(
		api,
		`actions/runs?head_sha=${commit}&branch=main&event=push&per_page=20`,
		env
	);
	const runs = /** @type {WorkflowRun[]} */ (data?.workflow_runs ?? []);
	/** @type {{ key: [string, number]; run: WorkflowRun } | null} */
	let best = null;
	for (const run of runs) {
		if (run?.path !== WORKFLOW) continue;
		/** @type {[string, number]} */
		const key = [run.created_at ?? '', run.run_attempt ?? 0];
		if (
			best === null ||
			key[0] > best.key[0] ||
			(key[0] === best.key[0] && key[1] > best.key[1])
		) {
			best = { key, run };
		}
	}
	return best?.run ?? null;
}

/**
 * @param {string} api
 * @param {string} commit
 * @param {readonly string[]} required
 * @param {EnvMap} env
 * @param {WorkflowRun | null} [run]
 * @returns {Promise<[boolean | 'skipped' | null, string, WorkflowRun | null]>}
 */
export async function status(api, commit, required, env, run = null) {
	const resolved = run ?? (await findRun(api, commit, env));
	if (resolved === null) {
		return [null, `no ${WORKFLOW} run on main for ${commit.slice(0, 12)} yet`, null];
	}
	const url = resolved.html_url ?? `run ${resolved.id}`;
	const jobsData = await get(
		api,
		`actions/runs/${resolved.id}/jobs?filter=latest&per_page=100`,
		env
	);
	const jobs = /** @type {WorkflowJob[]} */ (jobsData?.jobs ?? []);
	const byName = new Map(jobs.map((job) => [job?.name, job]));
	/** @type {string[]} */
	const waiting = [];
	/** @type {string[]} */
	const skipped = [];
	for (const name of required) {
		const job = byName.get(name);
		if (job === undefined) {
			if (resolved.status === 'completed') {
				return [false, `${url} has no ${quote(name)} job`, resolved];
			}
			waiting.push(name);
		} else if (job.status !== 'completed') {
			waiting.push(name);
		} else if (job.conclusion === 'skipped' && name !== CHANGES) {
			skipped.push(name);
		} else if (job.conclusion !== 'success') {
			return [false, `${url}: job ${quote(name)} ended ${job.conclusion}`, resolved];
		}
	}
	if (waiting.length) return [null, `${url}: ${waiting.join(', ')} still running`, resolved];
	if (skipped.length) {
		if (byName.get(CHANGES)?.conclusion !== 'success') {
			return [
				false,
				`${url}: ${skipped.join(', ')} skipped without a passing ${quote(CHANGES)} job`,
				resolved
			];
		}
		return ['skipped', `${url}: ${skipped.join(', ')} skipped`, resolved];
	}
	return [true, `${url}: ${required.join(', ')} passed`, resolved];
}

/**
 * @param {string} api
 * @param {string} commit
 * @param {readonly string[]} required
 * @param {EnvMap} env
 * @returns {Promise<[boolean | null, string]>}
 */
async function inherited(api, commit, required, env) {
	let current = commit;
	for (let hop = 0; hop < MAX_HOPS; hop++) {
		const commitData = await get(api, `commits/${current}`, env);
		const parents = /** @type {{ sha: string }[]} */ (commitData?.parents ?? []);
		if (!parents.length) {
			return [false, `${current.slice(0, 12)} has no parent to inherit a verdict from`];
		}
		current = parents[0].sha;
		if ((await findRun(api, current, env)) === null) continue;
		const [passed, why] = await status(api, current, required, env);
		if (passed === 'skipped') continue;
		return [passed, `${why} (for ${current.slice(0, 12)})`];
	}
	return [false, `no passing Test run within ${MAX_HOPS} parents`];
}

/** @param {number} seconds */
const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/**
 * @param {string[]} argv
 * @param {{ env?: EnvMap; out?: (line: string) => void; err?: (line: string) => void; pollSeconds?: number }} [options]
 * @returns {Promise<number>}
 */
export async function main(
	argv,
	{ env = process.env, out = console.log, err = console.error, pollSeconds = POLL_SECONDS } = {}
) {
	if (argv.length !== 1 || !/^[0-9a-f]{40}$/.test(argv[0])) {
		err('usage: ci-status.mjs FULL_COMMIT_SHA');
		return 2;
	}
	const commit = argv[0];
	const api = (env.FILEFERRY_CI_API ?? 'https://api.github.com').replace(/\/+$/, '');
	const named = (env.FILEFERRY_CI_JOBS ?? REQUIRED.join(' ')).split(/\s+/).filter(Boolean);
	const required = named.length ? named : REQUIRED;
	const wait = Math.max(0, Number.parseInt(env.FILEFERRY_CI_WAIT ?? '0', 10) || 0);
	const deadline = performance.now() / 1000 + wait;
	/** @type {WorkflowRun | null} */
	let run = null;
	/** @type {boolean | 'skipped' | null} */
	let passed;
	/** @type {string} */
	let why;
	try {
		for (;;) {
			[passed, why, run] = await status(api, commit, required, env, run);
			if (passed !== null || performance.now() / 1000 + pollSeconds > deadline) break;
			await sleep(pollSeconds);
		}
		if (passed === 'skipped') {
			const [earlier, earlierWhy] = await inherited(api, commit, required, env);
			why = earlier
				? `${why}, and the code they test passed earlier: ${earlierWhy}`
				: `${why}, and ${earlierWhy}`;
			passed = Boolean(earlier);
		}
	} catch (error) {
		if (!(error instanceof Unreadable)) throw error;
		out(`CI not read: ${error.message}`);
		return 1;
	}
	out(passed ? `CI passed: ${why}` : `CI not passed: ${why}`);
	return passed ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	process.exitCode = await main(process.argv.slice(2));
}
