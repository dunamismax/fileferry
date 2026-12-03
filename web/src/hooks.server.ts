import type { Handle } from '@sveltejs/kit/hooks';

export const handle: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	const path = event.url.pathname;
	if (path.startsWith('/d/')) {
		response.headers.set('x-robots-tag', 'noindex, nofollow');
		response.headers.set('referrer-policy', 'no-referrer');
	} else if (path === '/style' || path.startsWith('/style/')) {
		response.headers.set('x-robots-tag', 'noindex, nofollow');
	}
	return response;
};
