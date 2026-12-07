export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../../server/env';
import { COOKIE, memberContext, verifiedEmail } from '../../../server/membership';
import { memberLine } from '../../../server/member-view';

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/* Membership for the email typed at checkout. Revealed only when this device is verified for that email; otherwise the
   answer is the same for every address, so nobody learns whether an email has ordered before. */
export const POST: APIRoute = async ({ request, cookies }) => {
  const env = getEnv();
  const body = await request.json().catch(() => ({}));
  const email = String(body?.email ?? '').trim().toLowerCase();
  const verified = email && (await verifiedEmail(env.DB, cookies.get(COOKIE)?.value)) === email;
  const canVerify = Boolean(env.RESEND_API_KEY) || (env.PAYMENT_MODE ?? 'stub') === 'stub';
  if (!verified) return json({ verified: false, canVerify });
  const ctx = await memberContext(env.DB, email);
  return json({
    verified: true, tier: ctx.tier.name, tierId: ctx.tier.id, discountPct: ctx.discount.pct, discountKind: ctx.discount.kind,
    freeShippingOver: ctx.tier.free_shipping_over_usd, credit: ctx.credit.cents, creditExpires: ctx.credit.expiresAt, line: memberLine(ctx),
  });
};
