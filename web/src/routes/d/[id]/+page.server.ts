import { buildHeadMeta, DOWNLOAD_PAGE_HEAD } from '#lib/server/head.js';
import type { PageServerLoad } from './$types.js';

/**
 * Zero-oracle download page loader: NEVER queries PostgreSQL or touches transfer
 * state so `/d/<real>`, `/d/<burned>`, and `/d/<random>` return identical HTML,
 * status 200, and generic OpenGraph tags, and link previews NEVER burn transfers.
 */
export const load: PageServerLoad = () => {
	return {
		head: buildHeadMeta(DOWNLOAD_PAGE_HEAD)
	};
};
