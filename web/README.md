# energypeptides.us — storefront

Astro 7 static site on Cloudflare Pages/Workers, rendered from the knowledge graph (`../seeds` → `kg export --format site`
→ `src/data/catalog.json`). Cart is client-side; checkout, 3DS return, payment status and the Kashu webhook are
server routes (`src/pages/api/*`). Orders live in Cloudflare D1 (`schema.sql`); PII never enters the graph.

## Local
```bash
npm install
cp .dev.vars.example .dev.vars           # PAYMENT_MODE=stub until the Kashu account is live
npm run db:migrate:local                 # creates the local D1 tables
npm run preview                          # builds (regenerates the catalog) and serves on :8788 via wrangler
```
Test mode approves every order without a card. `/api/health` reports mode, catalog age and DB state.

## Storefront UI checks

```bash
npm ci
npx playwright install --with-deps chromium   # first run only
npm run build
npm run test:ui
```

The Playwright suite serves `dist/client/` using Python on localhost:4322. It checks responsive layouts,
mobile navigation (including without JavaScript), catalog search/stock filters, and browser-side cart
behavior. It does **not** call payment APIs or create orders. The knowledge graph must be rebuilt first
on a fresh checkout (`cd .. && uv run kg rebuild`).

For local review screenshots, serve `dist/client/` on localhost:4322, then run
`node tests/preview.mjs`. Images are saved to the gitignored `test-results/previews/` directory.

See `../docs/storefront-refresh.md` for the design scope and items requiring owner review before launch.

## Deploy (first time)
```bash
npx wrangler login                                   # your Cloudflare account, in a browser
npx wrangler d1 create energy-peptides-orders        # paste the database_id into wrangler.jsonc
npm run db:migrate                                   # remote tables
npx wrangler secret put TAGADA_API_KEY               # only once the Kashu account is active
npx wrangler secret put TAGADA_STORE_ID
npx wrangler secret put TAGADA_WEBHOOK_SECRET        # from creating the webhook endpoint
npm run deploy
```
Switch `PAYMENT_MODE` in `wrangler.jsonc` to `tagada` and `PUBLIC_PAYMENT_MODE` in `.env` to `tagada` when going live;
keep `TAGADA_ENV=test` until a sandbox order has round-tripped.

## Domains
`energypeptides.us`, `www.energypeptides.us` and `preview.energypeptides.us` are attached in the Cloudflare dashboard
under **Workers & Pages → energy-peptides → Settings → Domains & Routes**, and deliberately **not** in
`wrangler.jsonc`. `wrangler deploy` reads a `routes` list as the complete set of triggers, so deploying a branch whose
copy of that file predates a domain detaches it and deletes its DNS record — that is how the site went down on
2026-09-18. With no `routes` key, wrangler leaves the triggers alone and prints the attached domains for confirmation,
so any branch is safe to deploy. Add or remove a domain in the dashboard, never in the config.

## Every content or inventory change
```bash
cd .. && uv run kg ingest && uv run kg validate     # graph
cd web && npm run deploy                             # regenerates catalog.json and redeploys
```
Paid orders flow back into the graph's ledger automatically: `.github/workflows/ledger.yml` runs every 2 hours, writes
`sold` events, commits them, marks the orders synced only after the push lands (`kg orders mark`), and redeploys.
Run it now from GitHub (Actions → Ledger pull → Run workflow) or by hand:
`uv run kg orders pull --remote --apply && uv run kg rebuild && uv run kg validate`, then deploy.
It needs repo secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit, D1: Edit, Account Settings: Read) and
`CLOUDFLARE_ACCOUNT_ID`, and sets the site's three `PUBLIC_*` build flags itself; change them there if `web/.env` changes.
Product copy approved through `/new-product-page` lands in `../site/pages/products/<slug>.md` and is rendered in the
product's Overview automatically.

## Order and pickup alerts
Every paid order sends the owner one message (`src/server/alerts.ts`), from whichever path confirmed it; D1 table
`order_alerts` dedupes. A line on a just-in-time SKU (`fulfilment: just_in_time` in the graph) with no stock on hand is
flagged **PICKUP**: buy the kit at Monārch, record the lot with `/inventory`, ship. Channels are optional secrets:
```bash
npx wrangler secret put ALERT_SLACK_WEBHOOK_URL   # Slack: app → Incoming Webhooks → Add to a channel → copy the URL
npx wrangler secret put ALERT_NTFY_TOPIC     # phone push: pick a long random topic, subscribe to it in the ntfy app
npx wrangler secret put RESEND_API_KEY       # email via Resend …
npx wrangler secret put ALERT_EMAIL_TO       # … to this address (ALERT_EMAIL_FROM optional; domain verified in Resend)
```
With neither set, alerts only appear in the worker log (`npx wrangler tail`). The message never carries the customer's
name or email, only order id, lines, total and city/state/zip.

## Membership (Navy, Graphite, Black)
Since 2026-12-06 (spec: "Membership Tiers Spec"): Navy is free; Graphite ($299) and Black ($799) are bought for a year
and the fee comes back at once as store credit ($225 / $799) that expires at the end of the membership year. Tier
settings (fee, credit, discount, shipping threshold, perks) and the 25% discount cap live in `../site.yaml`
(`membership`); rules in `src/lib/membership-rules.ts` (tests: `node --test tests/membership.test.ts`); server side in
`src/server/membership.ts` and `src/server/settle.ts`. Every earlier earned-by-spend member moved to Navy.

- **Accounts** are emails, confirmed with a 6-digit code (remembered 90 days per device). `/account/` shows credit,
  expiry, savings this year, renewal and auto-renew; `/membership/join/` buys or upgrades (card only, never credit).
