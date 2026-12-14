/* Run: node --test web/tests/affiliates.test.ts (Node 22.18+ strips the types). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attribute, codeDiscount, commission, normalizeCode, parseRef, refCookie, safeTarget, splitLinkPath, type AffiliateConfig } from '../src/lib/affiliate-rules.ts';
import { priceOrder, type MembershipConfig, type Tier } from '../src/lib/membership-rules.ts';

const cfg: AffiliateConfig = { cookie_days: 30, hold_days: 30, default_commission_pct: 15, default_customer_discount_pct: 0, max_commission_pct: 30, max_customer_discount_pct: 15 };
const jane = { code: 'JANE', email: 'Jane@Lab.org', commission_pct: 15, customer_discount_pct: 10, status: 'active' };

test('codes are case-insensitive and limited to letters, digits and dashes', () => {
  assert.equal(normalizeCode('jane-lab'), 'JANE-LAB');
  assert.equal(normalizeCode('ab'), null);
  assert.equal(normalizeCode("x'; drop"), null);
  assert.deepEqual(splitLinkPath('jane/products/bpc-157'), { code: 'JANE', rest: 'products/bpc-157' });
});

test('links only ever redirect within this site', () => {
  assert.equal(safeTarget(''), '/');
  assert.equal(safeTarget('products/bpc-157'), '/products/bpc-157/');
  assert.equal(safeTarget('products/bpc-157', '?utm_source=ig'), '/products/bpc-157/?utm_source=ig');
  assert.equal(safeTarget('/evil.com'), '/evil.com');            // a path on this site, not another host
  assert.equal(safeTarget('..//evil.com'), '/');
  assert.equal(safeTarget('https:/evil.com'), '/');
  assert.equal(safeTarget('products', '?x=<script>'), '/products/');
});

test('the applied code is kept for cookie_days, HttpOnly, with how it arrived', () => {
  assert.match(refCookie('JANE', 'link', 30), /^ep_ref=link\.JANE; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/);
  assert.deepEqual(parseRef('link.JANE'), { code: 'JANE', source: 'link' });
  assert.deepEqual(parseRef('code.jane'), { code: 'JANE', source: 'code' });
  assert.deepEqual(parseRef('JANE'), { code: 'JANE', source: 'link' });
  assert.equal(parseRef('code.<x>'), null);
  assert.equal(parseRef(undefined), null);
});

test('a code shows its discount only while the affiliate is active', () => {
  assert.equal(codeDiscount(jane, cfg), 10);
  assert.equal(codeDiscount({ ...jane, customer_discount_pct: 0 }, cfg), 0);
  assert.equal(codeDiscount({ ...jane, status: 'paused' }, cfg), null);
  assert.equal(codeDiscount(null, cfg), null);
});

test('attribution: active only, never on the affiliate\'s own order, discount capped', () => {
  assert.deepEqual(attribute(jane, 'buyer@x.com', cfg), { code: 'JANE', discountPct: 10 });
  assert.equal(attribute(jane, ' jane@lab.org ', cfg), null);
  assert.equal(attribute({ ...jane, status: 'paused' }, 'buyer@x.com', cfg), null);
  assert.equal(attribute(null, 'buyer@x.com', cfg), null);
  assert.equal(attribute({ ...jane, customer_discount_pct: 40 }, 'b@x.com', cfg)!.discountPct, 15);
});

test('commission is on products after discount, before shipping, payable after the hold', () => {
  const c = commission(20000, 3000, 15, cfg, new Date('2027-01-01T00:00:00Z'));
  assert.deepEqual(c, { base: 17000, pct: 15, amount: 2550, payableAt: '2027-01-31T00:00:00.000Z' });
  assert.equal(commission(10000, 0, 99, cfg, new Date()).pct, 30, 'capped at max_commission_pct');
});

test('referral discount never stacks with member pricing and never passes the cap', () => {
  const base = { early_access: false, account_contact: false, bulk_pricing: false, batch_reservation: false, net30: false, tagline: '', free_shipping_over_usd: null };
  const navy: Tier = { ...base, id: 'navy', name: 'Navy', fee_usd: 0, credit_usd: 0, discount_pct: 0, reorder_discount_pct: 10 };
  const C: MembershipConfig = { max_total_discount_pct: 25, term_months: 12, tiers: [navy] };
  const ship = () => 0;
  assert.equal(priceOrder(C, { tier: navy, subtotal: 10000, memberPct: 0, promoPct: 10, storeShipping: ship, maxDiscountPct: 25 }).discountSource, 'promo');
  const both = priceOrder(C, { tier: navy, subtotal: 10000, memberPct: 25, promoPct: 10, storeShipping: ship, maxDiscountPct: 25 });
  assert.equal(both.discount, 2500); assert.equal(both.discountSource, 'member');
});
