export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../../server/env';
import { CFG, memberContext } from '../../../server/membership';

/* The membership line on the order confirmation page (spec "Upgrade prompts"). Returns only a message, never the
   account's details: after a first Navy order, the reorder discount; after the reorder discount, Graphite. */
export const GET: APIRoute = async ({ url }) => {
  const env = getEnv();
  const out = (d: unknown) => new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  const o = await env.DB.prepare(`SELECT email, status, discount_kind, member_level FROM orders WHERE id = ?`).bind(url.searchParams.get('order') ?? '')
    .first<{ email: string; status: string; discount_kind: string | null; member_level: string | null }>();
  if (!o || o.status !== 'paid' || (o.member_level && o.member_level !== 'Navy')) return out({ note: null });
  const ctx = await memberContext(env.DB, o.email);
  if (ctx.tier.id !== 'navy') return out({ note: null });
  const g = CFG.tiers.find((t) => t.id === 'graphite')!;
  if (ctx.priorPaidOrders === 1 && !ctx.account?.navyReorderUsed)
    return out({ note: { title: `Your next order is ${ctx.tier.reorder_discount_pct}% off.`, body: 'It applies automatically at checkout once you confirm your email.', href: '/products/', cta: 'Back to the catalog' } });
  if (o.discount_kind === 'reorder')
    return out({ note: { title: `Keep saving: join Graphite and get $${g.credit_usd} back to spend right away.`, body: `Then ${g.discount_pct}% off every order for a year.`, href: '/membership/', cta: 'See membership' } });
  return out({ note: null });
};
