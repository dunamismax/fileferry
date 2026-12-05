import type { RequestHandler } from '@sveltejs/kit';
import { renderSitemapXml } from '#lib/site/pages.js';

export const GET: RequestHandler = () => {
	return new Response(renderSitemapXml(), {
		headers: {
			'content-type': 'application/xml; charset=utf-8',
			'cache-control': 'public, max-age=3600'
		}
	});
};
