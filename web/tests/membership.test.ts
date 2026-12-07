/* Run: node --test web/tests/membership.test.ts (Node 22.18+ strips the types).
   Cases follow the acceptance criteria in the membership spec (Jett, 2026-12-06). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  effectiveTier, memberDiscount, priceOrder, creditBalance, allocateSpend, refundRestore, membershipPlan, addMonths,
  yearlyCost, memberPrice, type MembershipConfig, type Tier, type Account, type CreditRow,
} from '../src/lib/membership-rules.ts';

const base = { early_access: false, account_contact: false, bulk_pricing: false, batch_reservation: false, net30: false };
const navy: Tier = { ...base, id: 'navy', name: 'Navy', tagline: '', fee_usd: 0, credit_usd: 0, discount_pct: 0, reorder_discount_pct: 10, free_shipping_over_usd: null };
const graphite: Tier = { ...base, id: 'graphite', name: 'Graphite', tagline: '', fee_usd: 299, credit_usd: 225, discount_pct: 15, reorder_discount_pct: 0, free_shipping_over_usd: 100, early_access: true };
const black: Tier = { ...base, id: 'black', name: 'Black', tagline: '', fee_usd: 799, credit_usd: 799, discount_pct: 25, reorder_discount_pct: 0, free_shipping_over_usd: 100, early_access: true, account_contact: true, bulk_pricing: true, batch_reservation: true, net30: true };
const C: MembershipConfig = { max_total_discount_pct: 25, term_months: 12, tiers: [navy, graphite, black] };
const ship = (net: number) => (net >= 15000 ? 0 : 2495);
const now = new Date('2027-03-01T12:00:00Z');
const member = (tier: Account['tier'], end = '2028-03-01T12:00:00.000Z'): Account => ({ tier, start: '2027-03-01T12:00:00.000Z', end, autoRenew: true, navyReorderUsed: false });
const price = (tier: Tier, subtotal: number, extra: Partial<Parameters<typeof priceOrder>[1]> = {}) =>
  priceOrder(C, { tier, subtotal, memberPct: memberDiscount(tier, 5, false).pct, storeShipping: ship, maxDiscountPct: 25, ...extra });

test('Navy: no discount on the first order, 10% on the second, none after', () => {
  assert.equal(memberDiscount(navy, 0, false).pct, 0);
  assert.deepEqual(memberDiscount(navy, 1, false), { pct: 10, kind: 'reorder' });
  assert.equal(memberDiscount(navy, 2, false).pct, 0);
  assert.equal(memberDiscount(navy, 1, true).pct, 0, 'flag set: never twice, even after a refund');
});

test('a paid tier prices orders only while its term runs', () => {
  assert.equal(effectiveTier(C, null, now).id, 'navy');
  assert.equal(effectiveTier(C, member('graphite'), now).id, 'graphite');
  assert.equal(effectiveTier(C, member('graphite', '2027-03-01T12:00:00.000Z'), now).id, 'navy', 'drops to Navy at membership_end');
});

test('buying Graphite charges $299, grants $225 expiring at the term end', () => {
  const p = membershipPlan(C, null, 'graphite', now);
  assert.ok(p.ok);
  assert.deepEqual([p.kind, p.chargeCents, p.creditCents, p.end], ['join', 29900, 22500, '2028-03-01T12:00:00.000Z']);
});

test('buying Black charges $799 and grants $799', () => {
  const p = membershipPlan(C, null, 'black', now);
  assert.ok(p.ok && p.chargeCents === 79900 && p.creditCents === 79900);
});

test('Graphite → Black mid-term charges $500, adds $574 and keeps the end date', () => {
  const acct = member('graphite');
  const p = membershipPlan(C, acct, 'black', new Date('2027-07-01T00:00:00Z'));
  assert.ok(p.ok);
  assert.deepEqual([p.kind, p.chargeCents, p.creditCents, p.end], ['upgrade', 50000, 57400, acct.end]);
});

test('no same-tier rebuy and no mid-term downgrade', () => {
  assert.equal(membershipPlan(C, member('graphite'), 'graphite', now).ok, false);
  assert.equal(membershipPlan(C, member('black'), 'graphite', now).ok, false);
  assert.equal(membershipPlan(C, null, 'navy', now).ok, false);
});

test('Graphite $200 subtotal: $30 off, credit pays toward $170 plus shipping', () => {
  const r = price(graphite, 20000, { credit: 22500 });
  assert.deepEqual([r.discount, r.net, r.shipping, r.total, r.creditApplied, r.card], [3000, 17000, 0, 17000, 17000, 0]);
  const small = price(graphite, 10000, { credit: 5000 });   // $85 after discount: under $100, store shipping applies
  assert.deepEqual([small.net, small.shipping, small.creditApplied, small.card], [8500, 2495, 5000, 5995]);
});

test('Black $200 subtotal: $50 off and a promo cannot lower it further', () => {
  assert.equal(price(black, 20000).discount, 5000);
  assert.equal(price(black, 20000, { promoPct: 40 }).discount, 5000);
});

test('no order is discounted more than 25%, and promo and tier do not stack', () => {
  const navyPromo = priceOrder(C, { tier: navy, subtotal: 20000, memberPct: 10, promoPct: 30, storeShipping: ship, maxDiscountPct: 25 });
  assert.deepEqual([navyPromo.discountPct, navyPromo.discountSource], [25, 'promo']);
  const g = price(graphite, 20000, { promoPct: 10 });
  assert.deepEqual([g.discountPct, g.discountSource], [15, 'member'], 'the better of the two, not the sum');
});

test('credit balance, soonest-expiring spend first, and expired credit drops out', () => {
  const end1 = '2027-06-01T00:00:00.000Z', end2 = '2028-03-01T00:00:00.000Z';
  const rows: CreditRow[] = [{ amount: 10000, expiresAt: end1 }, { amount: 20000, expiresAt: end2 }];
  assert.deepEqual(creditBalance(rows, now), { cents: 30000, expiresAt: end1 });
  assert.deepEqual(allocateSpend(rows, 15000, now), [{ expiresAt: end1, cents: -10000 }, { expiresAt: end2, cents: -5000 }]);
  assert.deepEqual(creditBalance(rows, new Date('2027-07-01T00:00:00Z')), { cents: 20000, expiresAt: end2 });
  assert.throws(() => allocateSpend(rows, 40000, now));
});

test('a refund restores credit with its original expiry, unless that date has passed', () => {
  const spends: CreditRow[] = [{ amount: -10000, expiresAt: '2027-06-01T00:00:00.000Z' }, { amount: -5000, expiresAt: '2028-03-01T00:00:00.000Z' }];
  assert.deepEqual(refundRestore(spends, now), [{ expiresAt: '2027-06-01T00:00:00.000Z', cents: 10000 }, { expiresAt: '2028-03-01T00:00:00.000Z', cents: 5000 }]);
  assert.deepEqual(refundRestore(spends, new Date('2027-07-01T00:00:00Z')), [{ expiresAt: '2028-03-01T00:00:00.000Z', cents: 5000 }]);
});

test('term arithmetic keeps month ends sane', () => {
  assert.equal(addMonths(new Date('2028-02-29T10:00:00Z'), 12).toISOString(), '2029-02-28T10:00:00.000Z');
});

test('calculator: fee plus the discounted spend the credit does not cover', () => {
  assert.equal(memberPrice(20000, black, C), 15000);
  assert.equal(yearlyCost(C, navy, 20000, 12), 240000);
  assert.equal(yearlyCost(C, graphite, 20000, 12), 29900 + 204000 - 22500);
  assert.equal(yearlyCost(C, black, 20000, 12), 79900 + 180000 - 79900);
  assert.equal(yearlyCost(C, black, 10000, 2), 79900, 'unused credit is not money back');
});
