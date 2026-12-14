/* Worker entry: Astro's handler behind the pre-launch lock (see src/lib/launch.ts).
   wrangler.jsonc sets assets.run_worker_first so static pages pass through here too; assets the lock page needs
   (fonts, scripts, favicon) and the payment webhooks are let through untouched.

   Getting past the lock (Jett, 2026-12-07): type the lock password into the lock page's email field and press
   Notify me. The page sends anything that is not an email address to POST /api/unlock; the password is checked
   here, never in the browser, and a match sets a 30-day cookie. /?preview=off locks this browser again.
   /?preview=<password> does the same in a link. The password is the secret LOCK_PASSWORD
   (`npx wrangler secret put LOCK_PASSWORD`; locally in .dev.vars); changing it signs every browser out.
   With no LOCK_PASSWORD set, nobody can unlock. */
import { handle } from '@astrojs/cloudflare/handler';
import { LAUNCH_AT } from './lib/launch';

interface GateEnv { ASSETS: Fetcher; SITE_LOCK?: string; LAUNCH_AT?: string; LOCK_PASSWORD?: string }

const PASS = [/^\/_astro\//, /^\/fonts\//, /^\/img\//, /^\/og\//, /^\/favicon\.(svg|ico)$/, /^\/apple-touch-icon\.png$/, /^\/icon-[\w-]+\.png$/, /^\/site\.webmanifest$/, /^\/robots\.txt$/,
  /^\/api\/launch-signup\/?$/, /^\/r\//,/^\/api\/webhooks\//, /^\/api\/health\/?$/, /^\/legal\//];
const COOKIE = 'ep_preview';
const MAX_AGE = 60 * 60 * 24 * 30;

function locked(env: GateEnv, now = Date.now()): boolean {
  const lock = (env.SITE_LOCK ?? '').toLowerCase();
  if (lock === 'off') return false;
  if (lock === 'on') return true;
  const at = Date.parse(env.LAUNCH_AT || LAUNCH_AT);
  return Number.isNaN(at) ? true : now < at;
}

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/* Compare digests, not the raw strings, so the check takes the same time whatever was typed. */
async function matches(attempt: string, password: string | undefined): Promise<boolean> {
  if (!password) return false;
  const [a, b] = await Promise.all([sha(`pw:${attempt}`), sha(`pw:${password}`)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const unlockCookie = async (password: string) => `${COOKIE}=${await sha(`ep-unlock:${password}`)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
const clearCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
const json = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });

async function unlock(request: Request, env: GateEnv): Promise<Response> {
  if (request.method !== 'POST') return json({ ok: false }, 405);
  let attempt = '';
  try { attempt = String(((await request.json()) as Record<string, unknown>).password ?? ''); } catch { /* empty */ }
  if (attempt && (await matches(attempt.trim(), env.LOCK_PASSWORD))) {
    return json({ ok: true }, 200, { 'set-cookie': await unlockCookie(env.LOCK_PASSWORD!) });
  }
  await new Promise((r) => setTimeout(r, 400));          // slows guessing; the page shows the ordinary email error
  return json({ ok: false }, 401);
}

async function gate(request: Request, env: GateEnv): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === '/api/unlock' || url.pathname === '/api/unlock/') return unlock(request, env);
  if (!locked(env)) return null;
  if (PASS.some((re) => re.test(url.pathname))) return null;

  const password = env.LOCK_PASSWORD;
  const preview = url.searchParams.get('preview');
  if (preview !== null) {
    url.searchParams.delete('preview');
    const headers = new Headers({ location: url.pathname + url.search, 'cache-control': 'no-store' });
    if (preview === 'off') headers.append('set-cookie', clearCookie);
    else if (await matches(preview, password)) headers.append('set-cookie', await unlockCookie(password!));
    return new Response(null, { status: 302, headers });
  }
  if (password) {
    const m = (request.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]+)`));
    if (m && m[1] === (await sha(`ep-unlock:${password}`))) return null;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ ok: false, error: 'The store opens soon.' }, 503);
  if (url.pathname !== '/') return new Response(null, { status: 302, headers: { location: '/', 'cache-control': 'no-store' } });

  const page = await env.ASSETS.fetch(new URL('/coming-soon/', url.origin));
  const headers = new Headers(page.headers);
  headers.set('cache-control', 'no-store');
  headers.set('content-type', 'text/html; charset=utf-8');
  const res = new Response(request.method === 'HEAD' ? null : page.body, { status: 200, headers });
  return held(env) ? holdPage(res) : res;
}

/* Held past the launch time (SITE_LOCK=on after LAUNCH_AT): the countdown would sit at zero, say "We are open" and
   reload into the lock again. Show "Opening soon" instead, without the date or the countdown. */
function held(env: GateEnv, now = Date.now()): boolean {
  const at = Date.parse(env.LAUNCH_AT || LAUNCH_AT);
  return locked(env, now) && !Number.isNaN(at) && now >= at;
}
function holdPage(res: Response): Response {
  const text = (t: string) => ({ element(e: Element) { e.setInnerContent(t); } });
  const attr = (name: string, value: string) => ({ element(e: Element) { e.setAttribute(name, value); } });
  const desc = 'Energy Peptides opens its research catalog soon. Leave your email to be told when ordering opens.';
  return new HTMLRewriter()
    .on('title', text('Opening soon | Energy Peptides'))
    .on('meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]', attr('content', desc))
    .on('meta[property="og:title"], meta[name="twitter:title"]', attr('content', 'Energy Peptides: opening soon'))
    .on('[data-kicker]', text('Opening soon'))
    .on('[data-launch]', { element(e) { e.setAttribute('hidden', ''); e.setAttribute('aria-hidden', 'true'); e.removeAttribute('role'); } })
    .on('[data-thanks]', text('Thank you. We will write when ordering opens.'))
    .transform(res);
}

export default {
  async fetch(request: Request, env: GateEnv, ctx: ExecutionContext) {
    return (await gate(request, env)) ?? handle(request, env as never, ctx);
  },
} satisfies ExportedHandler<GateEnv>;
