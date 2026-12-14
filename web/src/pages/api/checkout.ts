export const prerender = false;
import type { APIRoute } from 'astro';
import { productsBySku, cents, shippingCents, catalog } from '../../lib/catalog';
import { getEnv } from '../../server/env';
import { paymentAdapter } from '../../server/payments';
import { createOrder, newOrderId, setOrderPayment, soldSince } from '../../server/orders';
import { orderingOpen } from '../../server/ordering';
import { settleOrder } from '../../server/settle';
import { CFG, COOKIE, memberContext, reserveCredit, verifiedEmail } from '../../server/membership';
import { priceOrder } from '../../lib/membership-rules';
import { referralFor } from '../../server/affiliates';
import { REF_COOKIE, parseRef } from '../../lib/affiliate-rules';

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const POST: APIRoute = async ({ request, url, cookies }) => {
  const env = getEnv();
  // Checked before anything else: a sandbox processor approves every card and charges nothing, so
  // until the live store is attached no order may be recorded, whatever a stale page posts here.
  if (!orderingOpen(env)) return json({ error: 'Ordering is not open yet.' }, 503);

  let body: any;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }

  // ---- validate (never trust client prices) ----
  const items: { sku: string; qty: number }[] = Array.isArray(body?.items) ? body.items : [];
  if (items.length === 0) return json({ error: 'Your cart is empty.' }, 400);
  if (body?.attestation !== true) return json({ error: 'The research-use attestation is required.' }, 400);
  const c = body?.customer ?? {}, s = body?.shipping ?? {};
  for (const [k, v] of Object.entries({ email: c.email, firstName: c.firstName, lastName: c.lastName, line1: s.line1, city: s.city, state: s.state, postalCode: s.postalCode }))
    if (typeof v !== 'string' || !v.trim()) return json({ error: `Missing ${k}.` }, 400);
  if (!email.test(c.email)) return json({ error: 'Enter a valid email address.' }, 400);
  if (s.country && s.country !== 'US') return json({ error: 'We ship within the United States only.' }, 400);

  const lines = [];
  let subtotal = 0;
  for (const it of items) {
    const p = productsBySku.get(String(it.sku));
    const qty = Number(it.qty);
    if (!p || !Number.isInteger(qty) || qty < 1 || qty > 20) return json({ error: 'A cart line is invalid.' }, 400);
    if (!(p.in_stock && p.status === 'active')) return json({ error: `${p.name} is not available.` }, 409);
    const sold = await soldSince(env.DB, p.sku, catalog.generated_at);
    const avail = p.fulfilment === 'just_in_time' ? Math.max(p.on_hand, 10) : p.on_hand;   // JIT: one kit is collected on order
    if (avail - sold < qty) return json({ error: `Only ${Math.max(0, avail - sold)} of ${p.name} remain.` }, 409);
    const unit = cents(p.price_usd);
    lines.push({ sku: p.sku, name: p.name, quantity: qty, unitCents: unit });
    subtotal += unit * qty;
  }
  // Member pricing and store credit only when this device is verified for the checkout email (server/membership.ts).
  // Discount first, then shipping on what is left, then credit toward the total; the card pays the remainder.
  const buyer = c.email.trim().toLowerCase();
  const verified = (await verifiedEmail(env.DB, cookies.get(COOKIE)?.value)) === buyer;
  const ctx = verified ? await memberContext(env.DB, buyer) : null;
  const tier = ctx?.tier ?? CFG.tiers[0];
  const useCredit = body?.useCredit !== false;
  // Affiliate code (lib/affiliate-rules.ts): the order is credited to the code in the checkout box, applied by a link or
  // typed. Its customer discount is a promo, so priceOrder applies the larger of it and member pricing, never both,
  // never over the cap. The cookie only says how the code arrived (link or typed), for the report.
  const ref = await referralFor(env.DB, body?.affiliateCode, buyer).catch(() => null);
  const applied = parseRef(cookies.get(REF_COOKIE)?.value);
  const refSource = ref && applied?.code === ref.code ? applied.source : 'code';
  const p = priceOrder(CFG, { tier, subtotal, memberPct: ctx?.discount.pct ?? 0, promoPct: ref?.discountPct ?? 0, credit: useCredit ? ctx?.credit.cents ?? 0 : 0, storeShipping: shippingCents, maxDiscountPct: CFG.max_total_discount_pct });
  const discountKind = p.discountSource === 'member' ? ctx!.discount.kind : p.discountSource;

  // ---- record, reserve credit, then charge the card for what credit does not cover ----
  const orderId = newOrderId();
  const adapter = paymentAdapter(env);
  const paidByCredit = p.card === 0;
  await createOrder(env.DB, {
    id: orderId, email: buyer, firstName: c.firstName.trim(), lastName: c.lastName.trim(),
    shipping: { organization: s.organization ?? '', line1: s.line1, line2: s.line2 ?? '', city: s.city, state: s.state, postalCode: s.postalCode, country: 'US', phone: c.phone ?? '' },
    items: lines, subtotalCents: subtotal, shippingCents: p.shipping, totalCents: p.total, paymentMode: paidByCredit ? 'credit' : adapter.mode,
    discountCents: p.discount, memberLevel: tier.name, creditCents: p.creditApplied, discountKind, affiliateCode: ref?.code ?? null, affiliateSource: ref ? refSource : null,
  });
  try { await reserveCredit(env.DB, buyer, orderId, p.creditApplied); }
  catch { await setOrderPayment(env.DB, orderId, 'failed', undefined, undefined, 'credit changed'); return json({ error: 'Your store credit balance changed. Reload checkout and try again.' }, 409); }
  if (paidByCredit) {
    await setOrderPayment(env.DB, orderId, 'paid', `credit_${orderId}`);
    await settleOrder(env, orderId, 'paid');
    return json({ status: 'paid', orderId });
  }
  const result = await adapter.charge({
    orderId, amountCents: p.card, currency: 'USD', tagadaToken: String(body.tagadaToken ?? ''), scaRequired: Boolean(body.scaRequired),
    customer: { email: c.email, firstName: c.firstName, lastName: c.lastName, phone: c.phone },
    returnUrl: `${url.origin}/checkout/return/?order=${encodeURIComponent(orderId)}`,
    address: { line1: s.line1, line2: s.line2 ?? '', city: s.city, state: s.state, postalCode: s.postalCode, country: 'US' },
    metadata: { orderId, skus: lines.map((l) => `${l.sku}x${l.quantity}`).join(','), ruo_attested: 'true', credit_cents: String(p.creditApplied) },
  });
  if (result.status === 'failed') {
    await setOrderPayment(env.DB, orderId, 'failed', result.paymentId, undefined, result.error);
    await settleOrder(env, orderId, 'failed');   // store credit goes back
    return json({ status: 'failed', orderId, error: 'The payment was not approved. No charge was made.' }, 402);
  }
  await setOrderPayment(env.DB, orderId, result.status, result.paymentId, result.customerId);
  if (result.status === 'paid') await settleOrder(env, orderId, 'paid');   // owner alert; Navy reorder discount marked used
  return json(result.status === 'paid' ? { status: 'paid', orderId } : { status: 'requires_action', orderId, redirectUrl: result.redirectUrl });
};
