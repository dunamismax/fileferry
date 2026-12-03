import type { Handle } from '@sveltejs/kit/hooks';

export const handle: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	if (event.url.pathname.startsWith('/d/')) {
		response.headers.set('x-robots-tag', 'noindex, nofollow');
		response.headers.set('referrer-policy', 'no-referrer');
	}
	return response;
};
