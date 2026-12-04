// Display formatting, file-type icon mapping, passphrase strength evaluation,
// recursive folder drop traversal, and URL fragment key parsing.

import type { GlyphName } from '#lib/art/glyphs.js';
import { decodeBase64Url } from '#lib/crypto/base64url.js';
import { MASTER_KEY_BYTES } from '#lib/crypto/constants.js';

export interface StagedFileInput {
	path: string;
	file: File;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg', 'bmp', 'ico']);
const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst']);
const CODE_EXTS = new Set([
	'ts',
	'tsx',
	'js',
	'jsx',
	'mjs',
	'cjs',
	'svelte',
	'rs',
	'go',
	'py',
	'rb',
	'c',
	'h',
	'cpp',
	'hpp',
	'java',
	'kt',
	'swift',
	'sh',
	'zsh',
	'bash',
	'json',
	'yaml',
	'yml',
	'toml',
	'xml',
	'html',
	'css',
	'scss',
	'sql',
	'md'
]);

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	const units = ['KB', 'MB', 'GB', 'TB'];
	let value = bytes / 1024;
	let unitIndex = 0;
	while (value >= 1024 && unitIndex < units.length - 1) {
		value /= 1024;
		unitIndex += 1;
	}
	const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
	return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

export function formatSpeed(bytesPerSecond: number): string {
	if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '—';
	const mbps = bytesPerSecond / (1024 * 1024);
	if (mbps >= 1) {
		return `${mbps >= 100 ? mbps.toFixed(0) : mbps.toFixed(1)} MB/s`;
	}
	const kbps = bytesPerSecond / 1024;
	if (kbps >= 1) {
		return `${kbps.toFixed(0)} KB/s`;
	}
	return `${Math.round(bytesPerSecond)} B/s`;
}

export function formatDuration(totalSeconds: number): string {
	if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0s';
	const secs = Math.ceil(totalSeconds);
	if (secs < 60) return `${secs}s`;
	const mins = Math.floor(secs / 60);
	const remSecs = secs % 60;
	if (mins < 60) {
		return remSecs > 0 ? `${mins}m ${String(remSecs).padStart(2, '0')}s` : `${mins}m`;
	}
	const hours = Math.floor(mins / 60);
	const remMins = mins % 60;
	if (hours < 24) {
		return remMins > 0 ? `${hours}h ${String(remMins).padStart(2, '0')}m` : `${hours}h`;
	}
	const days = Math.floor(hours / 24);
	const remHours = hours % 24;
	return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function formatRetentionLabel(seconds: number): string {
	if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m`;
	if (seconds < 86_400) {
		const h = Math.round(seconds / 3600);
		return `${h}h`;
	}
	const d = Math.round(seconds / 86_400);
	return `${d}d`;
}

export function formatRetentionLong(seconds: number): string {
	if (seconds < 3600) {
		const m = Math.max(1, Math.round(seconds / 60));
		return m === 1 ? '1 minute' : `${m} minutes`;
	}
	if (seconds < 86_400) {
		const h = Math.round(seconds / 3600);
		return h === 1 ? '1 hour' : `${h} hours`;
	}
	const d = Math.round(seconds / 86_400);
	return d === 1 ? '1 day' : `${d} days`;
}

export interface CountdownState {
	label: string;
	expired: boolean;
	urgent: boolean;
}

export function formatCountdown(expiresAtIso: string, nowMs: number = Date.now()): CountdownState {
	const targetMs = Date.parse(expiresAtIso);
	if (!Number.isFinite(targetMs)) {
		return { label: 'Unknown', expired: false, urgent: false };
	}
	const diffSec = Math.floor((targetMs - nowMs) / 1000);
	if (diffSec <= 0) {
		return { label: 'Expired', expired: true, urgent: true };
	}
	return {
		label: `Expires in ${formatDuration(diffSec)}`,
		expired: false,
		urgent: diffSec <= 3600
	};
}

export type PassphraseStrengthLevel = 'empty' | 'weak' | 'fair' | 'strong';

export interface PassphraseStrength {
	level: PassphraseStrengthLevel;
	label: string;
	segments: number;
}

export function evaluatePassphraseStrength(passphrase: string): PassphraseStrength {
	if (passphrase.length === 0) {
		return { level: 'empty', label: 'Enter a passphrase', segments: 0 };
	}
	let score = 0;
	if (passphrase.length >= 8) score += 2;
	if (passphrase.length >= 12) score += 2;
	if (passphrase.length >= 16) score += 2;
	if (/[a-z]/.test(passphrase) && /[A-Z]/.test(passphrase)) score += 1;
	if (/\d/.test(passphrase)) score += 1;
	if (/[^A-Za-z0-9]/.test(passphrase)) score += 1;
	if (passphrase.trim().split(/\s+/).length >= 3 && passphrase.length >= 14) score += 1;

	if (passphrase.length < 8 || score <= 2) {
		return { level: 'weak', label: 'Weak — use 12+ chars or 3+ words', segments: 3 };
	}
	if (score <= 5) {
		return { level: 'fair', label: 'Fair — longer is stronger', segments: 6 };
	}
	return { level: 'strong', label: 'Strong passphrase', segments: 10 };
}

export function glyphForFile(path: string, mime = ''): GlyphName {
	const lowerMime = mime.toLowerCase();
	if (lowerMime.startsWith('image/')) return 'file-image';
	const lastDot = path.lastIndexOf('.');
	const ext = lastDot > -1 ? path.slice(lastDot + 1).toLowerCase() : '';
	if (IMAGE_EXTS.has(ext)) return 'file-image';
	if (ARCHIVE_EXTS.has(ext)) return 'file-archive';
	if (CODE_EXTS.has(ext) || lowerMime.includes('json') || lowerMime.includes('javascript')) {
		return 'file-code';
	}
	return 'file';
}

/**
 * Extracts a strict 256-bit base64url `#k=<secret>` from a URL hash string or
 * pasted key/URL string. Never logs or transmits the secret.
 */
export function extractMasterSecret(raw: string): {
	secret: string | null;
	bytes: Uint8Array<ArrayBuffer> | null;
	invalid: boolean;
} {
	const trimmed = raw.trim();
	if (!trimmed) {
		return { secret: null, bytes: null, invalid: false };
	}

	let candidate = trimmed;
	const hashIdx = trimmed.indexOf('#');
	if (hashIdx !== -1) {
		candidate = trimmed.slice(hashIdx + 1);
	}
	if (candidate.startsWith('?')) {
		candidate = candidate.slice(1);
	}
	if (candidate.includes('=')) {
		const params = new URLSearchParams(candidate);
		const kVal = params.get('k');
		if (!kVal) {
			return { secret: null, bytes: null, invalid: true };
		}
		candidate = kVal.trim();
	}

	if (!candidate) {
		return { secret: null, bytes: null, invalid: false };
	}

	try {
		const decoded = decodeBase64Url(candidate);
		if (decoded.byteLength !== MASTER_KEY_BYTES) {
			return { secret: null, bytes: null, invalid: true };
		}
		return { secret: candidate, bytes: decoded, invalid: false };
	} catch {
		return { secret: null, bytes: null, invalid: true };
	}
}

export function filesFromInputList(list: FileList | readonly File[]): StagedFileInput[] {
	const out: StagedFileInput[] = [];
	for (let i = 0; i < list.length; i += 1) {
		const file = list[i];
		if (!file) continue;
		const rel =
			'webkitRelativePath' in file && typeof file.webkitRelativePath === 'string'
				? file.webkitRelativePath
				: '';
		out.push({ path: rel || file.name || 'file', file });
	}
	return out;
}

interface FsEntryLike {
	isFile: boolean;
	isDirectory: boolean;
	name: string;
	file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
	createReader?: () => {
		readEntries: (
			success: (entries: FsEntryLike[]) => void,
			error?: (err: unknown) => void
		) => void;
	};
}

async function readDirectoryEntries(entry: FsEntryLike): Promise<FsEntryLike[]> {
	if (!entry.createReader) return [];
	const reader = entry.createReader();
	const collected: FsEntryLike[] = [];
	for (;;) {
		const batch = await new Promise<FsEntryLike[]>((resolve, reject) => {
			reader.readEntries(resolve, reject);
		});
		if (batch.length === 0) break;
		collected.push(...batch);
	}
	return collected;
}

async function traverseEntry(entry: FsEntryLike, prefix: string): Promise<StagedFileInput[]> {
	const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
	if (entry.isFile && entry.file) {
		const file = await new Promise<File>((resolve, reject) => {
			entry.file!(resolve, reject);
		});
		return [{ path: relPath, file }];
	}
	if (entry.isDirectory) {
		const children = await readDirectoryEntries(entry);
		const out: StagedFileInput[] = [];
		for (const child of children) {
			const nested = await traverseEntry(child, relPath);
			out.push(...nested);
		}
		return out;
	}
	return [];
}

/**
 * Extracts files from a browser drop event, traversing dropped folders recursively
 * via `webkitGetAsEntry` to preserve relative paths.
 */
export async function readDroppedTransfer(
	dataTransfer: DataTransfer | null
): Promise<StagedFileInput[]> {
	if (!dataTransfer) return [];
	const items = dataTransfer.items;
	if (items && items.length > 0) {
		const entries: FsEntryLike[] = [];
		const fallbackFiles: StagedFileInput[] = [];
		for (let i = 0; i < items.length; i += 1) {
			const item = items[i];
			if (!item || item.kind !== 'file') continue;
			const getter = (item as DataTransferItem & { webkitGetAsEntry?: () => FsEntryLike | null })
				.webkitGetAsEntry;
			const entry = typeof getter === 'function' ? getter.call(item) : null;
			if (entry) {
				entries.push(entry);
			} else {
				const f = item.getAsFile();
				if (f) fallbackFiles.push({ path: f.name || 'file', file: f });
			}
		}
		if (entries.length > 0) {
			const out: StagedFileInput[] = [];
			for (const entry of entries) {
				out.push(...(await traverseEntry(entry, '')));
			}
			out.push(...fallbackFiles);
			return out;
		}
		if (fallbackFiles.length > 0) {
			return fallbackFiles;
		}
	}
	if (dataTransfer.files && dataTransfer.files.length > 0) {
		return filesFromInputList(dataTransfer.files);
	}
	return [];
}
