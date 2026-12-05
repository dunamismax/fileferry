import { describe, expect, it } from 'vitest';
import { CRYPTO_FILES_PATH, SECURITY_HEADERS } from '../../../server/app.ts';
import {
	CHUNK_SIZE,
	CONTAINER_VERSION,
	GCM_IV_BYTES,
	GCM_TAG_BYTES,
	MASTER_KEY_BASE64URL_LENGTH,
	MASTER_KEY_BYTES,
	PBKDF2_ITERATIONS,
	VERIFY_WORD_COUNT
} from '../crypto/constants.ts';
import { CHUNK_SIZE_BYTES, DEFAULT_FREE_LIMITS, DEFAULT_PRO_LIMITS } from '../server/api/site.ts';
import { DOWNLOAD_PAGE_HEAD } from '../server/head.ts';
import { MAX_AUTH_FAILURES } from '../server/transfers/service.ts';
import {
	FOOTER_NAV_PAGES,
	HEADER_NAV_PAGES,
	PAGES,
	renderRobotsTxt,
	renderSitemapXml,
	ROBOTS_DISALLOW_PATHS,
	SITEMAP_PAGES
} from './pages.ts';
import {
	CRYPTO_POLICY,
	FREE_TIER_POLICY,
	PRIVACY_POLICY,
	PRO_TIER_POLICY,
	SITE_ORIGIN,
	SUPPORT_CHANNELS
} from './policies.ts';

describe('site/policies.ts stays synchronized with server config and crypto constants', () => {
	it('matches Free tier server limits (DEFAULT_FREE_LIMITS)', () => {
		expect(FREE_TIER_POLICY.maxTransferBytes).toBe(DEFAULT_FREE_LIMITS.maxTransferBytes);
		expect(FREE_TIER_POLICY.allowedRetentionSeconds).toEqual(
			DEFAULT_FREE_LIMITS.allowedRetentionSeconds
		);
		expect(FREE_TIER_POLICY.defaultRetentionSeconds).toBe(
			DEFAULT_FREE_LIMITS.defaultRetentionSeconds
		);
		expect(FREE_TIER_POLICY.maxRetentionSeconds).toBe(DEFAULT_FREE_LIMITS.maxRetentionSeconds);
		expect(FREE_TIER_POLICY.defaultMaxDownloads).toBe(DEFAULT_FREE_LIMITS.defaultMaxDownloads);
		expect(FREE_TIER_POLICY.maxDownloads).toBe(DEFAULT_FREE_LIMITS.maxDownloads);
		expect(FREE_TIER_POLICY.activeStorageQuotaBytes).toBe(
			DEFAULT_FREE_LIMITS.activeStorageQuotaBytes
		);
	});

	it('matches Pro tier server limits (DEFAULT_PRO_LIMITS)', () => {
		expect(PRO_TIER_POLICY.maxTransferBytes).toBe(DEFAULT_PRO_LIMITS.maxTransferBytes);
		expect(PRO_TIER_POLICY.allowedRetentionSeconds).toEqual(
			DEFAULT_PRO_LIMITS.allowedRetentionSeconds
		);
		expect(PRO_TIER_POLICY.defaultRetentionSeconds).toBe(
			DEFAULT_PRO_LIMITS.defaultRetentionSeconds
		);
		expect(PRO_TIER_POLICY.maxRetentionSeconds).toBe(DEFAULT_PRO_LIMITS.maxRetentionSeconds);
		expect(PRO_TIER_POLICY.defaultMaxDownloads).toBe(DEFAULT_PRO_LIMITS.defaultMaxDownloads);
		expect(PRO_TIER_POLICY.maxDownloads).toBe(DEFAULT_PRO_LIMITS.maxDownloads);
		expect(PRO_TIER_POLICY.activeStorageQuotaBytes).toBe(
			DEFAULT_PRO_LIMITS.activeStorageQuotaBytes
		);
	});

	it('matches Container v1 cryptographic constants and auth lockout threshold', () => {
		expect(CRYPTO_POLICY.containerVersion).toBe(CONTAINER_VERSION);
		expect(CRYPTO_POLICY.chunkSizeBytes).toBe(CHUNK_SIZE);
		expect(CRYPTO_POLICY.chunkSizeBytes).toBe(CHUNK_SIZE_BYTES);
		expect(CRYPTO_POLICY.gcmIvBytes).toBe(GCM_IV_BYTES);
		expect(CRYPTO_POLICY.gcmTagBytes).toBe(GCM_TAG_BYTES);
		expect(CRYPTO_POLICY.masterKeyBytes).toBe(MASTER_KEY_BYTES);
		expect(CRYPTO_POLICY.masterKeyBits).toBe(MASTER_KEY_BYTES * 8);
		expect(CRYPTO_POLICY.masterKeyBase64UrlLength).toBe(MASTER_KEY_BASE64URL_LENGTH);
		expect(CRYPTO_POLICY.pbkdf2Iterations).toBe(PBKDF2_ITERATIONS);
		expect(CRYPTO_POLICY.verifyWordCount).toBe(VERIFY_WORD_COUNT);
		expect(CRYPTO_POLICY.maxAuthFailures).toBe(MAX_AUTH_FAILURES);
		expect(CRYPTO_POLICY.cryptoFilesPath).toBe(CRYPTO_FILES_PATH);
		expect(CRYPTO_POLICY.fallbackToPlaintext).toBe(false);
	});

	it('matches server security & privacy headers and support channels (Q-7)', () => {
		expect(PRIVACY_POLICY.downloadRobotsDirective).toBe(DOWNLOAD_PAGE_HEAD.robots);
		expect(PRIVACY_POLICY.permissionsPolicy).toBe(SECURITY_HEADERS['permissions-policy']);
		expect(PRIVACY_POLICY.blobsExcludedFromBackups).toBe(true);
		expect(PRIVACY_POLICY.caddyAccessLogsEnabled).toBe(false);
		expect(PRIVACY_POLICY.thirdPartyAnalyticsEnabled).toBe(false);

		expect(SUPPORT_CHANNELS.supportEmail).toBe('support@fileferry.app');
		expect(SUPPORT_CHANNELS.securityEmail).toBe('security@fileferry.app');
		expect(SUPPORT_CHANNELS.githubIssuesUrl).toContain('github.com/dunamismax/fileferry/issues');
		expect(SUPPORT_CHANNELS.codebergIssuesUrl).toContain(
			'codeberg.org/dunamismax/fileferry/issues'
		);
	});
});

