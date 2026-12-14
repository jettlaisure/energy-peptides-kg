/* Affiliate links, pure: no database, no Cloudflare. Shared by the /r/ link route, the checkout API and the tests.
   Settings in site.yaml `affiliates`; affiliates themselves in D1 (`affiliates`, added with `kg affiliates add`).

   A link /r/<CODE>[/<path>] records a click, sets the ep_ref cookie for cookie_days (the last link clicked wins) and
   redirects to <path> on this site. At checkout the order records the code; the affiliate's customer discount, if any,
   is a promo (lib/membership-rules.ts priceOrder: never stacked with member pricing, never over the cap). When the
   order is paid the commission is earned on the product subtotal after discount, payable after hold_days; a refund
   reverses it. Nobody earns on their own orders. */

export interface AffiliateConfig {
  cookie_days: number; hold_days: number;
  default_commission_pct: number; default_customer_discount_pct: number;
  max_commission_pct: number; max_customer_discount_pct: number;
}
export interface Affiliate { code: string; email: string; commission_pct: number; customer_discount_pct: number; status: string }

export const REF_COOKIE = 'ep_ref';
const CODE = /^[A-Z0-9-]{3,24}$/;

/* Codes are case-insensitive in links and stored upper case. null = not a possible code. */
export function normalizeCode(raw: string | null | undefined): string | null {
  const c = String(raw ?? '').trim().toUpperCase();
  return CODE.test(c) ? c : null;
}

/* Where a link may send a visitor: a path on this site only. Anything odd falls back to the home page, so a link can
   never be used to redirect someone to another website. */
export function safeTarget(rest: string, search = ''): string {
  const path = rest.replace(/^\/+|\/+$/g, '');
  if (path && (!/^[A-Za-z0-9._\-/]+$/.test(path) || path.includes('..') || path.includes('//'))) return '/';
  const q = search && /^\?[A-Za-z0-9._\-=&%+]*$/.test(search) ? search : '';
  return `/${path}${path && !path.includes('.') ? '/' : ''}${q}`;
}

export function splitLinkPath(param: string | undefined): { code: string | null; rest: string } {
  const [first = '', ...rest] = String(param ?? '').split('/');
  return { code: normalizeCode(first), rest: rest.join('/') };
}

export function refCookie(code: string, days: number, secure = true): string {
  return `${REF_COOKIE}=${code}; Path=/; Max-Age=${Math.round(days * 86400)}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/* Whether an order is credited to an affiliate, and the customer discount it gets. */
export function attribute(aff: Affiliate | null, buyerEmail: string, cfg: AffiliateConfig): { code: string; discountPct: number } | null {
  if (!aff || aff.status !== 'active') return null;
  if (aff.email.trim().toLowerCase() === buyerEmail.trim().toLowerCase()) return null;   // self-referral
  return { code: aff.code, discountPct: Math.min(Math.max(0, aff.customer_discount_pct), cfg.max_customer_discount_pct) };
}

/* Commission on a paid order: product subtotal after the discount, before shipping; store credit does not change it. */
export function commission(subtotalCents: number, discountCents: number, pct: number, cfg: AffiliateConfig, earnedAt: Date) {
  const base = Math.max(0, subtotalCents - discountCents);
  const p = Math.min(Math.max(0, pct), cfg.max_commission_pct);
  return { base, pct: p, amount: Math.round((base * p) / 100), payableAt: new Date(earnedAt.getTime() + cfg.hold_days * 86400000).toISOString() };
}
