-- Orders live here (Cloudflare D1), never in the knowledge graph. No card data is ever stored.
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,                -- ep_<ulid-ish>
  created_at TEXT NOT NULL,
  status TEXT NOT NULL,               -- pending | requires_action | paid | failed | refunded | canceled
  email TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  shipping_json TEXT NOT NULL,        -- address as JSON
  subtotal_cents INTEGER NOT NULL,
  shipping_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  attestation_at TEXT NOT NULL,       -- when the 21+ / research-use attestation was accepted
  payment_mode TEXT NOT NULL,         -- stub | tagada
  payment_id TEXT,                    -- Tagada payment id
  customer_id TEXT,                   -- Tagada customer id
  last_error TEXT,
  ledger_synced_at TEXT,              -- set once `kg orders pull` has written the sold events
  discount_cents INTEGER NOT NULL DEFAULT 0,   -- member discount on products (subtotal is before it)
  member_level TEXT,                  -- tier priced at: Navy | Graphite | Black
  credit_cents INTEGER NOT NULL DEFAULT 0,     -- part of total_cents paid from store credit (the card paid the rest)
  discount_kind TEXT,                 -- tier | reorder (Navy's one-time 10%) | promo; null = no discount
  affiliate_code TEXT,                -- affiliates.code in the checkout box when the order was placed, or null
  affiliate_source TEXT               -- how that code arrived: link (/r/<code>) | code (typed at checkout)
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_payment ON orders(payment_id);
CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(email);
CREATE TABLE IF NOT EXISTS order_items (
  order_id TEXT NOT NULL REFERENCES orders(id),
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_cents INTEGER NOT NULL,
  PRIMARY KEY (order_id, sku)
);
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,                -- event id from Kashu/Tagada (dedupe)
  type TEXT NOT NULL,
  received_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS order_alerts (
  order_id TEXT NOT NULL REFERENCES orders(id),
  kind TEXT NOT NULL,                 -- paid (owner alert: ship / just-in-time pickup)
  sent_at TEXT NOT NULL,
  PRIMARY KEY (order_id, kind)
);
CREATE TABLE IF NOT EXISTS member_codes (   -- one live emailed code per email; hashed, 10-minute expiry
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sends INTEGER NOT NULL DEFAULT 0,      -- codes sent in the current hour window
  window_start TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS member_devices (  -- remembered devices; the cookie holds the token, only its hash is stored
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Paid membership (spec 2026-12-06). One row per account email; no row = Navy, nothing used.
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
-- Store credit: one row per change; balance = sum of rows whose expires_at is still ahead. A spend or a refund
-- restore carries the expiry of the grant it came from.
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
-- Membership fees: joins and upgrades (renewals in phase 2). Paid by card only, never by store credit.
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
CREATE TABLE IF NOT EXISTS launch_signups (  -- pre-launch lock page: emails to tell once when ordering opens
  email TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  source TEXT
);
-- Affiliate codes (2026-12-13; rules in src/lib/affiliate-rules.ts, settings in site.yaml `affiliates`).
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
CREATE TABLE IF NOT EXISTS admin_login_attempts (  -- affiliate admin: wrong passwords per IP, for the guess limit (admin/access.ts)
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL,
  window_start TEXT NOT NULL
);