- **Checkout**: discount first (tier, or Navy's one-time 10% on the second order; never stacked with a promo, never
  above 25%), then shipping, then credit pays toward the total; the card pays the rest (nothing if credit covers it).
  Credit is reserved when the order is created, released if payment fails, restored with its original expiry on refund.
- **D1 tables**: `memberships`, `credit_ledger` (balance = rows whose expiry is ahead), `membership_payments`.
  Databases created before 2026-12-06 need `migrations/2026-12-06-paid-membership.sql` once.
- **Emails** (Resend): welcome email on joining/upgrading (`MEMBER_EMAIL_FROM`, default members@energypeptides.us);
  owner alert for each new member. Codes need Resend as before; until it is set checkout hides the code step.
- **Not built yet (phase 2)**: auto-renew charging (needs Kashu saved-card / merchant-initiated charges confirmed),
  30/7-day renewal and 60-day expiry emails, a scheduled expiry sweep (expiry rows are written lazily when an account is
  read), the Graphite "Black would have saved you" cart line, and an admin screen. Until then, admin is SQL:
```bash
npx wrangler d1 execute energy-peptides-orders --remote --command "UPDATE memberships SET account_contact='Jett', updated_at=datetime('now') WHERE email='…'"
npx wrangler d1 execute energy-peptides-orders --remote --command "INSERT INTO credit_ledger (email, amount_cents, reason, note, expires_at, created_at) VALUES ('…', 5000, 'admin_adjustment', 'why', '2027-12-06T00:00:00Z', datetime('now'))"
```

## Affiliate codes
Since 2026-12-13. Each affiliate has one code, and it reaches checkout two ways:
- **Typed** (social, podcasts): the customer enters `JANE` in the Code box at checkout.
- **Link** (email cross-marketing): `https://energypeptides.us/r/JANE` (or `/r/JANE/products/<slug>`) counts a click,
  applies the code to the Code box for 30 days and redirects within this site only.

Whatever code is in the box when the order is placed gets the credit; the customer can remove it. Settings in
`../site.yaml` (`affiliates`); rules in `src/lib/affiliate-rules.ts` (tests: `node --test tests/affiliates.test.ts`);
server side in `src/server/affiliates.ts`, `src/pages/api/referral.ts`, `src/pages/r/[...path].ts`, `src/server/settle.ts`.

- **Discount**: default 10% per code (set 0 for partners who should not discount). It is a promo: the larger of it
  and member pricing applies, never both, never above 25%. Orders placed with the affiliate's own email are not
  credited and get no discount.
- **Commission**: default 15% of the product subtotal after discount (not shipping), earned when the order is paid,
  payable after a 30-day hold, reversed on refund (if already paid out, the report shows it to take back).
- **Managing** (add `--remote` for production):
  `uv run kg affiliates add JANE --name "Jane Doe" --email jane@lab.org [--commission 15] [--discount 10]`,
  `kg affiliates list`, `kg affiliates link JANE --path products/bpc-157`, `kg affiliates pause|resume JANE`,
  `kg affiliates set JANE --commission 20`, `kg affiliates report` (owed now / in hold / paid to date, and orders
  and sales via link vs typed code),
  `kg affiliates paid JANE --ref "PayPal 2027-01-31"` after paying them by hand.
- **D1 tables**: `affiliates`, `affiliate_clicks` (link clicks per day only, no visitor data), `affiliate_commissions`;
  `orders.affiliate_code` and `orders.affiliate_source` (link | code).
  Existing databases: run `migrations/2026-12-13-affiliates.sql` once (`--local` and `--remote`).
- **Affiliate terms**: affiliates may describe products only as research compounds, with the compliance line, using
  approved Claims (`/marketing-copy`); no human-use, dosing or health claims; they must disclose they are paid.

## Affiliate admin
A small separate app for adding and tracking affiliates: list with owed / in hold / sales, add, edit, pause, share
links, record payouts. Code in `admin/` (its own Worker, `wrangler.admin.jsonc`, not part of the public site), on
the same orders database. It shows no customer names or emails: orders appear by id, date and amount.

- **Local**: `npm run admin:dev`, then http://localhost:8789 (uses the same local database as `npm run serve`).
- **Login**: Cloudflare Access. The app checks the Access login on every request and refuses everything while
  `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` are empty, so it is safe to deploy before Access is set up.
- **First deploy**:
  1. `npm run admin:deploy` (creates the `energy-peptides-admin` Worker).
  2. Cloudflare dashboard → Workers & Pages → energy-peptides-admin → Settings → Domains & Routes → add the custom
     domain `admin.energypeptides.us`.
  3. Zero Trust → Access → Applications → Add → Self-hosted: domain `admin.energypeptides.us`; policy Allow,
     Include → Emails → the owner's email; login method One-time PIN. Copy the Application Audience (AUD) tag; the
     team domain is under Zero Trust → Settings (`<team>.cloudflareaccess.com`).
  4. Put both in `wrangler.admin.jsonc` `vars` (they are not secrets), commit, `npm run admin:deploy` again.
     Optional: `ADMIN_EMAILS` (comma-separated) as a second allow-list.
- **Rules**: the same as `kg affiliates` (`kg/affiliates.py`); both work, use either.

## Payment paths
`src/server/payments/stub.ts` (test) and `src/server/payments/tagada.ts` (Kashu / TagadaPay direct S2S:
create-from-token → optional 3DS → process). Selection is by `PAYMENT_MODE`. Webhook verification accepts both
Tagada envelope styles (`src/server/webhook.ts`).
