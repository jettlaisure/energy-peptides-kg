/* Affiliate codes on the server: lookups, click counts and commissions in D1. Rules: ../lib/affiliate-rules.ts;
   settings: site.yaml `affiliates`. Payouts are made by the owner by hand (`kg affiliates report` / `kg affiliates paid`). */
import { catalog } from '../lib/catalog';
import { attribute, commission, normalizeCode, type Affiliate, type AffiliateConfig, type RefSource } from '../lib/affiliate-rules';

export const AFF_CFG: AffiliateConfig = {
  cookie_days: 30, hold_days: 30, default_commission_pct: 15, default_customer_discount_pct: 10, max_commission_pct: 30, max_customer_discount_pct: 15,
  ...((catalog.site as any).affiliates ?? {}),
};

export async function getAffiliate(db: D1Database, code: string | null | undefined): Promise<Affiliate | null> {
  const c = normalizeCode(code);
  if (!c) return null;
  return (await db.prepare(`SELECT code, email, commission_pct, customer_discount_pct, status FROM affiliates WHERE code = ?`).bind(c).first<Affiliate>()) ?? null;
}

export async function recordClick(db: D1Database, code: string): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  await db.prepare(`INSERT INTO affiliate_clicks (code, day, clicks) VALUES (?, ?, 1) ON CONFLICT(code, day) DO UPDATE SET clicks = clicks + 1`).bind(code, day).run();
}

/* The affiliate an order is credited to: the code in the checkout box, if it is an active affiliate's and not the buyer's own. */
export async function referralFor(db: D1Database, code: string | null | undefined, buyerEmail: string) {
  return attribute(await getAffiliate(db, code), buyerEmail, AFF_CFG);
}

/* Paid: earn the commission once (INSERT OR IGNORE keeps a repeated status report from earning twice). */
export async function earnCommission(db: D1Database, orderId: string): Promise<void> {
  const o = await db.prepare(`SELECT o.affiliate_code AS code, o.affiliate_source AS source, o.subtotal_cents, o.discount_cents, a.commission_pct
                              FROM orders o JOIN affiliates a ON a.code = o.affiliate_code WHERE o.id = ?`).bind(orderId)
    .first<{ code: string; source: RefSource | null; subtotal_cents: number; discount_cents: number; commission_pct: number }>();
  if (!o) return;
  const now = new Date();
  const c = commission(o.subtotal_cents, o.discount_cents, o.commission_pct, AFF_CFG, now);
  await db.prepare(`INSERT OR IGNORE INTO affiliate_commissions (order_id, code, source, base_cents, pct, amount_cents, status, earned_at, payable_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'earned', ?, ?)`).bind(orderId, o.code, o.source ?? 'link', c.base, c.pct, c.amount, now.toISOString(), c.payableAt).run();
}

/* Refunded: the commission is reversed. If it was already paid out, the row keeps paid_at so the report shows it as
   money to take back from the affiliate's next payout. */
export async function reverseCommission(db: D1Database, orderId: string): Promise<void> {
  await db.prepare(`UPDATE affiliate_commissions SET status = 'reversed', reversed_at = ? WHERE order_id = ? AND status IN ('earned', 'paid')`)
    .bind(new Date().toISOString(), orderId).run();
}
