-- One-time migration for databases created before paid membership (2026-12-06). New databases get this from schema.sql.
-- Run once: npx wrangler d1 execute energy-peptides-orders --remote --file=./migrations/2026-12-06-paid-membership.sql
-- The 2026-10-13 earned-by-spend levels were never stored (they were worked out from orders), so every existing
-- customer starts on Navy with nothing else to migrate (Jett, 2026-12-06).
ALTER TABLE orders ADD COLUMN credit_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN discount_kind TEXT;
CREATE TABLE IF NOT EXISTS memberships (
  email TEXT PRIMARY KEY,
  tier TEXT NOT NULL DEFAULT 'navy',            -- navy | graphite | black (paid tiers count only until membership_end)
  membership_start TEXT,
  membership_end TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 1,
  navy_reorder_discount_used INTEGER NOT NULL DEFAULT 0,   -- set when the discounted second order is paid; never cleared
  account_contact TEXT,                         -- Black: named contact, set by the owner
  net30_approved INTEGER NOT NULL DEFAULT 0,    -- Black: verified institutions only, set by the owner
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS credit_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,                -- + grant / − spend / + refund / − expiry
  reason TEXT NOT NULL,                         -- membership_grant | order_payment | order_refund | expiry | admin_adjustment
  order_id TEXT,                                -- orders.id or membership_payments.id
  note TEXT,                                    -- required for admin_adjustment
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credit_email ON credit_ledger(email);
CREATE INDEX IF NOT EXISTS idx_credit_order ON credit_ledger(order_id);
CREATE TABLE IF NOT EXISTS membership_payments (
  id TEXT PRIMARY KEY,                          -- EM-<time>-<rand>
  created_at TEXT NOT NULL,
  email TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  tier TEXT NOT NULL,
  kind TEXT NOT NULL,                           -- join | upgrade | renew
  amount_cents INTEGER NOT NULL,
  credit_cents INTEGER NOT NULL,
  term_start TEXT NOT NULL,
  term_end TEXT NOT NULL,
  status TEXT NOT NULL,                         -- pending | requires_action | paid | failed | refunded
  payment_mode TEXT NOT NULL,
  payment_id TEXT,
  customer_id TEXT,
  last_error TEXT,
  applied_at TEXT                               -- when the tier and credit were granted (idempotency)
);
CREATE INDEX IF NOT EXISTS idx_mpay_payment ON membership_payments(payment_id);
