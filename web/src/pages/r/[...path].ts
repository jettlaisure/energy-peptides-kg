/* Affiliate link: /r/<CODE>[/<path>] → count the click, apply the code at checkout (for cookie_days), go to <path> on
   this site. An unknown or paused code still lands the visitor on the page, with nothing applied. Rules: lib/affiliate-rules.ts. */
export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../server/env';
import { AFF_CFG, getAffiliate, recordClick } from '../../server/affiliates';
import { refCookie, safeTarget, splitLinkPath } from '../../lib/affiliate-rules';

export const GET: APIRoute = async ({ params, url }) => {
  const env = getEnv();
  const { code, rest } = splitLinkPath(params.path);
  const headers = new Headers({ location: safeTarget(rest, url.search), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  const aff = code ? await getAffiliate(env.DB, code).catch(() => null) : null;
  if (aff?.status === 'active') {
    await recordClick(env.DB, aff.code).catch(() => {});
    headers.append('set-cookie', refCookie(aff.code, 'link', AFF_CFG.cookie_days, url.protocol === 'https:'));
  }
  return new Response(null, { status: 302, headers });
};
