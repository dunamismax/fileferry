// FileFerry Container v1 encrypted manifest builder, strict validator, and path sanitizer.
// Pure TypeScript (zero Svelte/DOM/Node-only imports).

import {
	CHUNK_SIZE,
	chunkCountForSize,
	CONTAINER_VERSION,
	utf8Decode,
	utf8Encode
} from './constants.ts';
import { StreamingSha256 } from './sha256.ts';

export const MAX_NOTE_LENGTH = 4096;
export const MAX_PATH_LENGTH = 1024;
export const MAX_SEGMENT_UTF8_BYTES = 255;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
// Strips NUL, ASCII C0/DEL control chars, and Unicode bidi/RTL override/isolate chars.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS_RE = /[\u0000-\u001f\u007f\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g;
const WINDOWS_DRIVE_RE = /^[A-Za-z]:/;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export interface ManifestFileV1 {
	path: string;
	size: number;
	mime: string;
	byteOffset: number;
	sha256: string;
}

export interface ManifestV1 {
	version: typeof CONTAINER_VERSION;
	chunkSize: number;
	totalSize: number;
	totalChunks: number;
	createdAt: string;
	note?: string;
	bundleSha256?: string;
	files: ManifestFileV1[];
}

export interface ManifestFileInput {
	path: string;
	size: number;
	mime?: string;
	sha256: string;
}

export class ManifestError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ManifestError';
	}
}

function clampSegmentUtf8Bytes(segment: string, maxBytes: number): string {
	const encoded = utf8Encode(segment);
	if (encoded.byteLength <= maxBytes) return segment;

	// Preserve extension when truncating long filenames if possible.
	const lastDot = segment.lastIndexOf('.');
	const hasExt = lastDot > 0 && lastDot < segment.length - 1;
	const ext = hasExt ? segment.slice(lastDot) : '';
	const extBytes = hasExt ? utf8Encode(ext).byteLength : 0;

	const usableExt = extBytes > 0 && extBytes <= 32 ? ext : '';
	const budget = maxBytes - (usableExt ? extBytes : 0);
	const stem = usableExt ? segment.slice(0, lastDot) : segment;

	let out = '';
	let used = 0;
	for (const ch of stem) {
		const chBytes = utf8Encode(ch).byteLength;
		if (used + chBytes > budget) break;
		out += ch;
		used += chBytes;
	}
	return (out || 'file') + usableExt;
}

/**
 * Sanitizes a single relative file or folder path for safe display, saving, and ZIP generation.
 *
 * Defends against:
 * - zip-slip / path traversal (`..`, `.`)
 * - absolute paths (leading `/`, `\`)
 * - Windows drive letters (`C:`, `D:\`)
 * - null bytes, ASCII control chars, and Unicode RTL/bidi override spoofing
 * - Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`)
 * - trailing dots/spaces and oversized segments (> 255 UTF-8 bytes)
 */
export function sanitizeRelativePath(rawPath: string): string {
	const cleaned = rawPath.replace(UNSAFE_CHARS_RE, '').replaceAll('\\', '/');
	let stripped = cleaned.trim();
	while (WINDOWS_DRIVE_RE.test(stripped)) {
		stripped = stripped.replace(WINDOWS_DRIVE_RE, '');
	}
	stripped = stripped.replace(/^\/+/, '');

	const segments: string[] = [];
	for (const rawSeg of stripped.split('/')) {
		let seg = rawSeg.trim();
		if (seg === '' || seg === '.' || seg === '..') continue;
		// Strip trailing dots and spaces (illegal on Windows filesystems).
		seg = seg.replace(/[. ]+$/g, '');
		if (seg === '' || seg === '.' || seg === '..') continue;
		if (WINDOWS_RESERVED_RE.test(seg)) {
			seg = `_${seg}`;
		}
		seg = clampSegmentUtf8Bytes(seg, MAX_SEGMENT_UTF8_BYTES);
		segments.push(seg);
	}

	if (segments.length === 0) {
		return 'file';
	}

	let joined = segments.join('/');
	if (joined.length > MAX_PATH_LENGTH) {
		// Keep final filename and as many leading folders as fit within MAX_PATH_LENGTH.
		const last = segments[segments.length - 1]!;
		const kept: string[] = [];
		let len = last.length;
		for (let i = 0; i < segments.length - 1; i++) {
			const s = segments[i]!;
			if (len + s.length + 1 > MAX_PATH_LENGTH) break;
			kept.push(s);
			len += s.length + 1;
		}
		kept.push(last);
		joined = kept.join('/').slice(0, MAX_PATH_LENGTH);
	}
	return joined;
}

