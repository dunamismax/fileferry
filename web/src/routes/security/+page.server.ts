import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PageServerLoad } from './$types.js';

export const ssr = true;

export interface CryptoFileEntry {
	path: string;
	sha256: string;
	bytes: number;
}

export interface CryptoFilesManifest {
	version: number;
	algorithm: string;
	files: CryptoFileEntry[];
}

function loadCryptoFilesManifest(): CryptoFilesManifest | null {
	const candidates = [
		process.env.FILEFERRY_BUILD_DIR
			? resolve(process.env.FILEFERRY_BUILD_DIR, 'crypto-files.json')
			: null,
		resolve(process.cwd(), 'build', 'crypto-files.json'),
		resolve(process.cwd(), 'crypto-files.json')
	].filter((p): p is string => p !== null);

	for (const candidate of candidates) {
		if (!existsSync(candidate)) continue;
		try {
			const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as CryptoFilesManifest;
			if (parsed && Array.isArray(parsed.files)) {
				return parsed;
			}
		} catch {
			// Ignore malformed or unreadable manifest in dev mode.
		}
	}
	return null;
}

export const load: PageServerLoad = () => {
	return {
		cryptoFiles: loadCryptoFilesManifest()
	};
};
