/**
 * Dynamic CSP helpers.
 *
 * Appends `STORAGE_PUBLIC_ORIGIN` to `connect-src` ONLY when direct S3/R2
 * presigned uploads/downloads are enabled (`STORAGE_BACKEND=s3` and
 * `STORAGE_DIRECT_UPLOAD=1`), keeping default CSP locked to `connect-src 'self'`.
 */

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Returns the validated `STORAGE_PUBLIC_ORIGIN` origin string iff direct S3 mode
 * is active, or `null` otherwise.
 */
export function directStorageConnectOrigin(
	env: Record<string, string | undefined> = process.env
): string | null {
	if ((env.STORAGE_BACKEND ?? 'local').trim().toLowerCase() !== 's3') {
		return null;
	}
	if (env.STORAGE_DIRECT_UPLOAD !== '1') {
		return null;
	}
	const raw = env.STORAGE_PUBLIC_ORIGIN?.trim();
	if (!raw) {
		return null;
	}
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		throw new RangeError(`Invalid STORAGE_PUBLIC_ORIGIN URL: ${raw}`);
	}
	const isHttps = parsed.protocol === 'https:';
	const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname);
	if (!isHttps && !isLoopbackHttp) {
		throw new RangeError(
			`STORAGE_PUBLIC_ORIGIN must use https: (or loopback http: for local testing), got ${parsed.protocol}`
		);
	}
	return parsed.origin;
}

/**
 * Appends an allowed origin to the `connect-src` directive of an existing CSP header
 * string without mutating other directives or duplicating existing tokens.
 */
export function appendConnectSrc(cspHeader: string, origin: string): string {
	const directives = cspHeader
		.split(';')
		.map((part) => part.trim())
		.filter(Boolean);

	let found = false;
	const updated = directives.map((directive) => {
		const tokens = directive.split(/\s+/);
		if (tokens[0]?.toLowerCase() !== 'connect-src') {
			return directive;
		}
		found = true;
		if (tokens.slice(1).includes(origin)) {
			return directive;
		}
		return `${directive} ${origin}`;
	});

	if (!found) {
		updated.push(`connect-src 'self' ${origin}`);
	}
	return updated.join('; ');
}
