/* Launch list (pre-launch lock page): stores an email in D1 `launch_signups` to be told once when ordering opens.
   JSON from the page's script, or a plain form POST without JavaScript (303 back to /#joined).
   Read the list: npx wrangler d1 execute energy-peptides-orders --remote --command "SELECT email, created_at FROM launch_signups ORDER BY created_at" */
export const prerender = false;
import type { APIRoute } from 'astro';
import { getEnv } from '../../server/env';

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
let ready = false;

export const POST: APIRoute = async ({ request }) => {
  const isJson = (request.headers.get('content-type') ?? '').includes('application/json');
  let email = '', trap = '';
  try {
    if (isJson) { const b = await request.json() as Record<string, unknown>; email = String(b.email ?? ''); trap = String(b.company ?? ''); }
    else { const f = await request.formData(); email = String(f.get('email') ?? ''); trap = String(f.get('company') ?? ''); }
  } catch { /* fall through as invalid */ }
  email = email.trim().toLowerCase();

  const reply = (ok: boolean, status: number, error?: string) => isJson
    ? new Response(JSON.stringify(ok ? { ok } : { ok, error }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
    : new Response(null, { status: 303, headers: { location: ok ? '/#joined' : '/#signup-error' } });

  if (trap) return reply(true, 200);                       // honeypot: pretend it worked
  if (email.length > 254 || !EMAIL.test(email)) return reply(false, 400, 'Please enter a valid email address.');

  try {
    const db = getEnv().DB;
    if (!ready) {
      await db.prepare('CREATE TABLE IF NOT EXISTS launch_signups (email TEXT PRIMARY KEY, created_at TEXT NOT NULL, source TEXT)').run();
      ready = true;
    }
    await db.prepare('INSERT OR IGNORE INTO launch_signups (email, created_at, source) VALUES (?, ?, ?)')
      .bind(email, new Date().toISOString(), 'coming-soon').run();
    return reply(true, 200);
  } catch (e) {
    console.error('launch-signup failed', e);
    return reply(false, 500, 'Something went wrong. Please try again in a moment.');
  }
};