function appendSuffixToFilePath(path: string, suffixNumber: number): string {
	const slash = path.lastIndexOf('/');
	const dir = slash === -1 ? '' : path.slice(0, slash + 1);
	const base = slash === -1 ? path : path.slice(slash + 1);
	const dot = base.lastIndexOf('.');
	const hasExt = dot > 0 && dot < base.length - 1;
	const stem = hasExt ? base.slice(0, dot) : base;
	const ext = hasExt ? base.slice(dot) : '';
	const candidate = clampSegmentUtf8Bytes(
		`${stem} (${suffixNumber})${ext}`,
		MAX_SEGMENT_UTF8_BYTES
	);
	return dir + candidate;
}

/**
 * Sanitizes and deterministically deduplicates a list of relative paths.
 * Prevents case-insensitive filename collisions (e.g. `a.txt` + `A.TXT`) AND
 * file-vs-directory prefix collisions (e.g. `docs` + `docs/readme.txt`).
 */
export function sanitizeAndDeduplicatePaths(rawPaths: readonly string[]): string[] {
	const sanitized = rawPaths.map((p) => sanitizeRelativePath(p));

	// Collect every directory prefix used by any multi-segment path (lowercased).
	const dirPrefixes = new Set<string>();
	for (const p of sanitized) {
		const parts = p.split('/');
		for (let i = 1; i < parts.length; i++) {
			dirPrefixes.add(parts.slice(0, i).join('/').toLowerCase());
		}
	}

	const usedFiles = new Set<string>();
	const result: string[] = [];

	for (const base of sanitized) {
		let candidate = base;
		let n = 2;
		while (usedFiles.has(candidate.toLowerCase()) || dirPrefixes.has(candidate.toLowerCase())) {
			candidate = appendSuffixToFilePath(base, n);
			n += 1;
		}
		usedFiles.add(candidate.toLowerCase());
		result.push(candidate);
	}

	return result;
}

/**
 * Computes streaming per-file and bundle SHA-256 digests in O(1) memory while
 * concatenating file streams in order.
 */
export async function hashFileStreams(
	files: readonly {
		path: string;
		mime?: string;
		stream: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
	}[]
): Promise<{ files: ManifestFileInput[]; bundleSha256: string; totalSize: number }> {
	const bundleHash = new StreamingSha256();
	const outFiles: ManifestFileInput[] = [];
	let totalSize = 0;

	for (const file of files) {
		const fileHash = new StreamingSha256();
		let fileSize = 0;
		for await (const chunk of file.stream) {
			fileHash.update(chunk);
			bundleHash.update(chunk);
			fileSize += chunk.byteLength;
		}
		totalSize += fileSize;
		outFiles.push({
			path: file.path,
			size: fileSize,
			mime: file.mime || 'application/octet-stream',
			sha256: fileHash.digestHex()
		});
	}

	return {
		files: outFiles,
		bundleSha256: bundleHash.digestHex(),
		totalSize
	};
}

/** Builds a validated, sanitized Container v1 manifest object. */
export function buildManifest(params: {
	files: readonly ManifestFileInput[];
	chunkSize?: number;
	createdAt?: string;
	note?: string;
	bundleSha256?: string;
}): ManifestV1 {
	const chunkSize = params.chunkSize ?? CHUNK_SIZE;
	if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || chunkSize > CHUNK_SIZE) {
		throw new ManifestError(`Invalid chunkSize: ${chunkSize}`);
	}
	if (params.files.length === 0) {
		throw new ManifestError('Manifest must contain at least one file.');
	}

	const safePaths = sanitizeAndDeduplicatePaths(params.files.map((f) => f.path));
	let offset = 0;
	const entries: ManifestFileV1[] = [];

	for (let i = 0; i < params.files.length; i++) {
		const input = params.files[i]!;
		if (!Number.isSafeInteger(input.size) || input.size < 0) {
			throw new ManifestError(`Invalid file size for entry ${i}: ${input.size}`);
		}
		if (!SHA256_HEX_RE.test(input.sha256)) {
			throw new ManifestError(`Invalid sha256 hex for entry ${i}.`);
		}
		entries.push({
			path: safePaths[i]!,
			size: input.size,
			mime: (input.mime || 'application/octet-stream').trim() || 'application/octet-stream',
			byteOffset: offset,
			sha256: input.sha256
		});
		offset += input.size;
	}

	const createdAt = params.createdAt ?? new Date().toISOString();
	const note =
		params.note !== undefined && params.note.length > 0
			? params.note.slice(0, MAX_NOTE_LENGTH)
			: undefined;

	if (params.bundleSha256 !== undefined && !SHA256_HEX_RE.test(params.bundleSha256)) {
		throw new ManifestError('Invalid bundleSha256 hex.');
	}

	return {
		version: CONTAINER_VERSION,
		chunkSize,
		totalSize: offset,
		totalChunks: chunkCountForSize(offset, chunkSize),
		createdAt,
		...(note !== undefined ? { note } : {}),
		...(params.bundleSha256 !== undefined ? { bundleSha256: params.bundleSha256 } : {}),
		files: entries
	};
}

/** Serializes a ManifestV1 object to UTF-8 JSON bytes ready for `encryptManifest()`. */
export function serializeManifest(manifest: ManifestV1): Uint8Array<ArrayBuffer> {
	return utf8Encode(JSON.stringify(manifest));
}

