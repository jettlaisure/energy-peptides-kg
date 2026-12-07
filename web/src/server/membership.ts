/* Membership on the server: accounts, store credit and membership fees in D1, emailed one-time codes, remembered
   devices. An account's tier, credit and discount are never revealed for an email until that email is verified on this
   device, so typing someone else's address shows nothing and unlocks nothing. Rules: ../lib/membership-rules.ts;
   tiers: site.yaml `membership`. */
import type { Env } from './env';
import { catalog } from '../lib/catalog';
import {
  effectiveTier, memberDiscount, creditBalance, allocateSpend, refundRestore, monthDayYear,
  type Account, type CreditRow, type MembershipConfig, type Tier,
} from '../lib/membership-rules';

export const CFG: MembershipConfig = (catalog.site as any).membership;
const DEVICE_DAYS: number = (catalog.site as any).membership?.device_days ?? 90;
export const COOKIE = 'ep_member';
const CODE_MINUTES = 10, MAX_ATTEMPTS = 5, MAX_SENDS_PER_HOUR = 3;

const enc = new TextEncoder();
async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const norm = (email: string) => email.trim().toLowerCase();
const nowIso = () => new Date().toISOString();

/* ---- accounts ---- */
export async function getAccount(db: D1Database, email: string): Promise<Account | null> {
  const r = await db.prepare(`SELECT tier, membership_start, membership_end, auto_renew, navy_reorder_discount_used FROM memberships WHERE email = ?`)
    .bind(norm(email)).first<{ tier: string; membership_start: string | null; membership_end: string | null; auto_renew: number; navy_reorder_discount_used: number }>();
  if (!r) return null;
  return { tier: r.tier as Account['tier'], start: r.membership_start, end: r.membership_end, autoRenew: !!r.auto_renew, navyReorderUsed: !!r.navy_reorder_discount_used };
}
export async function creditRows(db: D1Database, email: string): Promise<CreditRow[]> {
  const r = await db.prepare(`SELECT amount_cents, expires_at, reason, order_id FROM credit_ledger WHERE email = ?`).bind(norm(email))
    .all<{ amount_cents: number; expires_at: string; reason: string; order_id: string | null }>();
  return (r.results ?? []).map((x) => ({ amount: Number(x.amount_cents), expiresAt: x.expires_at, reason: x.reason, orderId: x.order_id }));
}
async function paidOrderCount(db: D1Database, email: string): Promise<number> {
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE email = ? AND status IN ('paid', 'refunded')`).bind(norm(email)).first<{ n: number }>();
  return Number(r?.n ?? 0);
}

/* Term ends: write an `expiry` row for credit that lapsed unused, and return the account to Navy. Idempotent, run
   whenever an account is read (a scheduled sweep comes with renewals in phase 2). */
export async function expireLapsed(db: D1Database, email: string, now = new Date()): Promise<void> {
  const e = norm(email);
  const rows = await creditRows(db, e);
  const lapsed = new Map<string, number>();
  for (const r of rows) if (Date.parse(r.expiresAt) <= now.getTime()) lapsed.set(r.expiresAt, (lapsed.get(r.expiresAt) ?? 0) + r.amount);
  const stmts = [...lapsed].filter(([, c]) => c > 0).map(([exp, c]) =>
    db.prepare(`INSERT INTO credit_ledger (email, amount_cents, reason, expires_at, created_at) VALUES (?, ?, 'expiry', ?, ?)`).bind(e, -c, exp, nowIso()));
  stmts.push(db.prepare(`UPDATE memberships SET tier = 'navy', membership_start = NULL, membership_end = NULL, updated_at = ?
                         WHERE email = ? AND tier != 'navy' AND membership_end IS NOT NULL AND membership_end <= ?`).bind(nowIso(), e, now.toISOString()));
  await db.batch(stmts);
}

export interface MemberContext {
  email: string; account: Account | null; tier: Tier; priorPaidOrders: number;
  discount: { pct: number; kind: 'tier' | 'reorder' | null };
  credit: { cents: number; expiresAt: string | null };
}
export async function memberContext(db: D1Database, email: string, now = new Date()): Promise<MemberContext> {
  const e = norm(email);
  await expireLapsed(db, e, now);
  const [account, rows, prior] = await Promise.all([getAccount(db, e), creditRows(db, e), paidOrderCount(db, e)]);
  const tier = effectiveTier(CFG, account, now);
  return { email: e, account, tier, priorPaidOrders: prior, discount: memberDiscount(tier, prior, account?.navyReorderUsed ?? false), credit: creditBalance(rows, now) };
}

/* Savings this membership year: discounts on orders placed in the term plus credit spent on them. */
export async function savedThisTerm(db: D1Database, email: string, start: string | null): Promise<number> {
  if (!start) return 0;
  const r = await db.prepare(`SELECT COALESCE(SUM(discount_cents + credit_cents), 0) AS n FROM orders WHERE email = ? AND status = 'paid' AND created_at >= ?`)
    .bind(norm(email), start).first<{ n: number }>();
  return Number(r?.n ?? 0);
}

/* ---- credit against an order ----
   Reserved when the order is created (so two tabs cannot spend it twice), released if the payment fails,
   restored with its original expiry if the order is refunded. */
export async function reserveCredit(db: D1Database, email: string, orderId: string, cents: number): Promise<void> {
  if (cents <= 0) return;
  const parts = allocateSpend(await creditRows(db, email), cents);
  await db.batch(parts.map((p) => db.prepare(`INSERT INTO credit_ledger (email, amount_cents, reason, order_id, expires_at, created_at) VALUES (?, ?, 'order_payment', ?, ?, ?)`)
    .bind(norm(email), p.cents, orderId, p.expiresAt, nowIso())));
}
export async function releaseCredit(db: D1Database, orderId: string): Promise<void> {
  await db.prepare(`DELETE FROM credit_ledger WHERE order_id = ? AND reason = 'order_payment'`).bind(orderId).run();
}
export async function restoreCreditForRefund(db: D1Database, orderId: string, email: string): Promise<void> {
  const done = await db.prepare(`SELECT 1 FROM credit_ledger WHERE order_id = ? AND reason = 'order_refund'`).bind(orderId).first();
  if (done) return;
  const r = await db.prepare(`SELECT amount_cents, expires_at FROM credit_ledger WHERE order_id = ? AND reason = 'order_payment'`).bind(orderId)
    .all<{ amount_cents: number; expires_at: string }>();
  const back = refundRestore((r.results ?? []).map((x) => ({ amount: Number(x.amount_cents), expiresAt: x.expires_at })));
  if (!back.length) return;
  await db.batch(back.map((b) => db.prepare(`INSERT INTO credit_ledger (email, amount_cents, reason, order_id, expires_at, created_at) VALUES (?, ?, 'order_refund', ?, ?, ?)`)
    .bind(norm(email), b.cents, orderId, b.expiresAt, nowIso())));
}
/* Navy's one-time reorder discount is spent once the discounted order is paid. */
export async function markReorderUsed(db: D1Database, email: string): Promise<void> {
  await db.prepare(`INSERT INTO memberships (email, tier, navy_reorder_discount_used, updated_at) VALUES (?, 'navy', 1, ?)
                    ON CONFLICT(email) DO UPDATE SET navy_reorder_discount_used = 1, updated_at = excluded.updated_at`).bind(norm(email), nowIso()).run();
}
export async function setAutoRenew(db: D1Database, email: string, on: boolean): Promise<void> {
  await db.prepare(`UPDATE memberships SET auto_renew = ?, updated_at = ? WHERE email = ?`).bind(on ? 1 : 0, nowIso(), norm(email)).run();
}

/* ---- membership fees ---- */
export function newMembershipPaymentId(): string {
  const t = Date.now().toString(36).toUpperCase();
  const r = crypto.getRandomValues(new Uint8Array(4)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '').toUpperCase();
  return `EM-${t}-${r}`;
}
export interface MembershipPayment {
  id: string; email: string; first_name: string; tier: string; kind: string; amount_cents: number; credit_cents: number;
  term_start: string; term_end: string; status: string; payment_id: string | null; applied_at: string | null;
}
export async function getMembershipPayment(db: D1Database, id: string): Promise<MembershipPayment | null> {
  return db.prepare(`SELECT * FROM membership_payments WHERE id = ?`).bind(id).first<MembershipPayment>();
}
export async function membershipPaymentIdByPayment(db: D1Database, paymentId: string): Promise<string | undefined> {
  const r = await db.prepare(`SELECT id FROM membership_payments WHERE payment_id = ?`).bind(paymentId).first<{ id: string }>();
  return r?.id;
}
export async function setMembershipPaymentStatus(db: D1Database, id: string, status: string, paymentId?: string, customerId?: string, error?: string): Promise<void> {
  await db.prepare(`UPDATE membership_payments SET status = ?, payment_id = COALESCE(?, payment_id), customer_id = COALESCE(?, customer_id), last_error = ? WHERE id = ?`)
    .bind(status, paymentId ?? null, customerId ?? null, error ?? null, id).run();
}

/* Paid: set the tier and term and grant the credit, once. Then the welcome email and the owner alert. */
export async function applyMembershipPayment(env: Env, id: string): Promise<void> {
  const db = env.DB;
  const claim = await db.prepare(`UPDATE membership_payments SET applied_at = ? WHERE id = ? AND status = 'paid' AND applied_at IS NULL`).bind(nowIso(), id).run();
  if (!(claim.meta.changes ?? 0)) return;   // not paid, or already applied
  const p = (await getMembershipPayment(db, id))!;
  await db.batch([
    db.prepare(`INSERT INTO memberships (email, tier, membership_start, membership_end, auto_renew, updated_at) VALUES (?, ?, ?, ?, 1, ?)
                ON CONFLICT(email) DO UPDATE SET tier = excluded.tier, membership_start = excluded.membership_start,
                  membership_end = excluded.membership_end, auto_renew = 1, updated_at = excluded.updated_at`)
      .bind(p.email, p.tier, p.term_start, p.term_end, nowIso()),
    db.prepare(`INSERT INTO credit_ledger (email, amount_cents, reason, order_id, expires_at, created_at) VALUES (?, ?, 'membership_grant', ?, ?, ?)`)
      .bind(p.email, p.credit_cents, p.id, p.term_end, nowIso()),
  ]);
  const tier = CFG.tiers.find((t) => t.id === p.tier)!;
  const balance = creditBalance(await creditRows(db, p.email)).cents;
  await Promise.all([sendWelcome(env, p, tier, balance), alertMembership(env, p, tier)]);
}

const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

async function resend(env: Env, from: string, to: string[], subject: string, text: string): Promise<boolean> {
  if (!env.RESEND_API_KEY) return false;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from, to, subject, text }), signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res?.ok) console.error('[member] resend', res?.status);
  return !!res?.ok;
}

/* Welcome email (spec "Emails"): leads with the credit and its expiry, then the discount and perks. */
async function sendWelcome(env: Env, p: MembershipPayment, tier: Tier, balance: number): Promise<void> {
  const site = catalog.site as any;
  const perks = [
    `${tier.discount_pct}% off every order, applied automatically`,
    tier.free_shipping_over_usd != null ? `Free ${site.shipping_method} shipping on orders over $${tier.free_shipping_over_usd} after your discount` : '',
    tier.early_access ? 'Early access to new compounds' : '',
    tier.account_contact ? 'A named account contact' : '',
    tier.batch_reservation ? 'Batch reservation on request' : '',
    tier.net30 ? 'Net-30 invoicing for verified institutions, on application' : '',
  ].filter(Boolean);
  const text = [
    `Hello ${p.first_name},`, '',
    p.kind === 'upgrade'
      ? `You are now a ${tier.name} member. ${usd(p.credit_cents)} has been added to your store credit, bringing your balance to ${usd(balance)}.`
      : `Welcome to ${tier.name}. Your ${usd(p.credit_cents)} store credit is ready to spend.`,
    `Credit balance: ${usd(balance)}, to use by ${monthDayYear(p.term_end)}.`, '',
    `Your membership runs until ${monthDayYear(p.term_end)} and renews automatically; you can turn renewal off from your account.`, '',
    'Included with your membership:', ...perks.map((x) => `- ${x}`), '',
    `Your discount comes off first, then your credit pays toward the rest of each order, shipping included. Confirm your email at checkout on each new device to see member pricing.`, '',
    `Your account: https://${site.domain}/account/`, '',
    `Store credit has no cash value and is non-refundable and non-transferable. The membership fee is not refunded.`,
    site.compliance_line,
  ].join('\n');
  const subject = p.kind === 'upgrade' ? `${usd(p.credit_cents)} added: you are now ${tier.name}` : `Your ${usd(p.credit_cents)} credit is ready`;
  await resend(env, env.MEMBER_EMAIL_FROM ?? 'Energy Peptides <members@energypeptides.us>', [p.email], subject, text);
}

