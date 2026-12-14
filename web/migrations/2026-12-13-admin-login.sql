-- One-time migration (2026-12-13): affiliate admin password sign-in. New databases get this from schema.sql.
-- Run once: npx wrangler d1 execute energy-peptides-orders --remote --file=./migrations/2026-12-13-admin-login.sql
CREATE TABLE IF NOT EXISTS admin_login_attempts (  -- affiliate admin: wrong passwords per IP, for the guess limit (admin/access.ts)
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL,
  window_start TEXT NOT NULL
);
