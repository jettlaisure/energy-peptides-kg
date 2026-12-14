/* What follows an order's payment status, whichever path learned it (checkout, 3DS status poll, Kashu webhook).
   Each step is idempotent, so a status reported twice changes nothing the second time.
     paid      → owner alert; Navy's one-time reorder discount is marked used; affiliate commission earned
     failed    → store credit reserved for the order goes back
     refunded  → store credit spent on the order is restored with its original expiry (if still ahead); commission reversed
   Membership fees have their own row type (membership_payments) and are applied by applyMembershipPayment. */
import type { Env } from './env';
import { alertOrderPaid } from './alerts';
import { markReorderUsed, releaseCredit, restoreCreditForRefund, applyMembershipPayment, membershipPaymentIdByPayment, setMembershipPaymentStatus } from './membership';
import { earnCommission, reverseCommission } from './affiliates';
import { orderIdByPayment, setOrderPayment, setStatusByPayment } from './orders';

export async function settleOrder(env: Env, orderId: string, status: string): Promise<void> {
  const o = await env.DB.prepare(`SELECT email, discount_kind FROM orders WHERE id = ?`).bind(orderId).first<{ email: string; discount_kind: string | null }>();
  if (!o) return;
  if (status === 'paid') {
    if (o.discount_kind === 'reorder') await markReorderUsed(env.DB, o.email);
    await earnCommission(env.DB, orderId);
    await alertOrderPaid(env, orderId);
  } else if (status === 'failed' || status === 'canceled') {
    await releaseCredit(env.DB, orderId);
  } else if (status === 'refunded') {
    await restoreCreditForRefund(env.DB, orderId, o.email);
    await reverseCommission(env.DB, orderId);
  }
}

/* For the webhook: a payment id may belong to an order or to a membership fee. */
export async function settleByPayment(env: Env, paymentId: string | undefined, status: string, orderId?: string): Promise<void> {
  if (orderId?.startsWith('EM-')) { await settleMembership(env, orderId, status, paymentId); return; }
  if (orderId) { await setOrderPayment(env.DB, orderId, status, paymentId); await settleOrder(env, orderId, status); return; }
  if (!paymentId) return;
  if (await setStatusByPayment(env.DB, paymentId, status)) {
    const id = await orderIdByPayment(env.DB, paymentId);
    if (id) await settleOrder(env, id, status);
    return;
  }
  const mid = await membershipPaymentIdByPayment(env.DB, paymentId);
  if (mid) await settleMembership(env, mid, status, paymentId);
}

/* Refunding a membership fee is a manual, owner decision (fees are non-refundable); the webhook only records it. */
export async function settleMembership(env: Env, id: string, status: string, paymentId?: string): Promise<void> {
  await setMembershipPaymentStatus(env.DB, id, status, paymentId);
  if (status === 'paid') await applyMembershipPayment(env, id);
}
