import { Site } from '#lib/server/api/site.js';
import type { PageServerLoad } from './$types.js';

export const ssr = true;

export const load: PageServerLoad = () => {
	const site = new Site(process.env, { candidate: true });
	return {
		mode: site.mode,
		billingEnabled: site.billingEnabled,
		freeLimits: site.freeLimits
	};
};
