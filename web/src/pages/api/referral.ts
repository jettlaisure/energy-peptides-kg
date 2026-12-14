/* The affiliate code in this browser's checkout box. Applied by an affiliate link (/r/<CODE>) or typed at checkout;
   either way it is kept in the ep_ref cookie for cookie_days. The checkout API re-checks the code it is sent (and
   drops it on an affiliate's own order), so the server's price is always the one charged. Rules: lib/affiliate-rules.ts.
     GET     the applied code and its discount, if any
     POST    { code } apply a typed code
     DELETE  remove the code */
export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../server/env';
import { AFF_CFG, getAffiliate } from '../../server/affiliates';
import { REF_COOKIE, clearRefCookie, codeDiscount, normalizeCode, parseRef, refCookie } from '../../lib/affiliate-rules';

const json = (d: unknown, status = 200, cookie?: string) => {
  const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' });
  if (cookie) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(d), { status, headers });
};

export const GET: APIRoute = async ({ cookies }) => {
  const ref = parseRef(cookies.get(REF_COOKIE)?.value);
  const pct = ref ? codeDiscount(await getAffiliate(getEnv().DB, ref.code).catch(() => null), AFF_CFG) : null;
  return pct === null ? json({ code: null }) : json({ code: ref!.code, source: ref!.source, discountPct: pct });
};

export const POST: APIRoute = async ({ request, url }) => {
  const body = await request.json().catch(() => ({}));
  const code = normalizeCode(body?.code);
  const pct = code ? codeDiscount(await getAffiliate(getEnv().DB, code).catch(() => null), AFF_CFG) : null;
  if (pct === null) {
    await new Promise((r) => setTimeout(r, 300));   // slows guessing
    return json({ error: 'That code is not valid.' }, 404);
  }
  return json({ code, source: 'code', discountPct: pct }, 200, refCookie(code!, 'code', AFF_CFG.cookie_days, url.protocol === 'https:'));
};

export const DELETE: APIRoute = async ({ url }) => json({ code: null }, 200, clearRefCookie(url.protocol === 'https:'));