/**
 * Parses and strictly validates a decrypted Container v1 manifest.
 * Always sanitizes and deduplicates every file path on the recipient side.
 */
export function parseManifest(input: Uint8Array | string): ManifestV1 {
	const jsonText = typeof input === 'string' ? input : utf8Decode(input);
	let parsed: unknown;
	try {
		parsed = JSON.parse(jsonText);
	} catch {
		throw new ManifestError('Decrypted manifest is not valid JSON.');
	}

	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw new ManifestError('Manifest must be a JSON object.');
	}
	const obj = parsed as Record<string, unknown>;

	if (obj.version !== CONTAINER_VERSION) {
		throw new ManifestError(`Unsupported manifest version: ${String(obj.version)}`);
	}
	const chunkSize = obj.chunkSize;
	if (
		typeof chunkSize !== 'number' ||
		!Number.isSafeInteger(chunkSize) ||
		chunkSize <= 0 ||
		chunkSize > CHUNK_SIZE
	) {
		throw new ManifestError(`Invalid manifest chunkSize: ${String(chunkSize)}`);
	}
	const totalSize = obj.totalSize;
	if (typeof totalSize !== 'number' || !Number.isSafeInteger(totalSize) || totalSize < 0) {
		throw new ManifestError(`Invalid manifest totalSize: ${String(totalSize)}`);
	}
	const totalChunks = obj.totalChunks;
	const expectedChunks = chunkCountForSize(totalSize, chunkSize);
	if (totalChunks !== expectedChunks) {
		throw new ManifestError(
			`Manifest totalChunks (${String(totalChunks)}) does not match expected (${expectedChunks}).`
		);
	}
	if (typeof obj.createdAt !== 'string' || obj.createdAt.length === 0) {
		throw new ManifestError('Manifest createdAt must be a non-empty ISO string.');
	}
	let note: string | undefined;
	if (obj.note !== undefined) {
		if (typeof obj.note !== 'string' || obj.note.length > MAX_NOTE_LENGTH) {
			throw new ManifestError('Invalid manifest note.');
		}
		note = obj.note;
	}
	let bundleSha256: string | undefined;
	if (obj.bundleSha256 !== undefined) {
		if (typeof obj.bundleSha256 !== 'string' || !SHA256_HEX_RE.test(obj.bundleSha256)) {
			throw new ManifestError('Invalid manifest bundleSha256.');
		}
		bundleSha256 = obj.bundleSha256;
	}

	if (!Array.isArray(obj.files) || obj.files.length === 0) {
		throw new ManifestError('Manifest must include at least one file.');
	}

	const rawPaths: string[] = [];
	const rawFiles: ManifestFileV1[] = [];
	let expectedOffset = 0;

	for (let i = 0; i < obj.files.length; i++) {
		const item = obj.files[i];
		if (typeof item !== 'object' || item === null || Array.isArray(item)) {
			throw new ManifestError(`Manifest file entry ${i} must be an object.`);
		}
		const rec = item as Record<string, unknown>;
		if (typeof rec.path !== 'string' || rec.path.length === 0) {
			throw new ManifestError(`Manifest file entry ${i} has invalid path.`);
		}
		if (typeof rec.size !== 'number' || !Number.isSafeInteger(rec.size) || rec.size < 0) {
			throw new ManifestError(`Manifest file entry ${i} has invalid size.`);
		}
		if (typeof rec.mime !== 'string') {
			throw new ManifestError(`Manifest file entry ${i} has invalid mime.`);
		}
		if (rec.byteOffset !== expectedOffset) {
			throw new ManifestError(
				`Manifest file entry ${i} byteOffset (${String(rec.byteOffset)}) expected ${expectedOffset}.`
			);
		}
		if (typeof rec.sha256 !== 'string' || !SHA256_HEX_RE.test(rec.sha256)) {
			throw new ManifestError(`Manifest file entry ${i} has invalid sha256.`);
		}
		rawPaths.push(rec.path);
		rawFiles.push({
			path: rec.path,
			size: rec.size,
			mime: rec.mime || 'application/octet-stream',
			byteOffset: rec.byteOffset,
			sha256: rec.sha256
		});
		expectedOffset += rec.size;
	}

	if (expectedOffset !== totalSize) {
		throw new ManifestError(
			`Manifest file sizes sum to ${expectedOffset}, expected totalSize ${totalSize}.`
		);
	}

	const safePaths = sanitizeAndDeduplicatePaths(rawPaths);
	const files = rawFiles.map((file, i) => ({ ...file, path: safePaths[i]! }));

	return {
		version: CONTAINER_VERSION,
		chunkSize,
		totalSize,
		totalChunks,
		createdAt: obj.createdAt,
		...(note !== undefined ? { note } : {}),
		...(bundleSha256 !== undefined ? { bundleSha256 } : {}),
		files
	};
}
