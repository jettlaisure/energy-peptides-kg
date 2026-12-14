/* Affiliate admin: reads and writes in the orders database (D1). The same rules as `kg affiliates` (kg/affiliates.py):
   owed now = earned commissions past the hold minus refunds already paid out; paid to date
   counts only commissions still standing (a refunded one, once taken back, nets out of what was paid); a payout marks those paid and settles
   the refunds. No customer names or emails are read here — orders appear by id, date and amount only. */

export interface AffiliateRow {
  code: string; name: string; email: string; status: string; commission_pct: number; customer_discount_pct: number;
  note: string | null; created_at: string;
  clicks_30d: number; clicks_total: number;
  link_orders: number; code_orders: number; link_sales_cents: number; code_sales_cents: number;
  payable_cents: number; held_cents: number; clawback_cents: number; paid_cents: number;
}
export interface OrderRow { order_id: string; created_at: string; source: string; base_cents: number; amount_cents: number; status: string; payable_at: string; paid_at: string | null; payout_ref: string | null }

const SUMMARY = `
  SELECT a.code, a.name, a.email, a.status, a.commission_pct, a.customer_discount_pct, a.note, a.created_at,
    (SELECT COALESCE(SUM(clicks), 0) FROM affiliate_clicks k WHERE k.code = a.code AND k.day >= ?2) AS clicks_30d,
    (SELECT COALESCE(SUM(clicks), 0) FROM affiliate_clicks k WHERE k.code = a.code) AS clicks_total,
    COUNT(CASE WHEN m.status != 'reversed' AND m.source = 'link' THEN 1 END) AS link_orders,
    COUNT(CASE WHEN m.status != 'reversed' AND m.source = 'code' THEN 1 END) AS code_orders,
    COALESCE(SUM(CASE WHEN m.status != 'reversed' AND m.source = 'link' THEN m.base_cents END), 0) AS link_sales_cents,
    COALESCE(SUM(CASE WHEN m.status != 'reversed' AND m.source = 'code' THEN m.base_cents END), 0) AS code_sales_cents,
    COALESCE(SUM(CASE WHEN m.status = 'earned' AND m.payable_at <= ?1 THEN m.amount_cents END), 0) AS payable_cents,
    COALESCE(SUM(CASE WHEN m.status = 'earned' AND m.payable_at > ?1 THEN m.amount_cents END), 0) AS held_cents,
    COALESCE(SUM(CASE WHEN m.status = 'reversed' AND m.paid_at IS NOT NULL THEN m.amount_cents END), 0) AS clawback_cents,
    COALESCE(SUM(CASE WHEN m.status = 'paid' THEN m.amount_cents END), 0) AS paid_cents
  FROM affiliates a LEFT JOIN affiliate_commissions m ON m.code = a.code`;

const since30 = (now: Date) => new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10);

export async function listAffiliates(db: D1Database, now = new Date()): Promise<AffiliateRow[]> {
  const r = await db.prepare(`${SUMMARY} GROUP BY a.code ORDER BY a.status, a.name COLLATE NOCASE`).bind(now.toISOString(), since30(now)).all<AffiliateRow>();
  return r.results ?? [];
}
export async function getAffiliate(db: D1Database, code: string, now = new Date()): Promise<AffiliateRow | null> {
  return db.prepare(`${SUMMARY} WHERE a.code = ?3 GROUP BY a.code`).bind(now.toISOString(), since30(now), code).first<AffiliateRow>();
}
export async function sales30d(db: D1Database, now = new Date()): Promise<{ orders: number; cents: number }> {
  const r = await db.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(base_cents), 0) AS cents FROM affiliate_commissions WHERE status != 'reversed' AND earned_at >= ?`)
    .bind(new Date(now.getTime() - 30 * 86400000).toISOString()).first<{ orders: number; cents: number }>();
  return { orders: r?.orders ?? 0, cents: r?.cents ?? 0 };
}
export async function ordersFor(db: D1Database, code: string, limit = 100): Promise<OrderRow[]> {
  const r = await db.prepare(`SELECT m.order_id, o.created_at, m.source, m.base_cents, m.amount_cents, m.status, m.payable_at, m.paid_at, m.payout_ref
                              FROM affiliate_commissions m JOIN orders o ON o.id = m.order_id WHERE m.code = ? ORDER BY o.created_at DESC LIMIT ?`)
    .bind(code, limit).all<OrderRow>();
  return r.results ?? [];
}

export async function codeExists(db: D1Database, code: string): Promise<boolean> {
  return !!(await db.prepare(`SELECT 1 AS x FROM affiliates WHERE code = ?`).bind(code).first());
}
export async function addAffiliate(db: D1Database, a: { code: string; name: string; email: string; commission: number; discount: number; note: string | null }): Promise<void> {
  await db.prepare(`INSERT INTO affiliates (code, name, email, commission_pct, customer_discount_pct, status, created_at, note) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`)
    .bind(a.code, a.name, a.email, a.commission, a.discount, new Date().toISOString(), a.note).run();
}
export async function updateAffiliate(db: D1Database, code: string, a: { name: string; email: string; commission: number; discount: number; note: string | null }): Promise<void> {
  await db.prepare(`UPDATE affiliates SET name = ?, email = ?, commission_pct = ?, customer_discount_pct = ?, note = ? WHERE code = ?`)
    .bind(a.name, a.email, a.commission, a.discount, a.note, code).run();
}
export async function setStatus(db: D1Database, code: string, status: 'active' | 'paused'): Promise<void> {
  await db.prepare(`UPDATE affiliates SET status = ? WHERE code = ?`).bind(status, code).run();
}
/* A payout made by hand: commissions past the hold become paid, and refunds taken back out of it are settled. */
export async function markPaid(db: D1Database, code: string, ref: string, now = new Date()): Promise<void> {
  const t = now.toISOString();
  await db.batch([
    db.prepare(`UPDATE affiliate_commissions SET status = 'paid', paid_at = ?, payout_ref = ? WHERE code = ? AND status = 'earned' AND payable_at <= ?`).bind(t, ref, code, t),
    db.prepare(`UPDATE affiliate_commissions SET status = 'clawed_back', payout_ref = COALESCE(payout_ref, '') || ? WHERE code = ? AND status = 'reversed' AND paid_at IS NOT NULL`).bind(` / deducted: ${ref}`, code),
  ]);
}
