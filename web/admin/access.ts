/* Who may use the affiliate admin. It fails closed: with no Cloudflare Access settings every request is refused.

   Cloudflare Access sits in front of this worker and signs every request it lets through with a JWT
   (Cf-Access-Jwt-Assertion). We check that signature against the team's public keys, the audience tag (ACCESS_AUD),
   the issuer and the expiry, so the worker stays locked even if Access is switched off or bypassed by mistake.
   ADMIN_EMAILS (comma-separated) narrows it further. ADMIN_DEV=1 lets localhost in, for `npm run admin:dev` only. */

export interface AdminEnv {
  DB: D1Database;
  ACCESS_TEAM_DOMAIN?: string;   // e.g. energypeptides.cloudflareaccess.com
  ACCESS_AUD?: string;           // the Access application's audience tag
  ADMIN_EMAILS?: string;         // optional allow-list on top of the Access policy
  ADMIN_DEV?: string;            // '1' = allow localhost without Access (local development only)
}

type Jwk = JsonWebKey & { kid: string };
let keys: { at: number; list: Jwk[] } | null = null;

const b64urlBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlJson = (s: string) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

async function teamKeys(team: string, refresh = false): Promise<Jwk[]> {
  if (!refresh && keys && Date.now() - keys.at < 3600_000) return keys.list;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error('Access keys unavailable');
  keys = { at: Date.now(), list: ((await r.json()) as { keys: Jwk[] }).keys };
  return keys.list;
}

export async function adminIdentity(req: Request, env: AdminEnv): Promise<string | null> {
  const url = new URL(req.url);
  if (env.ADMIN_DEV === '1' && ['localhost', '127.0.0.1'].includes(url.hostname)) return 'local';
  const team = env.ACCESS_TEAM_DOMAIN?.trim(), aud = env.ACCESS_AUD?.trim();
  const token = req.headers.get('cf-access-jwt-assertion');
  if (!team || !aud || !token) return null;
  try {
    const [h, p, sig] = token.split('.');
    const header = b64urlJson(h), payload = b64urlJson(p);
    if (header.alg !== 'RS256') return null;
    let jwk = (await teamKeys(team)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await teamKeys(team, true)).find((k) => k.kid === header.kid);   // keys rotate
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(sig), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) return null;
    const auds: string[] = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud) || payload.iss !== `https://${team}` || !(payload.exp * 1000 > Date.now())) return null;
    const email = String(payload.email ?? '').toLowerCase();
    const allowed = (env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
    if (allowed.length && !allowed.includes(email)) return null;
    return email || 'access';
  } catch {
    return null;
  }
}

/* Forms only from this app: a POST must come from the same origin. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (origin && origin !== 'null') return origin === new URL(req.url).origin;
  return req.headers.get('sec-fetch-site') === 'same-origin';
}
