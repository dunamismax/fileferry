/**
 * Metadata, canonical URLs, navigation links, sitemap, and robots.txt rules
 * for FileFerry's public SSR routes (P3.5).
 */
import { SITE_NAME, SITE_ORIGIN } from './policies.ts';

export type PublicPageKey =
	'home' | 'how-it-works' | 'security' | 'pricing' | 'self-host' | 'privacy' | 'terms' | 'support';

export interface PublicPageMeta {
	key: PublicPageKey;
	path:
		| '/'
		| '/how-it-works'
		| '/security'
		| '/pricing'
		| '/self-host'
		| '/privacy'
		| '/terms'
		| '/support';
	navLabel: string;
	eyebrow: string;
	title: string;
	heading: string;
	description: string;
	ogTitle: string;
	ogDescription: string;
	canonical: string;
}

function canonicalFor(path: string): string {
	return path === '/' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${path}`;
}

export const PAGES: Record<PublicPageKey, PublicPageMeta> = {
	home: {
		key: 'home',
		path: '/',
		navLabel: 'Cargo Bay',
		eyebrow: 'Zero-Knowledge Cargo Vault',
		title: `${SITE_NAME} — Zero-knowledge encrypted file transfer`,
		heading: 'Zero-knowledge encrypted file transfer',
		description:
			'End-to-end encrypted ephemeral file transfer. Drag a file, share a #k= link the server never sees, and burn after download with zero sign-up.',
		ogTitle: `${SITE_NAME} — Zero-knowledge encrypted file transfer`,
		ogDescription:
			'Drag a file or folder, encrypt locally in 5 MiB AES-256-GCM chunks, share a #k= link the server never sees, and burn after download.',
		canonical: canonicalFor('/')
	},
	'how-it-works': {
		key: 'how-it-works',
		path: '/how-it-works',
		navLabel: 'How it works',
		eyebrow: 'Architecture Walkthrough',
		title: `How it works · ${SITE_NAME}`,
		heading: 'How zero-knowledge transfers work',
		description:
			'Walk through FileFerry Container v1: 256-bit #k= URL-fragment keys, 5 MiB STREAM AES-256-GCM chunks, atomic burn-after-download leases, and constant-memory streaming decryption.',
		ogTitle: `How ${SITE_NAME} works — Container v1 zero-knowledge architecture`,
		ogDescription:
			'See how files, filenames, and notes encrypt inside your browser before a single byte touches the network.',
		canonical: canonicalFor('/how-it-works')
	},
	security: {
		key: 'security',
		path: '/security',
		navLabel: 'Security',
		eyebrow: 'Threat Model & Verification',
		title: `Security & cryptography · ${SITE_NAME}`,
		heading: 'Security, threat model, and bundle integrity',
		description:
			'Inspect FileFerry’s threat model, AES-256-GCM + HKDF-SHA-256 Container v1 cipher suite, verifiable /crypto-files.json asset hashes, and vulnerability disclosure policy.',
		ogTitle: `Security & verifiable bundles · ${SITE_NAME}`,
		ogDescription:
			'Container v1 cryptographic guarantees, zero plaintext fallback, and SHA-256 bundle verification via /crypto-files.json.',
		canonical: canonicalFor('/security')
	},
	pricing: {
		key: 'pricing',
		path: '/pricing',
		navLabel: 'Pricing',
		eyebrow: 'Transparent Plans',
		title: `Pricing (Free, Pro & Self-Host) · ${SITE_NAME}`,
		heading: 'Free without sign-up, optional Pro, or MIT self-host',
		description:
			'Compare FileFerry Free (2 GB, 72 h, zero sign-up), optional Pro ($9/mo, 50 GB, 30 days, dashboard & CLI), and paywall-free MIT Docker self-hosting.',
		ogTitle: `${SITE_NAME} pricing — Free, $9/mo Pro, and MIT self-hosting`,
		ogDescription:
			'Send up to 2 GB anonymously for free, upgrade to Pro for 50 GB and 30-day retention, or self-host unlimited transfers under the MIT License.',
		canonical: canonicalFor('/pricing')
	},
	'self-host': {
		key: 'self-host',
		path: '/self-host',
		navLabel: 'Self-host',
		eyebrow: 'MIT License · 60-Second Kit',
		title: `Self-host in 60 seconds · ${SITE_NAME}`,
		heading: 'Self-host FileFerry in 60 seconds',
		description:
			'Deploy the MIT-licensed FileFerry stack on your own VPS, home server, or Raspberry Pi with Docker Compose, prebuilt multi-arch images, local disk or S3/R2 storage, and ./doctor.sh diagnostics.',
		ogTitle: `Self-host ${SITE_NAME} — 60-second MIT Docker kit`,
		ogDescription:
			'Zero paywalls, zero external billing dependencies, local disk by default or direct S3/R2/MinIO storage.',
		canonical: canonicalFor('/self-host')
	},
	privacy: {
		key: 'privacy',
		path: '/privacy',
		navLabel: 'Privacy',
		eyebrow: 'Zero Tracking Policy',
		title: `Privacy policy · ${SITE_NAME}`,
		heading: 'Plain-English privacy policy',
		description:
			'Zero analytics, zero ads, zero Caddy access logs, strict exclusion of ciphertext blobs from all backups, and clear details on PostgreSQL metadata retention.',
		ogTitle: `Privacy policy · ${SITE_NAME}`,
		ogDescription:
			'Zero third-party trackers, zero access logs, and ciphertext blobs strictly excluded from backups.',
		canonical: canonicalFor('/privacy')
	},
	terms: {
		key: 'terms',
		path: '/terms',
		navLabel: 'Terms',
		eyebrow: 'Service Terms & MIT License',
		title: `Terms of service · ${SITE_NAME}`,
		heading: 'Terms of service and MIT license',
		description:
			'Plain-English terms for using fileferry.app alongside the MIT License covering FileFerry’s open-source code and self-hosting kit.',
		ogTitle: `Terms of service & MIT License · ${SITE_NAME}`,
		ogDescription:
			'Clear expectations for ephemeral encrypted file transfers on fileferry.app and open-source MIT self-hosting.',
		canonical: canonicalFor('/terms')
	},
	support: {
		key: 'support',
		path: '/support',
		navLabel: 'Support',
		eyebrow: 'Help & Vulnerability Reporting',
		title: `Support & security contact · ${SITE_NAME}`,
		heading: 'Support, issue trackers, and security reporting',
		description:
			'Contact support@fileferry.app or security@fileferry.app, open GitHub or Codeberg issues, or submit a private security advisory.',
		ogTitle: `Support & security contact · ${SITE_NAME}`,
		ogDescription:
			'Direct email, GitHub & Codeberg issue trackers, and private vulnerability reporting.',
		canonical: canonicalFor('/support')
	}
};

export const HEADER_NAV_PAGES: readonly PublicPageMeta[] = [
	PAGES['how-it-works'],
	PAGES.security,
	PAGES.pricing,
	PAGES['self-host']
];

export const FOOTER_NAV_PAGES: readonly PublicPageMeta[] = [
	PAGES['how-it-works'],
	PAGES.security,
	PAGES.pricing,
	PAGES['self-host'],
	PAGES.privacy,
	PAGES.terms,
	PAGES.support
];

export const SITEMAP_PAGES: readonly PublicPageMeta[] = [PAGES.home, ...FOOTER_NAV_PAGES];

export const ROBOTS_DISALLOW_PATHS = [
	'/d/',
	'/api/',
	'/dashboard',
	'/style',
	'/crypto-check',
	'/offline'
] as const;

export function renderRobotsTxt(origin: string = SITE_ORIGIN): string {
	const base = origin.replace(/\/+$/, '');
	const lines = [
		'User-agent: *',
		...ROBOTS_DISALLOW_PATHS.map((path) => `Disallow: ${path}`),
		'',
		`Sitemap: ${base}/sitemap.xml`,
		''
	];
	return lines.join('\n');
}

export function renderSitemapXml(origin: string = SITE_ORIGIN): string {
	const base = origin.replace(/\/+$/, '');
	const urls = SITEMAP_PAGES.map((page) => {
		const loc = page.path === '/' ? `${base}/` : `${base}${page.path}`;
		return `\t<url>\n\t\t<loc>${loc}</loc>\n\t</url>`;
	}).join('\n');
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