/* Owner alert: no customer name or email, as with order alerts. */
async function alertMembership(env: Env, p: MembershipPayment, tier: Tier): Promise<void> {
  const title = `${p.kind === 'upgrade' ? 'Upgrade' : 'New member'}: ${tier.name} · ${usd(p.amount_cents)} · ${p.id}`;
  const body = `${tier.name} through ${p.term_end.slice(0, 10)} · credit granted ${usd(p.credit_cents)} · pack ${tier.name.toLowerCase()} labels and add the ${tier.name} card to their next order`
    + (tier.account_contact ? ' · assign a named account contact' : '');
  const sent: boolean[] = [];
  if (env.ALERT_SLACK_WEBHOOK_URL) sent.push(await fetch(env.ALERT_SLACK_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `:large_blue_circle: *${title}*\n${body}` }), signal: AbortSignal.timeout(5000) }).then((r) => r.ok).catch(() => false));
  if (env.ALERT_NTFY_TOPIC) sent.push(await fetch(`https://ntfy.sh/${encodeURIComponent(env.ALERT_NTFY_TOPIC)}`, { method: 'POST', body, headers: { Title: title }, signal: AbortSignal.timeout(5000) }).then((r) => r.ok).catch(() => false));
  if (env.ALERT_EMAIL_TO) sent.push(await resend(env, env.ALERT_EMAIL_FROM ?? 'Energy Peptides <alerts@energypeptides.us>', env.ALERT_EMAIL_TO.split(',').map((s) => s.trim()), title, body));
  if (!sent.some(Boolean)) console.log(`[alert] no channel configured\n${title}\n${body}`);
}

