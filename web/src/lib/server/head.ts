/**
 * Server-side `<head>` metadata builder (`serverHead`) ensuring zero-oracle,
 * leak-free OpenGraph and `noindex` tags on `/d/[id]` and uniform SEO/social
 * metadata on public SSR pages.
 */

export interface PageHeadSpec {
	title: string;
	description: string;
	ogTitle?: string;
	ogDescription?: string;
	robots?: string;
	canonical?: string;
}

export interface RenderedHeadMeta {
	title: string;
	description: string;
	ogTitle: string;
	ogDescription: string;
	ogType: 'website';
	ogSiteName: 'FileFerry';
	twitterCard: 'summary';
	robots: string | null;
	canonical: string | null;
}

/**
 * Leak-free, transfer-agnostic head metadata served for every `/d/[id]` route
 * regardless of whether `<id>` exists, is ready, burned, or expired (zero oracle).
 */
export const DOWNLOAD_PAGE_HEAD: PageHeadSpec = {
	title: 'Encrypted file via FileFerry',
	description:
		'End-to-end encrypted transfer. Decryption happens solely in your browser — the server never sees your key or files.',
	ogTitle: 'Encrypted file via FileFerry — End-to-end encrypted transfer',
	ogDescription:
		'Zero-knowledge encrypted file transfer. Open in your browser to verify and decrypt.',
	robots: 'noindex, nofollow'
};

function escapeHtmlAttr(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/"/g, '&quot;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

export function buildHeadMeta(spec: PageHeadSpec): RenderedHeadMeta {
	return {
		title: spec.title,
		description: spec.description,
		ogTitle: spec.ogTitle ?? spec.title,
		ogDescription: spec.ogDescription ?? spec.description,
		ogType: 'website',
		ogSiteName: 'FileFerry',
		twitterCard: 'summary',
		robots: spec.robots ?? null,
		canonical: spec.canonical ?? null
	};
}

/**
 * Renders safe, escaped `<head>` HTML tags for server-side verification and SSR head injection.
 */
export function serverHead(spec: PageHeadSpec): string {
	const meta = buildHeadMeta(spec);
	const lines: string[] = [
		`<title>${escapeHtmlAttr(meta.title)}</title>`,
		`<meta name="description" content="${escapeHtmlAttr(meta.description)}" />`
	];
	if (meta.robots) {
		lines.push(`<meta name="robots" content="${escapeHtmlAttr(meta.robots)}" />`);
	}
	if (meta.canonical) {
		lines.push(`<link rel="canonical" href="${escapeHtmlAttr(meta.canonical)}" />`);
	}
	lines.push(
		`<meta property="og:title" content="${escapeHtmlAttr(meta.ogTitle)}" />`,
		`<meta property="og:description" content="${escapeHtmlAttr(meta.ogDescription)}" />`,
		`<meta property="og:type" content="${meta.ogType}" />`,
		`<meta property="og:site_name" content="${meta.ogSiteName}" />`,
		`<meta name="twitter:card" content="${meta.twitterCard}" />`,
		`<meta name="twitter:title" content="${escapeHtmlAttr(meta.ogTitle)}" />`,
		`<meta name="twitter:description" content="${escapeHtmlAttr(meta.ogDescription)}" />`
	);
	return lines.join('\n');
}
