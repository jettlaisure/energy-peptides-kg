/* Affiliate admin pages: plain server-rendered HTML in the site's cream + navy palette (src/styles/tokens.css).
   Every value from the database or a form goes through h() before it reaches the page. */
import type { AffiliateRow, OrderRow } from './db';

export const h = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const usd = (c: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format((c ?? 0) / 100);
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const pct = (n: number) => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
const owed = (a: AffiliateRow) => a.payable_cents - a.clawback_cents;

export interface Limits { default_commission_pct: number; default_customer_discount_pct: number; max_commission_pct: number; max_customer_discount_pct: number; hold_days: number; cookie_days: number }
export interface Product { name: string; slug: string }

const CSS = `
:root { color-scheme: light; --cream: #F4F0E7; --lift: #ECE7DB; --paper: #FFFFFF; --rule: #D9D6CE; --ink: #11162A; --ink-lift: #22304D;
  --dim: #4D5869; --faint: #5D6776; --gold: #8A6410; --danger: #B42318; --ok: #2F6B3A;
  --sans: "Manrope", "Helvetica Neue", Arial, sans-serif; --mono: ui-monospace, SFMono-Regular, Menlo, monospace; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--cream); color: var(--ink); font: 15px/1.55 var(--sans); -webkit-font-smoothing: antialiased; }
a { color: inherit; }
header.top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px clamp(16px, 4vw, 40px); border-bottom: 1px solid var(--rule); }
.brand { display: flex; align-items: baseline; gap: 12px; text-decoration: none; }
.brand b { font: 900 22px/1 "Playfair Display", Georgia, serif; letter-spacing: -.01em; }
.brand span { font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--dim); }
.who { font-size: 12px; color: var(--faint); }
main { max-width: 1180px; margin: 0 auto; padding: clamp(20px, 4vw, 40px); display: grid; gap: 28px; }
h1 { margin: 0; font-size: clamp(28px, 4vw, 38px); font-weight: 500; letter-spacing: -.03em; line-height: 1.15; }
h2 { margin: 0 0 14px; font-size: 18px; font-weight: 600; letter-spacing: -.01em; }
.head { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 16px; }
.sub { color: var(--dim); margin: 6px 0 0; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.card { background: var(--paper); border: 1px solid var(--rule); border-radius: 6px; padding: 16px 18px; }
.card .k { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: var(--dim); }
.card .v { font-size: 26px; font-weight: 600; letter-spacing: -.02em; margin-top: 4px; font-variant-numeric: tabular-nums; }
.card .n { font-size: 13px; color: var(--faint); margin-top: 2px; }
.panel { background: var(--paper); border: 1px solid var(--rule); border-radius: 6px; padding: clamp(16px, 3vw, 24px); }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th { text-align: left; font-size: 12px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--dim); padding: 10px 10px; border-bottom: 1px solid var(--rule); white-space: nowrap; }
td { padding: 12px 10px; border-bottom: 1px solid #ECE9E2; vertical-align: top; }
tr:last-child td { border-bottom: 0; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tbody tr.row-link { cursor: pointer; } tbody tr.row-link:hover { background: #FAF8F3; }
.scroll { overflow-x: auto; }
.name { font-weight: 600; } .code { font: 600 13px var(--mono); letter-spacing: .04em; color: var(--dim); }
.tag { display: inline-block; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 99px; background: #E8F0E8; color: var(--ok); }
.tag.paused { background: #EFEDE7; color: var(--faint); }
.tag.reversed { background: #F8E9E7; color: var(--danger); } .tag.earned { background: #F6EFDD; color: var(--gold); }
.dim { color: var(--dim); } .faint { color: var(--faint); font-size: 13px; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; font: 600 14px var(--sans); padding: 10px 16px; border-radius: 4px; border: 1px solid var(--ink); background: var(--ink); color: #fff; text-decoration: none; cursor: pointer; }
.btn:hover { background: var(--ink-lift); }
.btn.ghost { background: transparent; color: var(--ink); } .btn.ghost:hover { background: var(--lift); }
.btn.small { padding: 6px 10px; font-size: 13px; }
.btn.warn { background: transparent; color: var(--danger); border-color: var(--danger); }
form.stack, .stack { display: grid; gap: 16px; }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; }
label { display: grid; gap: 6px; font-size: 13px; font-weight: 600; }
label .hint { font-weight: 400; color: var(--faint); font-size: 12px; order: 2; }
label .err { order: 3; }
input, textarea { font: 15px var(--sans); color: var(--ink); background: #fff; border: 1px solid var(--rule); border-radius: 4px; padding: 10px 12px; width: 100%; }
input:focus, textarea:focus { outline: 2px solid var(--ink); outline-offset: 1px; border-color: var(--ink); }
input.code-in { font-family: var(--mono); text-transform: uppercase; letter-spacing: .06em; }
.err { color: var(--danger); font-size: 13px; font-weight: 500; }
.flash { padding: 12px 16px; border-radius: 6px; background: #E8F0E8; color: var(--ok); font-weight: 500; border: 1px solid #CFE0CF; }
.flash.bad { background: #F8E9E7; color: var(--danger); border-color: #EDCFCB; }
.share { display: grid; gap: 12px; }
.copy { display: flex; gap: 8px; align-items: center; }
.copy input { font-family: var(--mono); font-size: 14px; background: var(--cream); }
.cols { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 20px; align-items: start; }
@media (max-width: 860px) { .cols { grid-template-columns: 1fr; } .hide-sm { display: none; } }
.login { max-width: 420px; width: 100%; margin: 8vh auto 0; }
.empty { text-align: center; padding: 40px 16px; color: var(--dim); }
.back { font-size: 14px; color: var(--dim); text-decoration: none; } .back:hover { color: var(--ink); }
select { font: 15px var(--sans); padding: 10px 12px; border: 1px solid var(--rule); border-radius: 4px; background: #fff; color: var(--ink); width: 100%; }
`;

const COPY_JS = `document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]'); if (!b) return;
  const i = document.getElementById(b.dataset.copy); navigator.clipboard.writeText(i.value).then(() => { const t = b.textContent; b.textContent = 'Copied'; setTimeout(() => (b.textContent = t), 1200); });
});
document.addEventListener('click', (e) => { const r = e.target.closest('tr[data-href]'); if (r && !e.target.closest('a,button')) location.href = r.dataset.href; });`;

export function layout(title: string, who: string, body: string, flash?: { text: string; bad?: boolean }): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title === 'Affiliates' ? 'Affiliates' : `${h(title)} · Affiliates`}</title><style>${CSS}</style></head>
<body><header class="top"><a class="brand" href="/"><b>EP</b><span>Affiliates</span></a>${who ? `<form method="post" action="/logout"><button class="btn ghost small" type="submit">Sign out</button></form>` : ''}</header>
<main>${flash ? `<div class="flash${flash.bad ? ' bad' : ''}" role="status">${h(flash.text)}</div>` : ''}${body}</main>
<script>${COPY_JS}</script></body></html>`;
}

export function dashboard(rows: AffiliateRow[], s30: { orders: number; cents: number }, lim: Limits): string {
  const active = rows.filter((r) => r.status === 'active').length;
  const owedNow = rows.reduce((n, r) => n + Math.max(0, owed(r)), 0), held = rows.reduce((n, r) => n + r.held_cents, 0);
  const due = rows.filter((r) => owed(r) > 0).length;
  const table = rows.length === 0
    ? `<div class="empty"><p>No affiliates yet.</p><p><a class="btn" href="/new">Add your first affiliate</a></p></div>`
    : `<div class="scroll"><table><thead><tr><th>Affiliate</th><th>Status</th><th class="num hide-sm">Commission</th><th class="num hide-sm">Discount</th>
        <th class="num hide-sm">Clicks 30d</th><th class="num">Orders</th><th class="num">Sales</th><th class="num">Owed now</th><th class="num hide-sm">In hold</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="row-link" data-href="/a/${h(r.code)}">
        <td><a class="name" href="/a/${h(r.code)}">${h(r.name)}</a><div class="code">${h(r.code)}</div></td>
        <td><span class="tag ${r.status === 'paused' ? 'paused' : ''}">${r.status === 'paused' ? 'Paused' : 'Active'}</span></td>
        <td class="num hide-sm">${pct(r.commission_pct)}</td><td class="num hide-sm">${pct(r.customer_discount_pct)}</td>
        <td class="num hide-sm">${r.clicks_30d}</td>
        <td class="num">${r.link_orders + r.code_orders}<div class="faint">${r.link_orders} link · ${r.code_orders} code</div></td>
        <td class="num">${usd(r.link_sales_cents + r.code_sales_cents)}</td>
        <td class="num"><b>${usd(owed(r))}</b></td><td class="num hide-sm">${usd(r.held_cents)}</td></tr>`).join('')}
      </tbody></table></div>`;
  return `<div class="head"><div><h1>Affiliates</h1><p class="sub">Codes for social, links for email. Commission is paid on product sales after discounts, ${lim.hold_days} days after the order.</p></div>
    <a class="btn" href="/new">Add affiliate</a></div>
  <div class="cards">
    <div class="card"><div class="k">Owed now</div><div class="v">${usd(owedNow)}</div><div class="n">${due} affiliate${due === 1 ? '' : 's'} to pay</div></div>
    <div class="card"><div class="k">In ${lim.hold_days}-day hold</div><div class="v">${usd(held)}</div><div class="n">Payable once the hold ends</div></div>
    <div class="card"><div class="k">Affiliate sales, 30 days</div><div class="v">${usd(s30.cents)}</div><div class="n">${s30.orders} order${s30.orders === 1 ? '' : 's'}</div></div>
    <div class="card"><div class="k">Active affiliates</div><div class="v">${active}</div><div class="n">${rows.length - active} paused</div></div>
  </div>
  <section class="panel">${table}</section>`;
}

