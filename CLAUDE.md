# Energy Peptides — AI infrastructure (knowledge graph + task graphs)

This repo is the company's memory and its playbook. Read this file, then use the skills; do not read
`seeds/` wholesale or `data/graph.db` directly. Progressive disclosure: `kg index` → `kg card` →
`kg context <recipe>`. Load only what the task needs.

## Commands (run with `uv run`)
- `kg rebuild` — rebuild the DB from `seeds/` (derived; always safe)
- `kg index` / `kg card "<Type:Name>"` / `kg context <recipe> "<Type:Name>"` / `kg recipes`
- `kg stock [product] [--events]` / `kg gaps` / `kg path A B` / `kg query <Type> --attr value`
- `kg validate` — graph vs ontology (run after every ingest; must be clean)
- `kg fuse` / `kg extract <file>` / `kg staging …` — dedup and LLM extraction (see README)
- `kg sync plan|apply --adapter kashu` — mirror the catalog (21 SKUs, prices, in/out of stock) into the live Kashu store.
  Run after any price, status or stock change. One Kashu product per SKU; price changes recreate that product.

- Product photos are graph assets (`Asset -DEPICTS-> Product`, alt text, pixel size, square format). Since Oct 2026
  `seeds/15_product_photos.yaml` holds Jett's approved Navy shots on white and is maintained by hand; do NOT run
  `render/composite.py` (legacy; it would overwrite that seed). DEPICTS is for photos only. `kg gaps` lists products with no photo.
- Vial labels: print masters in `inbox/labels/current-print/` (Navy, Graphite, Black per SKU; read its README before
  printing). Products link to their three tier PDFs with USES; the label files are listed in `seeds/16_print_labels.yaml`.
- `kg map` — visual map for humans at `data/graph-map.html` (auto-refreshed on ingest). Never read it, `kg/vendor/`
  or `data/graph.db` into context (denied in `.claude/settings.json`); agents use index/card/context instead.

## Website (`web/`, Astro + Cloudflare)
- Renders from `kg export --format site` (catalog.json). Never hand-edit product data in `web/`; change seeds.
- `cd web && npm run preview` for a local build on :8788 (test-mode checkout). See `web/README.md` for deploy.
- Orders live in Cloudflare D1, not the graph. `kg orders pull [--remote] --apply` writes `sold` ledger events;
  `.github/workflows/ledger.yml` does it every 2 hours, commits as `energy-peptides-ledger` and redeploys. A SessionStart
  hook in `.claude/settings.json` fast-forwards `main` at the start of every Claude session; if it reports it skipped, `git pull` by hand.
- Membership (since 2026-12-06): Navy free (10% off the first reorder, once); Graphite $299/yr with $225 credit, 15% off;
  Black $799/yr with $799 credit, 25% off; no order discounted over 25%. Config in `site.yaml`, see `web/README.md`.
  Label and card colour mark status only; never imply better contents at a higher level; certificates are not a tier perk.
- Just-in-time SKUs (`fulfilment: just_in_time`, cap: kit cost minus one sale ≤ $120) sell at zero on hand; a paid order
  alerts the owner (`web/src/server/alerts.ts`) to buy the kit at Monārch, record the lot with `/inventory`, then ship.
- Brand: `inbox/brand.html` is the authoritative Brand Reference v2.0 (2 Dec 2026); tokens in `web/src/styles/tokens.css`, rules in
  `seeds/09_brand.yaml`. Since 2026-12-02 the site is cream + navy ink in Manrope (palette in tokens.css; .theme-dark
  for deliberate navy bands), with the Playfair wordmark ('EP' header, 'Energy Peptides' footer/hero) in place of the
  lockup (BR-TYPE, BR-COLOUR, BR-MARK). Gold only as Gold Ink on light. Browse by composition class, never by use or goal.
  Compliance line verbatim, either of two approved lines: 'For Research Use Only — Not for Human Consumption' (site)
  or 'For Research Use Only - Not for Human Use' (labels). Label nicknames (KLOW) only with components + amounts.
  Certificates are not published. Testing is claimed per product, only for a lot with a certificate on file (CR-COA-LINK); never 'every batch'. Copy comes from Claims/FAQs.

## Skills (each executes a task graph in `taskgraphs/`)
`/new-product-page`, `/faq-seo-addition`, `/marketing-copy`, `/inventory`, `/kg-query`.

## Version control
- Private repo: https://github.com/jettlaisure/energy-peptides-kg (branch `main`). This laptop is not the only copy anymore.
- After any change that passes `kg ingest` + `kg validate` (and tests, for code), commit with a plain-English message
  saying what changed and why (e.g. "Price: BPC-157 10mg 59 → 61, per Jett") and push. One logical change per commit.
- Never commit `web/.dev.vars`, `.env` files or any key/secret; `git diff --cached` before committing if unsure.
- The repo is private and holds costs, confidential price lists and third-party COAs: never make it public.

## Non-negotiables
- Schema is `ontology.yaml`. Add types/relations only when `competency_questions.md` needs them.
- Knowledge changes go through `seeds/*.yaml` → `kg ingest` → `kg validate`. Never write the DB by hand.
- Every fact keeps `source` and `confidence`. conf medium/low = unverified: say so, never publish as fact.
- Cite only Study nodes with `verified: true`. Only `status: approved` Claims go into copy.
- Publishing, sending, deploying and stock write-downs pass a human gate. Drafts are `*.draft.md`.
- Seed chemistry, citations, compliance and brand rules were model-drafted on 2026-09-08 and are
  flagged medium confidence until a human verifies them and edits the seed file.
