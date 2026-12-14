/* Affiliate admin: a separate Cloudflare Worker (wrangler.admin.jsonc) on the site's orders database. Not part of the
   public site. Signed in with the shared admin password (admin/access.ts); every other page needs the session.
     GET  /login       sign-in page;  POST /login;  POST /logout
     GET  /            all affiliates, what is owed and in hold
     GET  /new         add form;  POST /new
     GET  /a/<CODE>    one affiliate: payout, orders, share links, settings
     POST /a/<CODE>    action = save | pause | resume | paid
   Same rules as the site (src/lib/affiliate-rules.ts) and `kg affiliates`; limits from site.yaml `affiliates`. */
import catalog from '../src/data/catalog.json';
import { normalizeCode } from '../src/lib/affiliate-rules';
import { login, logoutCookie, sameOrigin, signedIn, type AdminEnv } from './access';
import { addAffiliate, codeExists, getAffiliate, listAffiliates, markPaid, ordersFor, sales30d, setStatus, updateAffiliate } from './db';
import { dashboard, detail, layout, loginPage, newForm, notFound, type FormValues, type Limits } from './views';

const site = catalog.site as any;
const LIM: Limits = { default_commission_pct: 15, default_customer_discount_pct: 10, max_commission_pct: 30, max_customer_discount_pct: 15, hold_days: 30, cookie_days: 30, ...(site.affiliates ?? {}) };
const PRODUCTS = catalog.products.filter((p: any) => p.status === 'active').map((p: any) => ({ name: p.name as string, slug: p.slug as string }))
  .sort((a, b) => a.name.localeCompare(b.name));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SEC = {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin',   // no-referrer would make forms send Origin: null
  'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const page = (html: string, status = 200) => new Response(html, { status, headers: SEC });
const redirect = (to: string, cookie?: string) => {
  const headers = new Headers({ location: to, 'cache-control': 'no-store' });
  if (cookie) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
};
const FLASH: Record<string, string> = { added: 'Affiliate added. Send them their code and link below.', saved: 'Changes saved.', paused: 'Code paused.', resumed: 'Code active again.', paid: 'Payout recorded.' };

function validate(f: FormValues, withCode: boolean) {
  const errors: Record<string, string> = {};
  const name = (f.name ?? '').trim(), email = (f.email ?? '').trim().toLowerCase(), note = (f.note ?? '').trim();
  const commission = Number(f.commission), discount = Number(f.discount);
  if (!name) errors.name = 'Enter a name.';
  if (!EMAIL.test(email)) errors.email = 'Enter a valid email.';
  if (!(f.commission ?? '').trim() || !Number.isFinite(commission) || commission < 0 || commission > LIM.max_commission_pct) errors.commission = `Between 0 and ${LIM.max_commission_pct}.`;
  if (!(f.discount ?? '').trim() || !Number.isFinite(discount) || discount < 0 || discount > LIM.max_customer_discount_pct) errors.discount = `Between 0 and ${LIM.max_customer_discount_pct}.`;
  const code = withCode ? normalizeCode(f.code) : null;
  if (withCode && !code) errors.code = '3–24 letters, numbers or dashes.';
  return { errors, value: { code: code ?? '', name: name.slice(0, 80), email, commission, discount, note: note ? note.slice(0, 500) : null } };
}

async function form(req: Request): Promise<Record<string, string>> {
  const fd = await req.formData();
  const out: Record<string, string> = {};
  for (const [k, v] of fd) if (typeof v === 'string') out[k] = v;
  return out;
}

export default {
  async fetch(req: Request, env: AdminEnv): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'POST' && !sameOrigin(req)) return new Response('Bad origin.', { status: 403 });

    if (path === '/login') {
      if (req.method === 'POST') {
        const f = await form(req);
        const r = await login(req, env, f.password ?? '');
        return r.ok ? redirect('/', r.cookie) : page(loginPage(r.error), r.status);
      }
      if (await signedIn(req, env)) return redirect('/');
      return page(loginPage(url.searchParams.get('out') ? 'You are signed out.' : undefined, !!url.searchParams.get('out')));
    }
    if (path === '/logout' && req.method === 'POST') return redirect('/login?out=1', logoutCookie(req));
    if (!(await signedIn(req, env))) return req.method === 'GET' ? redirect('/login') : new Response('Signed out.', { status: 401 });
    const who = 'admin';
    const flashKey = url.searchParams.get('msg') ?? '';
    const flash = FLASH[flashKey] ? { text: FLASH[flashKey] } : undefined;

    if (path === '/' && req.method === 'GET') {
      const [rows, s30] = await Promise.all([listAffiliates(env.DB), sales30d(env.DB)]);
      return page(layout('Affiliates', who, dashboard(rows, s30, LIM), flash));
    }

    if (path === '/new') {
      if (req.method === 'GET') return page(layout('Add affiliate', who, newForm({}, {}, LIM)));
      if (req.method === 'POST') {
        const f = await form(req);
        const { errors, value } = validate(f, true);
        if (!errors.code && (await codeExists(env.DB, value.code))) errors.code = 'That code is already taken.';
        if (Object.keys(errors).length) return page(layout('Add affiliate', who, newForm(f, errors, LIM)), 422);
        await addAffiliate(env.DB, value);
        return redirect(`/a/${value.code}?msg=added`);
      }
    }

    const m = /^\/a\/([^/]+)$/.exec(path);
    if (m) {
      const code = normalizeCode(decodeURIComponent(m[1]));
      const a = code ? await getAffiliate(env.DB, code) : null;
      if (!a) return page(layout('Not found', who, notFound()), 404);
      const show = async (errors: Record<string, string> = {}, f?: FormValues, status = 200) =>
        page(layout(a.name, who, detail(a, await ordersFor(env.DB, a.code), site.domain, PRODUCTS, LIM, errors, f), flash), status);
      if (req.method === 'GET') return show();
      if (req.method === 'POST') {
        const f = await form(req);
        if (f.action === 'pause' || f.action === 'resume') {
          await setStatus(env.DB, a.code, f.action === 'pause' ? 'paused' : 'active');
          return redirect(`/a/${a.code}?msg=${f.action === 'pause' ? 'paused' : 'resumed'}`);
        }
        if (f.action === 'save') {
          const { errors, value } = validate(f, false);
          if (Object.keys(errors).length) return show(errors, f, 422);
          await updateAffiliate(env.DB, a.code, value);
          return redirect(`/a/${a.code}?msg=saved`);
        }
        if (f.action === 'paid') {
          const ref = (f.ref ?? '').trim().slice(0, 120);
          if (!ref) return show({ ref: 'Say how you paid, e.g. "PayPal 2027-01-31".' }, undefined, 422);
          await markPaid(env.DB, a.code, ref);
          return redirect(`/a/${a.code}?msg=paid`);
        }
      }
    }
    return page(layout('Not found', who, notFound()), 404);
  },
} satisfies ExportedHandler<AdminEnv>;
