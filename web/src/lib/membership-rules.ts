/* Membership rules, pure: no database, no Cloudflare. Shared by the checkout API, the account API, the membership page
   calculator, the order alert and the tests. Spec: "Membership Tiers Spec: Navy, Graphite, Black" (Jett, 2026-12-06).

   Navy is free. Graphite and Black are bought for a year; the fee comes back at once as store credit that expires at the
   end of that membership year. Order of operations at checkout: the discount comes off the product subtotal (tier
   discount OR promo, whichever is lower for the customer, never above the cap), shipping is worked out on what is left,
   then store credit pays toward the total, shipping included, and the card pays the rest.
   Tier settings live in site.yaml `membership`; nothing here hard-codes a price. */

export type TierId = 'navy' | 'graphite' | 'black';
export interface Tier {
  id: TierId; name: string; tagline: string;
  fee_usd: number; credit_usd: number;
  discount_pct: number;                 // on every order's product subtotal, while the membership is active
  reorder_discount_pct: number;         // Navy only: one time, on the account's second paid order
  free_shipping_over_usd: number | null; // after discount; null = the store's own rule
  early_access: boolean; account_contact: boolean; bulk_pricing: boolean; batch_reservation: boolean; net30: boolean;
}
export interface MembershipConfig { max_total_discount_pct: number; term_months: number; tiers: Tier[] }

/* One row per account in D1 (`memberships`). Absent row = Navy with nothing used. */
export interface Account { tier: TierId; start: string | null; end: string | null; autoRenew: boolean; navyReorderUsed: boolean }

const iso = (t: number) => new Date(t).toISOString();

export function tierById(cfg: MembershipConfig, id: string): Tier {
  return cfg.tiers.find((t) => t.id === id) ?? cfg.tiers[0];
}
export function tierRank(cfg: MembershipConfig, id: string): number {
  return Math.max(0, cfg.tiers.findIndex((t) => t.id === id));
}

/* The tier that prices an order now: a paid tier only while its term runs. */
export function effectiveTier(cfg: MembershipConfig, acct: Account | null, now: Date = new Date()): Tier {
  if (!acct || acct.tier === 'navy' || !acct.end || Date.parse(acct.end) <= now.getTime()) return cfg.tiers[0];
  return tierById(cfg, acct.tier);
}

/* Member discount for the next order. Navy's 10% applies only when the account has exactly one earlier paid order and
   the one-time flag is unused (the flag is set when that order is paid and never cleared, refunds included). */
export function memberDiscount(tier: Tier, priorPaidOrders: number, navyReorderUsed: boolean): { pct: number; kind: 'tier' | 'reorder' | null } {
  if (tier.discount_pct > 0) return { pct: tier.discount_pct, kind: 'tier' };
  if (tier.reorder_discount_pct > 0 && priorPaidOrders === 1 && !navyReorderUsed) return { pct: tier.reorder_discount_pct, kind: 'reorder' };
  return { pct: 0, kind: null };
}

export interface PriceInput {
  tier: Tier;
  subtotal: number;          // cents, products before any discount
  memberPct: number;         // from memberDiscount
  promoPct?: number;         // a promo code's percentage, if one is ever entered
  credit?: number;           // cents of live store credit available
  storeShipping: (net: number) => number;   // the store rule for non-member shipping
  maxDiscountPct: number;
}
export interface PriceResult {
  discountPct: number; discountSource: 'member' | 'promo' | null;
  discount: number; net: number; shipping: number; total: number;
  creditApplied: number; card: number;
}

/* No stacking: the larger of member and promo percentage wins, then the cap. Enforced here so nothing can exceed it. */
export function priceOrder(cfg: MembershipConfig, i: PriceInput): PriceResult {
  const promo = Math.max(0, i.promoPct ?? 0), member = Math.max(0, i.memberPct);
  const chosen = Math.max(member, promo);
  const discountPct = Math.min(chosen, cfg.max_total_discount_pct);
  const discountSource = chosen === 0 ? null : member >= promo ? 'member' : 'promo';
  const discount = Math.round((i.subtotal * discountPct) / 100);
  const net = i.subtotal - discount;
  const over = i.tier.free_shipping_over_usd;
  const shipping = over != null && net >= Math.round(over * 100) ? 0 : i.storeShipping(net);
  const total = net + shipping;
  const creditApplied = Math.min(Math.max(0, i.credit ?? 0), total);
  return { discountPct, discountSource, discount, net, shipping, total, creditApplied, card: total - creditApplied };
}

