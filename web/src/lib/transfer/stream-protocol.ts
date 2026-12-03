// Shared MessageChannel protocol between `save-stream.ts` and the zero-cache
// streaming download Service Worker (`src/service-worker/index.ts`).
// Pure TypeScript (zero Svelte/DOM/Node-only imports).

export const SW_STREAM_PREFIX = '/_ff-stream/';
export const SW_PING_PATH = '/_ff-stream/ping';

export const STREAM_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

export interface SwRegisterStreamMessage {
	type: 'ff:register-stream';
	token: string;
	filename: string;
	mime: string;
	size?: number;
}

export type SwToClientMessage =
	{ type: 'ff:ready' } | { type: 'ff:pull' } | { type: 'ff:done' } | { type: 'ff:cancel' };

export type ClientToSwMessage =
	| { type: 'ff:chunk'; data: ArrayBuffer }
	| { type: 'ff:end' }
	| { type: 'ff:error'; message: string };

const UNSAFE_DOWNLOAD_MIMES = new Set([
	'text/html',
	'application/xhtml+xml',
	'image/svg+xml',
	'text/javascript',
	'application/javascript',
	'application/x-javascript'
]);

/**
 * Returns a safe download MIME type (forces `application/octet-stream` for active
 * web document types or malformed headers).
 */
export function safeDownloadMime(mime: string | undefined): string {
	if (!mime) return 'application/octet-stream';
	const base = mime.split(';')[0]?.trim().toLowerCase() ?? '';
	if (!/^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/.test(base)) {
		return 'application/octet-stream';
	}
	if (UNSAFE_DOWNLOAD_MIMES.has(base)) {
		return 'application/octet-stream';
	}
	return base;
}

/**
 * Formats an RFC 5987 + ASCII-fallback `Content-Disposition: attachment` header value.
 * Strips CR/LF/control chars and quotes to prevent header injection.
 */
export function formatContentDisposition(filename: string): string {
	// Take basename only for Content-Disposition.
	const leaf = filename.split('/').pop()?.trim() || 'download';
	// eslint-disable-next-line no-control-regex
	const cleaned = leaf.replace(/[\u0000-\u001f\u007f]/g, '') || 'download';
	const asciiFallback =
		cleaned
			.replace(/[^\x20-\x7e]/g, '_')
			.replace(/["\\;]/g, '_')
			.trim() || 'download';
	const rfc5987 = encodeURIComponent(cleaned).replace(
		/[!'()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${rfc5987}`;
}