describe('site/pages.ts metadata, sitemap.xml, and robots.txt', () => {
	it('defines unique canonical metadata for every public page', () => {
		const entries = Object.values(PAGES);
		const paths = new Set(entries.map((p) => p.path));
		const canonicals = new Set(entries.map((p) => p.canonical));
		expect(paths.size).toBe(entries.length);
		expect(canonicals.size).toBe(entries.length);

		for (const page of entries) {
			expect(page.title.length).toBeGreaterThan(5);
			expect(page.description.length).toBeGreaterThan(20);
			expect(page.canonical.startsWith(SITE_ORIGIN)).toBe(true);
		}
		expect(HEADER_NAV_PAGES.length).toBe(4);
		expect(FOOTER_NAV_PAGES.length).toBe(7);
		expect(SITEMAP_PAGES.length).toBe(8);
	});

	it('renders valid robots.txt disallowing private routes and pointing to sitemap.xml', () => {
		const robots = renderRobotsTxt();
		expect(robots).toContain('User-agent: *');
		for (const disallowed of ROBOTS_DISALLOW_PATHS) {
			expect(robots).toContain(`Disallow: ${disallowed}`);
		}
		expect(robots).toContain(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`);
	});

	it('renders sitemap.xml containing only public indexable routes', () => {
		const xml = renderSitemapXml();
		expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
		for (const page of SITEMAP_PAGES) {
			expect(xml).toContain(`<loc>${page.canonical}</loc>`);
		}
		expect(xml).not.toContain('/d/');
		expect(xml).not.toContain('/api/');
		expect(xml).not.toContain('/style');
		expect(xml).not.toContain('/dashboard');
	});
});