/* ---- store credit ledger ----
   Every row carries the expiry of the grant it belongs to: a spend or a refund restore uses the same date as the credit
   it came from. The balance is the sum of rows whose expiry is still ahead, so expired credit drops out on its own;
   the `expiry` row written at term end is the audit record of what lapsed. */
export interface CreditRow { amount: number; expiresAt: string; reason?: string; orderId?: string | null }
export interface Bucket { expiresAt: string; cents: number }

export function creditBuckets(rows: CreditRow[], now: Date = new Date()): Bucket[] {
  const by = new Map<string, number>();
  for (const r of rows) if (Date.parse(r.expiresAt) > now.getTime()) by.set(r.expiresAt, (by.get(r.expiresAt) ?? 0) + r.amount);
  return [...by].map(([expiresAt, cents]) => ({ expiresAt, cents })).filter((b) => b.cents > 0).sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}
export function creditBalance(rows: CreditRow[], now: Date = new Date()): { cents: number; expiresAt: string | null } {
  const b = creditBuckets(rows, now);
  return { cents: b.reduce((n, x) => n + x.cents, 0), expiresAt: b[0]?.expiresAt ?? null };
}
/* Spend rows for paying `amount` from credit, soonest-expiring first. */
export function allocateSpend(rows: CreditRow[], amount: number, now: Date = new Date()): Bucket[] {
  const out: Bucket[] = [];
  let left = amount;
  for (const b of creditBuckets(rows, now)) {
    if (left <= 0) break;
    const take = Math.min(left, b.cents);
    out.push({ expiresAt: b.expiresAt, cents: -take });
    left -= take;
  }
  if (left > 0) throw new Error('Not enough store credit');
  return out;
}
/* Rows restoring an order's credit after a refund: only the part whose original expiry is still ahead. */
export function refundRestore(orderSpends: CreditRow[], now: Date = new Date()): Bucket[] {
  return orderSpends.filter((r) => r.amount < 0 && Date.parse(r.expiresAt) > now.getTime()).map((r) => ({ expiresAt: r.expiresAt, cents: -r.amount }));
}

/* ---- buying a membership ---- */
export function addMonths(at: Date, months: number): Date {
  const d = new Date(at.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

export type Plan =
  | { ok: true; kind: 'join' | 'upgrade'; tier: TierId; chargeCents: number; creditCents: number; start: string; end: string }
  | { ok: false; error: string };

/* What buying `target` costs this account now. Store credit can never pay for it (the caller charges the card only). */
export function membershipPlan(cfg: MembershipConfig, acct: Account | null, target: string, now: Date = new Date()): Plan {
  const t = cfg.tiers.find((x) => x.id === target);
  if (!t || t.fee_usd <= 0) return { ok: false, error: 'Choose Graphite or Black.' };
  const current = effectiveTier(cfg, acct, now);
  if (current.id === 'navy') {
    return { ok: true, kind: 'join', tier: t.id, chargeCents: Math.round(t.fee_usd * 100), creditCents: Math.round(t.credit_usd * 100),
             start: iso(now.getTime()), end: addMonths(now, cfg.term_months).toISOString() };
  }
  const from = tierRank(cfg, current.id), to = tierRank(cfg, t.id);
  if (to === from) return { ok: false, error: `You are already a ${t.name} member.` };
  if (to < from) return { ok: false, error: 'A move to a lower tier takes effect at renewal. Write to us and we will arrange it.' };
  return { ok: true, kind: 'upgrade', tier: t.id,
           chargeCents: Math.round((t.fee_usd - current.fee_usd) * 100), creditCents: Math.round((t.credit_usd - current.credit_usd) * 100),
           start: acct!.start!, end: acct!.end! };
}

/* ---- presentation helpers (membership page calculator, product pages, cart) ---- */
export function memberPrice(cents: number, tier: Tier, cfg: MembershipConfig): number {
  return cents - Math.round((cents * Math.min(tier.discount_pct, cfg.max_total_discount_pct)) / 100);
}
/* A year's cash outlay on a tier for typical spend: the fee, plus whatever discounted spend the credit does not cover.
   Shipping and Navy's one-time reorder discount are left out; the calculator says so. */
export function yearlyCost(cfg: MembershipConfig, tier: Tier, perOrderCents: number, ordersPerYear: number): number {
  const spend = memberPrice(perOrderCents, tier, cfg) * ordersPerYear;
  const credit = Math.round(tier.credit_usd * 100), fee = Math.round(tier.fee_usd * 100);
  return fee + Math.max(0, spend - credit);
}

export function monthDayYear(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
