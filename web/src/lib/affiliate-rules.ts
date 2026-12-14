/* Affiliate codes, pure: no database, no Cloudflare. Shared by the /r/ link route, the referral and checkout APIs and
   the tests. Settings in site.yaml `affiliates`; affiliates themselves in D1 (`affiliates`, added with `kg affiliates add`).

   Each affiliate has one code. It reaches checkout two ways, and either way it is the same code in the same box:
     link   /r/<CODE>[/<path>] counts a click, applies the code (ep_ref cookie, cookie_days) and redirects to <path>
     typed  the customer enters the code at checkout (POST /api/referral), which applies it the same way
   Whatever code is in the checkout box when the order is placed gets the credit; removing it removes the credit.
   The code's customer discount, if any, is a promo (lib/membership-rules.ts priceOrder: never stacked with member
   pricing, never over the cap). When the order is paid the commission is earned on the product subtotal after
   discount, payable after hold_days; a refund reverses it. Nobody earns on their own orders. */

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

export type RefSource = 'link' | 'code';

/* Cookie value "<source>.<CODE>", e.g. "link.JANE" (arrived by link) or "code.JANE" (typed at checkout). */
export function parseRef(value: string | null | undefined): { code: string; source: RefSource } | null {
  const m = /^(link|code)\.(.+)$/.exec(String(value ?? ''));
  const code = normalizeCode(m ? m[2] : value);
  return code ? { code, source: m?.[1] === 'code' ? 'code' : 'link' } : null;
}
export function refCookie(code: string, source: RefSource, days: number, secure = true): string {
  return `${REF_COOKIE}=${source}.${code}; Path=/; Max-Age=${Math.round(days * 86400)}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}
export function clearRefCookie(secure = true): string {
  return `${REF_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}
/* The customer discount an active affiliate's code gives (before the self-referral check, which needs the email). */
export function codeDiscount(aff: Affiliate | null, cfg: AffiliateConfig): number | null {
  if (!aff || aff.status !== 'active') return null;
  return Math.min(Math.max(0, aff.customer_discount_pct), cfg.max_customer_discount_pct);
}

/* Whether an order with this code is credited to the affiliate, and the customer discount it gets. */
export function attribute(aff: Affiliate | null, buyerEmail: string, cfg: AffiliateConfig): { code: string; discountPct: number } | null {
  const discountPct = codeDiscount(aff, cfg);
  if (discountPct === null) return null;
  if (aff!.email.trim().toLowerCase() === buyerEmail.trim().toLowerCase()) return null;   // self-referral
  return { code: aff!.code, discountPct };
}

/* Commission on a paid order: product subtotal after the discount, before shipping; store credit does not change it. */
export function commission(subtotalCents: number, discountCents: number, pct: number, cfg: AffiliateConfig, earnedAt: Date) {
  const base = Math.max(0, subtotalCents - discountCents);
  const p = Math.min(Math.max(0, pct), cfg.max_commission_pct);
  return { base, pct: p, amount: Math.round((base * p) / 100), payableAt: new Date(earnedAt.getTime() + cfg.hold_days * 86400000).toISOString() };
}
