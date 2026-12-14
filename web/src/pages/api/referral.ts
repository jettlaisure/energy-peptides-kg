/* The customer discount carried by this browser's affiliate link, for the checkout summary. The checkout API re-checks
   it (and drops it for an affiliate's own orders), so the server's price is always the one charged. */
export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../server/env';
import { AFF_CFG, getAffiliate } from '../../server/affiliates';
import { REF_COOKIE } from '../../lib/affiliate-rules';

export const GET: APIRoute = async ({ cookies }) => {
  const aff = await getAffiliate(getEnv().DB, cookies.get(REF_COOKIE)?.value).catch(() => null);
  const discountPct = aff?.status === 'active' ? Math.min(Math.max(0, aff.customer_discount_pct), AFF_CFG.max_customer_discount_pct) : 0;
  return new Response(JSON.stringify({ discountPct }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
};