/* ---- remembered devices ---- */
export async function verifiedEmail(db: D1Database, token: string | undefined): Promise<string | null> {
  if (!token || token.length < 32) return null;
  const r = await db.prepare(`SELECT email FROM member_devices WHERE token_hash = ? AND expires_at > ?`)
    .bind(await sha256(token), new Date().toISOString()).first<{ email: string }>();
  return r?.email ?? null;
}
async function newDevice(db: D1Database, email: string): Promise<{ token: string; maxAge: number }> {
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const now = new Date(), exp = new Date(now.getTime() + DEVICE_DAYS * 86_400_000);
  await db.prepare(`INSERT INTO member_devices (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)`)
    .bind(await sha256(token), norm(email), now.toISOString(), exp.toISOString()).run();
  return { token, maxAge: DEVICE_DAYS * 86_400 };
}

export async function forgetDevice(db: D1Database, token: string | undefined): Promise<void> {
  if (token) await db.prepare(`DELETE FROM member_devices WHERE token_hash = ?`).bind(await sha256(token)).run();
}

/* ---- one-time codes ---- */
export async function issueCode(env: Env, email: string): Promise<{ ok: boolean; devCode?: string; error?: string }> {
  const e = norm(email), now = new Date();
  const row = await env.DB.prepare(`SELECT sends, window_start FROM member_codes WHERE email = ?`).bind(e).first<{ sends: number; window_start: string }>();
  const inWindow = row && now.getTime() - Date.parse(row.window_start) < 3_600_000;
  if (inWindow && row!.sends >= MAX_SENDS_PER_HOUR) return { ok: false, error: 'Too many codes requested. Try again in an hour.' };
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
  await env.DB.prepare(`INSERT INTO member_codes (email, code_hash, expires_at, attempts, sends, window_start) VALUES (?, ?, ?, 0, 1, ?)
                        ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0,
                          sends = CASE WHEN ? THEN member_codes.sends + 1 ELSE 1 END,
                          window_start = CASE WHEN ? THEN member_codes.window_start ELSE excluded.window_start END`)
    .bind(e, await sha256(`${e}:${code}`), new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString(), now.toISOString(), inWindow ? 1 : 0, inWindow ? 1 : 0).run();
  if (!env.RESEND_API_KEY) {
    if ((env.PAYMENT_MODE ?? 'stub') === 'stub') return { ok: true, devCode: code };   // local test mode only
    return { ok: false, error: 'Member pricing is not available right now.' };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.MEMBER_EMAIL_FROM ?? 'Energy Peptides <codes@energypeptides.us>', to: [e],
      subject: `Your Energy Peptides code: ${code}`,
      text: `Your Energy Peptides verification code is ${code}.\n\nIt expires in ${CODE_MINUTES} minutes. Enter it to see your membership, store credit and member pricing. If you did not request it, ignore this email.`,
    }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res?.ok) { console.error('[member] resend', res?.status); return { ok: false, error: 'The code could not be sent. Try again shortly.' }; }
  return { ok: true };
}

export async function checkCode(db: D1Database, email: string, code: string): Promise<{ ok: boolean; token?: string; maxAge?: number; error?: string }> {
  const e = norm(email);
  const row = await db.prepare(`SELECT code_hash, expires_at, attempts FROM member_codes WHERE email = ?`).bind(e)
    .first<{ code_hash: string; expires_at: string; attempts: number }>();
  if (!row || Date.parse(row.expires_at) < Date.now()) return { ok: false, error: 'That code has expired. Request a new one.' };
  if (row.attempts >= MAX_ATTEMPTS) return { ok: false, error: 'Too many attempts. Request a new code.' };
  if (row.code_hash !== (await sha256(`${e}:${String(code).trim()}`))) {
    await db.prepare(`UPDATE member_codes SET attempts = attempts + 1 WHERE email = ?`).bind(e).run();
    return { ok: false, error: 'That code is not right. Check the email and try again.' };
  }
  await db.prepare(`DELETE FROM member_codes WHERE email = ?`).bind(e).run();
  return { ok: true, ...(await newDevice(db, e)) };
}
