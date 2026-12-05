import type { RequestHandler } from '@sveltejs/kit';
import { renderRobotsTxt } from '#lib/site/pages.js';

export const GET: RequestHandler = () => {
	return new Response(renderRobotsTxt(), {
		headers: {
			'content-type': 'text/plain; charset=utf-8',
			'cache-control': 'public, max-age=3600'
		}
	});
};
