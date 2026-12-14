/* Who may use the affiliate admin: anyone with the shared admin password (Jett and partners, any device).
   It fails closed: with no ADMIN_PASSWORD set, nobody can sign in.

   The password is a Worker secret, set by Jett (`npx wrangler secret put ADMIN_PASSWORD -c wrangler.admin.jsonc`);
   it is never in the code or the repo. Signing in sets a session cookie for SESSION_DAYS: "<expiry>.<signature>",
   signed with a key derived from the password, so changing the password signs every device out.
   Guessing is limited per IP address (admin_login_attempts in D1): MAX_FAILS wrong tries per WINDOW_MIN minutes. */

export interface AdminEnv {
  DB: D1Database;
  ADMIN_PASSWORD?: string;   // secret; locally a test value from .claude/launch.json
}

export const SESSION_COOKIE = 'ep_admin';
const SESSION_DAYS = 30, MAX_FAILS = 10, WINDOW_MIN = 15;
const enc = new TextEncoder();

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
function sameStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function sign(password: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(await sha(`ep-admin-session:${password}`)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(payload)));
}
const cookieOf = (req: Request, name: string) => (req.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1];
const secure = (req: Request) => (new URL(req.url).protocol === 'https:' ? '; Secure' : '');

/* A signed-in request carries a valid, unexpired session cookie for the current password. */
export async function signedIn(req: Request, env: AdminEnv): Promise<boolean> {
  const pw = env.ADMIN_PASSWORD;
  const v = cookieOf(req, SESSION_COOKIE);
  if (!pw || !v) return false;
  const [exp, sig] = v.split('.');
  if (!/^\d+$/.test(exp ?? '') || Number(exp) <= Date.now() || !sig) return false;
  return sameStr(sig, await sign(pw, exp));
}

export type LoginResult = { ok: true; cookie: string } | { ok: false; error: string; status: number };

export async function login(req: Request, env: AdminEnv, attempt: string): Promise<LoginResult> {
  const pw = env.ADMIN_PASSWORD;
  if (!pw) return { ok: false, error: 'Sign-in is not set up yet: the admin password has not been set.', status: 503 };
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  const since = new Date(Date.now() - WINDOW_MIN * 60000).toISOString();
  const row = await env.DB.prepare(`SELECT fails, window_start FROM admin_login_attempts WHERE ip = ?`).bind(ip).first<{ fails: number; window_start: string }>();
  const fails = row && row.window_start > since ? row.fails : 0;
  if (fails >= MAX_FAILS) return { ok: false, error: `Too many wrong passwords. Try again in ${WINDOW_MIN} minutes.`, status: 429 };

  const [a, b] = await Promise.all([sha(`pw:${attempt}`), sha(`pw:${pw}`)]);   // compare digests: same time whatever was typed
  if (attempt && sameStr(a, b)) {
    await env.DB.prepare(`DELETE FROM admin_login_attempts WHERE ip = ?`).bind(ip).run();
    const exp = String(Date.now() + SESSION_DAYS * 86400000);
    return { ok: true, cookie: `${SESSION_COOKIE}=${exp}.${await sign(pw, exp)}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; SameSite=Strict${secure(req)}` };
  }
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO admin_login_attempts (ip, fails, window_start) VALUES (?, 1, ?)
                        ON CONFLICT(ip) DO UPDATE SET fails = CASE WHEN window_start > ? THEN fails + 1 ELSE 1 END,
                                                     window_start = CASE WHEN window_start > ? THEN window_start ELSE excluded.window_start END`)
    .bind(ip, now, since, since).run();
  await new Promise((r) => setTimeout(r, 500));   // slows guessing
  return { ok: false, error: 'That password is not right.', status: 401 };
}

export const logoutCookie = (req: Request) => `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure(req)}`;

/* Forms only from this app: a POST must come from the same origin. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (origin && origin !== 'null') return origin === new URL(req.url).origin;
  return req.headers.get('sec-fetch-site') === 'same-origin';
}
