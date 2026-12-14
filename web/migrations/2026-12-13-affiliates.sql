-- One-time migration for databases created before affiliate links (2026-12-13). New databases get this from schema.sql.
-- Run once: npx wrangler d1 execute energy-peptides-orders --remote --file=./migrations/2026-12-13-affiliates.sql
ALTER TABLE orders ADD COLUMN affiliate_code TEXT;
ALTER TABLE orders ADD COLUMN affiliate_source TEXT;
CREATE TABLE IF NOT EXISTS affiliates (
  code TEXT PRIMARY KEY,                        -- upper case A-Z 0-9 -, 3-24 chars; typed at checkout, or the link /r/<code>
  name TEXT NOT NULL,
  email TEXT NOT NULL,                          -- lower case; orders placed with this email earn nothing (self-referral)
  commission_pct REAL NOT NULL,
  customer_discount_pct REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',        -- active | paused (a paused code is refused; its link still redirects)
  created_at TEXT NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS affiliate_clicks (   -- link visits per affiliate per UTC day (no IPs or other visitor data)
  code TEXT NOT NULL,
  day TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (code, day)
);
CREATE TABLE IF NOT EXISTS affiliate_commissions (  -- one row per paid order placed with an affiliate code
  order_id TEXT PRIMARY KEY REFERENCES orders(id),
  code TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'link',          -- link | code (typed), copied from the order
  base_cents INTEGER NOT NULL,                  -- product subtotal after discount
  pct REAL NOT NULL,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL,                         -- earned | paid | reversed (refunded; if paid_at is set, owed back) | clawed_back
  earned_at TEXT NOT NULL,
  payable_at TEXT NOT NULL,                     -- earned_at + hold_days
  reversed_at TEXT,
  paid_at TEXT,
  payout_ref TEXT                               -- what the owner paid with (e.g. "PayPal 2027-01-31")
);
CREATE INDEX IF NOT EXISTS idx_comm_code ON affiliate_commissions(code, status);
