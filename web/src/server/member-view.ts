/* Plain-words membership lines for checkout. Concrete numbers, no urgency (spec "Voice"). */
import type { MemberContext } from './membership';
import { CFG } from './membership';
import { monthDayYear } from '../lib/membership-rules';

const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

export function memberLine(ctx: MemberContext): string {
  const credit = ctx.credit.cents > 0 && ctx.credit.expiresAt ? ` ${usd(ctx.credit.cents)} store credit to use by ${monthDayYear(ctx.credit.expiresAt)}.` : '';
  if (ctx.tier.id !== 'navy') return `${ctx.tier.name} member: ${ctx.tier.discount_pct}% off this order.${credit}`;
  if (ctx.discount.kind === 'reorder') return `Navy: ${ctx.discount.pct}% off this order, your first reorder.${credit}`;
  if (ctx.priorPaidOrders === 0) return `Navy: your next order after this one is ${ctx.tier.reorder_discount_pct}% off.${credit}`;
  const g = CFG.tiers.find((t) => t.id === 'graphite')!;
  return `Navy. Graphite members get ${g.discount_pct}% off every order and ${usd(g.credit_usd * 100)} in credit.${credit}`;
}
