/**
 * Strict Origin / CSRF validation for unsafe HTTP methods on `/api/*`.
 */

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface OriginCheckInput {
	method: string;
	originHeader: string | undefined;
	hostHeader: string | undefined;
	secFetchSite?: string | undefined;
	hasCookie?: boolean;
	publicOrigin?: URL | null;
	allowedOrigins?: ReadonlySet<string>;
}

/** Parse a comma-separated list of allowed origins (`FILEFERRY_ALLOWED_ORIGINS`). */
export function parseAllowedOrigins(raw: string | undefined): Set<string> {
	const origins = new Set<string>();
	for (const entry of (raw ?? '').split(',')) {
		const trimmed = entry.trim();
		if (!trimmed) continue;
		origins.add(new URL(trimmed).origin);
	}
	return origins;
}

/**
 * Returns true if the request is allowed by origin policy.
 *
 * - Safe methods (GET, HEAD, OPTIONS) are always allowed.
 * - Cross-site `Sec-Fetch-Site` on unsafe methods is always rejected.
 * - Whenever an `Origin` header is present on an unsafe method, it must match
 *   `publicOrigin`, `allowedOrigins`, or the request's `Host` header (when no
 *   explicit `publicOrigin` is configured). `Origin: null` is rejected.
 * - Cookie-bearing unsafe requests without an `Origin` header are rejected.
 * - Non-cookie clients (e.g., CLI with Bearer/header auth) without `Origin` are permitted.
 */
export function originAllowed({
	method,
	originHeader,
	hostHeader,
	secFetchSite,
	hasCookie = false,
	publicOrigin = null,
	allowedOrigins = new Set()
}: OriginCheckInput): boolean {
	if (SAFE_METHODS.has(method.toUpperCase())) return true;

	if (secFetchSite && secFetchSite.toLowerCase() === 'cross-site') {
		return false;
	}

	if (!originHeader) {
		return !hasCookie;
	}

	let parsedOrigin: string;
	try {
		const url = new URL(originHeader);
		if (url.origin === 'null') return false;
		parsedOrigin = url.origin;
	} catch {
		return false;
	}

	if (allowedOrigins.has(parsedOrigin)) return true;
	if (publicOrigin && parsedOrigin === publicOrigin.origin) return true;

	if (!publicOrigin && hostHeader) {
		try {
			const url = new URL(originHeader);
			if (url.host.toLowerCase() === hostHeader.toLowerCase()) return true;
		} catch {
			return false;
		}
	}

	return false;
}
