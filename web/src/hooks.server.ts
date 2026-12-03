import type { Handle } from '@sveltejs/kit/hooks';
import { appendConnectSrc, directStorageConnectOrigin } from '#lib/server/csp.js';

export const handle: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	const path = event.url.pathname;
	if (path.startsWith('/d/')) {
		response.headers.set('x-robots-tag', 'noindex, nofollow');
		response.headers.set('referrer-policy', 'no-referrer');
	} else if (path === '/style' || path.startsWith('/style/')) {
		response.headers.set('x-robots-tag', 'noindex, nofollow');
	}

	const storageOrigin = directStorageConnectOrigin(process.env);
	if (storageOrigin) {
		const csp = response.headers.get('content-security-policy');
		if (csp) {
			response.headers.set('content-security-policy', appendConnectSrc(csp, storageOrigin));
		}
	}

	return response;
};
