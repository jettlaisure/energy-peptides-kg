export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../../server/env';
import { paymentAdapter } from '../../../server/payments';
import { orderingOpen } from '../../../server/ordering';
import { CFG, COOKIE, getAccount, newMembershipPaymentId, verifiedEmail } from '../../../server/membership';
import { settleMembership } from '../../../server/settle';
import { membershipPlan } from '../../../lib/membership-rules';

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/* Buy Graphite or Black (or upgrade Graphite → Black) for this device's verified email. The fee is charged to the card
   in full; store credit can never pay it. The tier and credit are granted once the payment is confirmed. */
export const POST: APIRoute = async ({ request, url, cookies }) => {
  const env = getEnv();
  if (!orderingOpen(env)) return json({ error: 'Membership opens with ordering.' }, 503);
  const email = await verifiedEmail(env.DB, cookies.get(COOKIE)?.value);
  if (!email) return json({ error: 'Confirm your email first.' }, 401);
  const body = await request.json().catch(() => ({}));
  const firstName = String(body?.firstName ?? '').trim(), lastName = String(body?.lastName ?? '').trim();
  if (!firstName || !lastName) return json({ error: 'Enter your name as it appears on the card.' }, 400);
  if (body?.attestation !== true) return json({ error: 'The research-use attestation is required.' }, 400);
  const plan = membershipPlan(CFG, await getAccount(env.DB, email), String(body?.tier ?? ''));
  if (!plan.ok) return json({ error: plan.error }, 409);

  const id = newMembershipPaymentId();
  const adapter = paymentAdapter(env);
  await env.DB.prepare(`INSERT INTO membership_payments (id, created_at, email, first_name, last_name, tier, kind, amount_cents, credit_cents, term_start, term_end, status, payment_mode)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`)
    .bind(id, new Date().toISOString(), email, firstName, lastName, plan.tier, plan.kind, plan.chargeCents, plan.creditCents, plan.start, plan.end, adapter.mode).run();
  const next = typeof body?.next === 'string' && body.next.startsWith('/') && !body.next.startsWith('//') ? body.next : '';
  const result = await adapter.charge({
    orderId: id, amountCents: plan.chargeCents, currency: 'USD', tagadaToken: String(body?.tagadaToken ?? ''), scaRequired: Boolean(body?.scaRequired),
    customer: { email, firstName, lastName },
    returnUrl: `${url.origin}/membership/join/return/?p=${encodeURIComponent(id)}${next ? `&next=${encodeURIComponent(next)}` : ''}`,
    metadata: { orderId: id, membership: `${plan.kind}:${plan.tier}`, ruo_attested: 'true' },
  });
  if (result.status === 'failed') {
    await settleMembership(env, id, 'failed', result.paymentId);
    return json({ status: 'failed', error: 'The payment was not approved. No charge was made.' }, 402);
  }
  await settleMembership(env, id, result.status, result.paymentId);
  return json(result.status === 'paid' ? { status: 'paid', id } : { status: 'requires_action', id, redirectUrl: result.redirectUrl });
};
