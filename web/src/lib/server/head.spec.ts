import { describe, expect, it } from 'vitest';
import { buildHeadMeta, DOWNLOAD_PAGE_HEAD, serverHead } from './head.ts';

describe('serverHead and leak-free /d/[id] metadata', () => {
	it('produces leak-free generic OpenGraph and noindex tags for /d/[id]', () => {
		const meta = buildHeadMeta(DOWNLOAD_PAGE_HEAD);
		expect(meta.robots).toBe('noindex, nofollow');
		expect(meta.ogTitle).toBe('Encrypted file via FileFerry — End-to-end encrypted transfer');
		expect(meta.canonical).toBeNull();

		const html = serverHead(DOWNLOAD_PAGE_HEAD);
		expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
		expect(html).toContain(
			'<meta property="og:title" content="Encrypted file via FileFerry — End-to-end encrypted transfer" />'
		);
		expect(html).toContain('<meta property="og:site_name" content="FileFerry" />');
		expect(html).not.toContain('<script');
	});

	it('escapes HTML special characters cleanly', () => {
		const html = serverHead({
			title: 'Test <"Title"> & Co',
			description: 'Safe "desc" <tag>'
		});
		expect(html).toContain('&lt;&quot;Title&quot;&gt; &amp; Co');
		expect(html).toContain('Safe &quot;desc&quot; &lt;tag&gt;');
	});
});
