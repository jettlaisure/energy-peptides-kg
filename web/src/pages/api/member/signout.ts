export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../../server/env';
import { COOKIE, forgetDevice } from '../../../server/membership';

/* Forget this device: member pricing needs a new code here afterwards. */
export const POST: APIRoute = async ({ cookies }) => {
  await forgetDevice(getEnv().DB, cookies.get(COOKIE)?.value);
  cookies.delete(COOKIE, { path: '/' });
  return new Response(JSON.stringify({ signedIn: false }), { headers: { 'content-type': 'application/json' } });
};
