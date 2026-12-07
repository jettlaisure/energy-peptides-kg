export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../../server/env';
import { COOKIE, setAutoRenew, verifiedEmail } from '../../../server/membership';

/* Cancelling = turning auto-renew off: the tier, credit and perks stay until membership_end; the fee is not refunded. */
export const POST: APIRoute = async ({ request, cookies }) => {
  const env = getEnv();
  const email = await verifiedEmail(env.DB, cookies.get(COOKIE)?.value);
  if (!email) return new Response(JSON.stringify({ error: 'Confirm your email first.' }), { status: 401, headers: { 'content-type': 'application/json' } });
  const body = await request.json().catch(() => ({}));
  await setAutoRenew(env.DB, email, body?.on === true);
  return new Response(JSON.stringify({ autoRenew: body?.on === true }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
};