export interface FormValues { code?: string; name?: string; email?: string; commission?: string; discount?: string; note?: string }

function fields(v: FormValues, errors: Record<string, string>, lim: Limits, withCode: boolean): string {
  const err = (k: string) => (errors[k] ? `<span class="err">${h(errors[k])}</span>` : '');
  return `<div class="grid2">
      <label>Name<input name="name" value="${h(v.name)}" required maxlength="80" autocomplete="off">${err('name')}</label>
      <label>Email<input name="email" type="email" value="${h(v.email)}" required maxlength="120" autocomplete="off"><span class="hint">For your records. Their own orders never earn commission.</span>${err('email')}</label>
    </div>
    ${withCode ? `<label>Code<input class="code-in" name="code" id="code" value="${h(v.code)}" required maxlength="24" pattern="[A-Za-z0-9-]{3,24}" autocomplete="off"><span class="hint">What customers type, and the end of their link. 3–24 letters, numbers or dashes. Can't be changed later.</span>${err('code')}</label>` : ''}
    <div class="grid2">
      <label>Commission %<input name="commission" type="number" min="0" max="${lim.max_commission_pct}" step="0.5" value="${h(v.commission)}" required><span class="hint">Of products after discount. Up to ${lim.max_commission_pct}%.</span>${err('commission')}</label>
      <label>Customer discount %<input name="discount" type="number" min="0" max="${lim.max_customer_discount_pct}" step="0.5" value="${h(v.discount)}" required><span class="hint">0 for partners who shouldn't discount. Up to ${lim.max_customer_discount_pct}%.</span>${err('discount')}</label>
    </div>
    <label>Note<textarea name="note" rows="2" maxlength="500">${h(v.note)}</textarea><span class="hint">Optional: where they post, how you pay them.</span></label>`;
}

export function newForm(v: FormValues, errors: Record<string, string>, lim: Limits): string {
  const vals = { commission: String(lim.default_commission_pct), discount: String(lim.default_customer_discount_pct), ...v };
  return `<a class="back" href="/">← All affiliates</a>
  <div class="head"><div><h1>Add affiliate</h1><p class="sub">They get one code. It works typed at checkout or as a link in emails.</p></div></div>
  <form class="panel stack" method="post" action="/new">${fields(vals, errors, lim, true)}
    <div><button class="btn" type="submit">Add affiliate</button></div></form>
  <script>const n = document.querySelector('[name=name]'), c = document.getElementById('code'); let touched = !!c.value;
  c.addEventListener('input', () => (touched = true));
  n.addEventListener('input', () => { if (!touched) c.value = (n.value.trim().split(/\\s+/)[0] || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24); });</script>`;
}

export function detail(a: AffiliateRow, orders: OrderRow[], domain: string, products: Product[], lim: Limits, errors: Record<string, string>, form?: FormValues): string {
  const link = `https://${domain}/r/${a.code}`;
  const o = owed(a);
  const v: FormValues = form ?? { name: a.name, email: a.email, commission: String(a.commission_pct), discount: String(a.customer_discount_pct), note: a.note ?? '' };
  const payout = o > 0
    ? `<form method="post" class="stack" action="/a/${h(a.code)}"><input type="hidden" name="action" value="paid">
        <p class="dim" style="margin:0">Pay ${h(a.name)} <b>${usd(o)}</b> yourself (PayPal, bank transfer…), then record it here.${a.clawback_cents ? ` That's after taking back ${usd(a.clawback_cents)} for refunded orders.` : ''}</p>
        <label>Paid with <input name="ref" required maxlength="120" placeholder="PayPal ${new Date().toISOString().slice(0, 10)}">${errors.ref ? `<span class="err">${h(errors.ref)}</span>` : ''}</label>
        <div><button class="btn" type="submit">Mark ${usd(o)} as paid</button></div></form>`
    : o < 0 ? `<p class="dim" style="margin:0">Refunds after payout: ${usd(-o)} to take back from their next payout.</p>`
    : `<p class="dim" style="margin:0">Nothing to pay right now.${a.held_cents ? ` ${usd(a.held_cents)} becomes payable as each order clears the ${lim.hold_days}-day hold.` : ''}</p>`;
  const statusLabel = (s: string) => ({ earned: 'In hold / owed', paid: 'Paid', reversed: 'Refunded', clawed_back: 'Refunded, taken back' } as Record<string, string>)[s] ?? s;
  return `<a class="back" href="/">← All affiliates</a>
  <div class="head"><div><h1>${h(a.name)}</h1><p class="sub"><span class="code">${h(a.code)}</span> · <span class="tag ${a.status === 'paused' ? 'paused' : ''}">${a.status === 'paused' ? 'Paused' : 'Active'}</span> · since ${day(a.created_at)}</p></div>
    <form method="post" action="/a/${h(a.code)}"><input type="hidden" name="action" value="${a.status === 'paused' ? 'resume' : 'pause'}">
      <button class="btn ${a.status === 'paused' ? '' : 'warn'}" type="submit">${a.status === 'paused' ? 'Resume code' : 'Pause code'}</button></form></div>
  ${a.status === 'paused' ? `<p class="flash bad" style="margin:0">Paused: the code is refused at checkout and the link earns nothing. Commission already earned is still owed.</p>` : ''}
  <div class="cards">
    <div class="card"><div class="k">Owed now</div><div class="v">${usd(o)}</div><div class="n">Past the ${lim.hold_days}-day hold</div></div>
    <div class="card"><div class="k">In hold</div><div class="v">${usd(a.held_cents)}</div><div class="n">Not yet payable</div></div>
    <div class="card"><div class="k">Paid to date</div><div class="v">${usd(a.paid_cents)}</div></div>
    <div class="card"><div class="k">Sales</div><div class="v">${usd(a.link_sales_cents + a.code_sales_cents)}</div><div class="n">${a.link_orders} by link · ${a.code_orders} by code · ${a.clicks_30d} click${a.clicks_30d === 1 ? '' : 's'} in 30 days</div></div>
  </div>
  <div class="cols">
    <div class="stack">
      <section class="panel"><h2>Payout</h2>${payout}</section>
      <section class="panel"><h2>Orders</h2>${orders.length === 0 ? `<p class="dim" style="margin:0">No orders yet.</p>` : `<div class="scroll"><table><thead><tr><th>Date</th><th>Order</th><th>Via</th><th class="num">Sale</th><th class="num">Commission</th><th>Status</th></tr></thead><tbody>
        ${orders.map((r) => `<tr><td>${day(r.created_at)}</td><td class="code">${h(r.order_id)}</td><td>${r.source === 'code' ? 'Code' : 'Link'}</td>
          <td class="num">${usd(r.base_cents)}</td><td class="num">${usd(r.amount_cents)}</td>
          <td><span class="tag ${h(r.status)}">${h(statusLabel(r.status))}</span>${r.status === 'earned' ? `<div class="faint">payable ${day(r.payable_at)}</div>` : r.paid_at ? `<div class="faint">${day(r.paid_at)}${r.payout_ref ? ` · ${h(r.payout_ref)}` : ''}</div>` : ''}</td></tr>`).join('')}
        </tbody></table></div>`}</section>
    </div>
    <div class="stack">
      <section class="panel share"><h2>Share</h2>
        <label>Code, for social<div class="copy"><input id="c-code" value="${h(a.code)}" readonly><button class="btn ghost small" type="button" data-copy="c-code">Copy</button></div></label>
        <label>Link, for emails<div class="copy"><input id="c-link" value="${h(link)}" readonly><button class="btn ghost small" type="button" data-copy="c-link">Copy</button></div></label>
        <label>Link to a product<select id="p-sel"><option value="">Choose a product…</option>${products.map((p) => `<option value="${h(p.slug)}">${h(p.name)}</option>`).join('')}</select>
          <div class="copy"><input id="c-plink" value="" readonly placeholder="Choose a product above"><button class="btn ghost small" type="button" data-copy="c-plink">Copy</button></div></label>
        <script>document.getElementById('p-sel').addEventListener('change', (e) => { document.getElementById('c-plink').value = e.target.value ? ${JSON.stringify(link)} + '/products/' + e.target.value : ''; });</script>
        <p class="faint" style="margin:0">${a.customer_discount_pct > 0 ? `Customers get ${pct(a.customer_discount_pct)} off (members get their member pricing if it's better).` : 'No customer discount.'} A link keeps the code applied for ${lim.cookie_days} days.</p>
      </section>
      <section class="panel"><h2>Settings</h2>
        <form class="stack" method="post" action="/a/${h(a.code)}"><input type="hidden" name="action" value="save">${fields(v, errors, lim, false)}
          <p class="faint" style="margin:0">A new commission rate applies to orders paid from now on.</p>
          <div><button class="btn" type="submit">Save changes</button></div></form></section>
    </div>
  </div>`;
}

export function loginPage(message?: string, ok = false): string {
  return layout('Sign in', '', `<form class="panel stack login" method="post" action="/login">
      <h1>Sign in</h1>
      <p class="sub" style="margin:0">Affiliate admin for Energy Peptides.</p>
      ${message ? `<p class="${ok ? 'flash' : 'flash bad'}" role="status" style="margin:0">${h(message)}</p>` : ''}
      <label>Password<input name="password" type="password" autocomplete="current-password" required autofocus></label>
      <div><button class="btn" type="submit">Sign in</button></div>
    </form>`);
}

export function notFound(): string {
  return `<a class="back" href="/">← All affiliates</a><div class="panel empty"><p>No affiliate with that code.</p></div>`;
}
