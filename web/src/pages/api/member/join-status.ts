export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../../server/env';
import { paymentAdapter } from '../../../server/payments';
import { getMembershipPayment } from '../../../server/membership';
import { settleMembership } from '../../../server/settle';

/* 3-D Secure return for a membership fee: ask the processor, then apply the membership once paid. */
export const GET: APIRoute = async ({ url }) => {
  const env = getEnv();
  const p = await getMembershipPayment(env.DB, url.searchParams.get('p') ?? '');
  const out = (status: string, code = 200) => new Response(JSON.stringify({ status }), { status: code, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  if (!p) return out('error', 404);
  let status = p.status;
  if ((status === 'requires_action' || status === 'pending') && p.payment_id) {
    const s = await paymentAdapter(env).status(p.payment_id).catch(() => 'pending' as const);
    if (s !== 'pending') { status = s; await settleMembership(env, p.id, s, p.payment_id); }
  }
  return out(status === 'requires_action' ? 'pending' : status);
};
