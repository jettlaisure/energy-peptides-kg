export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../../server/env';
import { COOKIE, memberContext, savedThisTerm, verifiedEmail } from '../../../server/membership';
import { CFG } from '../../../server/membership';
import { membershipPlan } from '../../../lib/membership-rules';

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/* The account for this device's verified email (account page, cart, product pages). Nothing without the cookie. */
export const GET: APIRoute = async ({ cookies }) => {
  const env = getEnv();
  const email = await verifiedEmail(env.DB, cookies.get(COOKIE)?.value);
  const canVerify = Boolean(env.RESEND_API_KEY) || (env.PAYMENT_MODE ?? 'stub') === 'stub';
  if (!email) return json({ signedIn: false, canVerify });
  const ctx = await memberContext(env.DB, email);
  const paid = ctx.tier.id !== 'navy';
  const upgrades = CFG.tiers.map((t) => ({ t, p: membershipPlan(CFG, ctx.account, t.id) })).filter((x) => x.p.ok)
    .map(({ t, p }) => ({ id: t.id, name: t.name, charge: (p as any).chargeCents, credit: (p as any).creditCents, kind: (p as any).kind }));
  return json({
    signedIn: true, email, tier: ctx.tier.name, tierId: ctx.tier.id,
    start: paid ? ctx.account?.start : null, end: paid ? ctx.account?.end : null, autoRenew: paid ? ctx.account?.autoRenew ?? true : null,
    credit: ctx.credit.cents, creditExpires: ctx.credit.expiresAt,
    saved: paid ? await savedThisTerm(env.DB, email, ctx.account?.start ?? null) : 0,
    discountPct: ctx.discount.pct, discountKind: ctx.discount.kind, priorOrders: ctx.priorPaidOrders,
    reorderAvailable: ctx.discount.kind === 'reorder', options: upgrades,
  });
};
