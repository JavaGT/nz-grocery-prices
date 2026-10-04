# Project Map — `nz-grocery-prices`

Read this for repo structure and ownership. Pair with `command-map.md` and
`verification.md`. Updated when structure changes (see `maintenance.md`).

## Shape

Zero-dependency ESM Node (`"type": "module"`, `engines.node >= 20`). Two data
layers: an append-only **JSONL archive** (authoritative) and a **SQLite
projection** (rebuildable, read-only) built with built-in `node:sqlite`
(**Node 26.3.1+ required** for the app server / SQLite paths; Node 20+ for
collectors). The legacy dashboard was deleted (CORE-6); v1 archive records
are refused by all hot paths and handled only by
`scripts/migrate-v1-archive.js`.

## Ownership boundaries

| Layer | Owns | Where | Rule |
|---|---|---|---|
| **adapters** | retailer API → `PriceObservation` | `src/adapters/` | pure transforms + injectable `fetch`. Warehouse uses `curl` via `execFile` (anti-bot), never shell strings. |
| **archive / repository** | JSONL persistence (authoritative) | `src/archive.js`, `src/repository.js` | the source of truth. Collectors append; everything else reads. v2 records only — a v1 line throws with the migrator command. |
| **v1 migration** | one-shot legacy conversion | `scripts/migrate-v1-archive.js` | the ONLY v1 handler. Idempotent, backup-first, refuses `.db` paths and the live archive without `--force`. |
| **analytics** | deal computation rules | `src/analytics.js` | single source of deal logic. The rebuild materializes its output into the projection's `deal_signals` table (`src/sqlite/deal-materialization.js`); `/api/deals` serves those rows — no runtime analytics on the request path. |
| **SQLite projection** | rebuildable read-only price DB | `src/sqlite/projection-repository.js`, `schema.js`, `parse-json-column.js` (dependency-free JSON-column guard, #252 — also used by server handlers), `migrations/projection/` | **must never open `app.db`** (rebuild refuses app.db outputs). No user data. Destroy + rebuild freely. Fail-fast `<db>.lock`; refuses v1 archives. |
| **SQLite app DB** | persistent user data | `src/sqlite/app-db.js`, `migrations/app/` | users, sessions, watch list, preferred stores, saved searches, `product_match_pairs`. **Never rebuilt.** Back up. |
| **matching** | cross-retailer product matching | `src/matching/` | **FROZEN** (#242, 2026-10-05). No new matcher defect work. Single-user local-first: 0 stored match pairs, no serving consumer, review CLI never built. Revive later only as GTIN-only against the DB the server opens (`resolveProjectionPath` in `src/app/server.js`), when a Ledger row renders a confirmed pair. Fuzzy = candidates only, never confirmed. See `src/matching/README.md`. |
| **server** | HTTP routing | `src/server/server.js`, `handlers/public.js`, `handlers/private.js` | framework-free `node:http`. Dependencies passed by closure, not globals. |
| **app** | auth + startup composition | `src/app/auth.js`, `src/app/server.js`, `src/app/projection-reader.js` | the **only** place that opens both DBs. Owns startup order. The projection handle is read through `ProjectionReader`, which re-opens on file-identity change so a rebuild is picked up without a restart (#178). |
| **SPA frontend** | browser UI | `public/` | no framework, no build step. Served by `src/app/server.js`. |
| **public surface** | root exports + type contract | `src/index.js`, `src/index.d.ts` | exactly 8 exports (PriceArchive, 2 repositories, parseObservation, 4 analytics). No adapters or internals at root; adapter `.d.ts` files are self-contained. Drift gate: `test/types-surface.test.js`. |
| **collectors / scripts** | CLI entry points | `scripts/` | collection, `build-db`, `matching-cli`, `compact`, `migrate-v1-archive`, `import-observations` (campaign observations JSONL → v2 archive), HAR capture. Manual grocery collector `archive` commands record offer revisions only — listing snapshots are no longer written (#245). `scripts/grocery-prices.js` keeps `history` and `product`; `feed` / `ongoing` / `stats` are retired. `purge-breadth-archive.js` and `breadth-passes.sh` are deleted (#246). |
| **retailers campaign** | 500-retailer scraper roster | `retailers/` | one subfolder per retailer (`index.js` + `collect.js` + `README.md`). Shared platform families in `retailers/_lib/` (shopify, magento/html-grid, sfcc-updategrid, estar-category, next-data, algolia, jsonld-pdp, http, observation, curl-transport, runner). Emits canonical PriceObservation; never touches `data/prices.jsonl` (runner enforces via `assertNotLiveArchive`). Roster + status: `retailers/README.md`. Nightly collection: `scripts/retailers-nightly.js` rotates batches through the roster into `data/non-grocery.jsonl` (ticket #80); per-origin pacing lives in `_lib/http.js`. |

## Key directories

```
src/adapters/          retailer API clients + pure transforms
src/domain/            observation validation (parseObservation / validateObservation)
src/archive-records.js canonical v2 record encoding + content hashing (locale-pinned sort)
src/archive-index.js   in-memory archive index, planning, materialization, stats
src/repository.js      JsonlObservationRepository — lock, durable append, atomic compact, tail-tolerant load, v1 refusal
src/analytics.js       calculateSales / calculateOngoingSales / buildPriceSeries / toAgentFeed
src/sqlite/            projection + app DB, migration runner
  migrations/projection/   001_initial.sql (LIKE + NOCASE, NO FTS5)
                           002_retailer_claim.sql (deal_signals gains the
                           retailer's own regular_cents + verbatim
                           promotion_data; #176/#177)
                           003_observed_record_low.sql (renames the low kind
                           all_time_low -> observed_record_low and adds
                           observed_samples/from/to evidence; #178)
  migrations/app/          001_app_auth.sql, 002_product_matching.sql
src/matching/          orchestrator, matcher, fuzz, normalize
src/server/            Server class + public/private handlers
src/app/               auth (async scrypt) + server startup
public/                SPA (index.html, app.js, api.js, views/, components/, utils/)
scripts/               collectors + build-db + matching-cli + migrate-v1-archive + archive runner
retailers/             500-retailer scraper campaign (README.md = manifest; _lib/ = shared families)
docs/apis/             upstream API docs for every scraper surface (index: docs/apis/README.md)
test/                  mirrors src/ structure (see verification.md)
artifacts/             committed automation receipts (see docs/agent/automation-receipts.md)
data/                  gitignored: prices.jsonl, prices.db, app.db, collection-health.jsonl
  breadth-pilot-*.jsonl  grocery breadth lanes. Live set, no double-count:
                        data/breadth-pilot.jsonl (PAK'nSAVE only — New World
                        was purged 2026-09-05), data/breadth-pilot-nw.jsonl,
                        data/breadth-pilot-fc.jsonl, data/breadth-pilot-tw.jsonl,
                        data/breadth-pilot-ww.jsonl. The nightly
                        (scripts/lib/publish-breadth-projection.js) unions
                        those five, skipping a missing file, and does not
                        read data/breadth-union.jsonl. That snapshot has been
                        stale since 2026-09-26; rebuilding it materialises
                        zero deal_signals under freshWithinDays: 7.
  prices-breadth.db     serving projection when present. resolveProjectionPath
                        (src/app/server.js): PRICES_DB if set, else this file
                        when it exists, else prices.db. First built
                        2026-09-27 (144,676 records, 0 errors): 100,648
                        offers, 38,348 products, 15,646 with images, 11,645
                        deal_signals — as built 2026-09-27, not a live count.
                        The nightly republishes it after the collection gate
                        and withholds a 0-signal build when this file already
                        has signals. The app opens this file when it exists.
  prices.db             fallback projection of data/prices.jsonl (old July
                        archive, zero deal_signals). Opened only when
                        prices-breadth.db is absent and PRICES_DB is unset.
                        Startup rebuilds the chosen file only when it is
                        missing, from JSONL_PATH, not from the breadth lanes.
  non-grocery.jsonl      497-retailer general merchandise — 200,769 offers,
                        186,447 products, ~97% with images, no unit prices,
                        87% single-observation. Also NOT projected, no UI.
```

## Two-DB boundary (load-bearing)

`data/prices.db` and `data/prices-breadth.db` (projections) and `data/app.db`
(user data) are **separate files opened by separate classes**. The server
opens the projection from `resolveProjectionPath` and `app.db` from its own
class. A rebuild script that opens `app.db` is a critical bug. Matching writes to `app.db.product_match_pairs`; the projection
DB's `product_matches` table is a **dead artifact** — do not read or write
it. `deal_signals` is a rebuild-populated cache of analytics output
(DECISIONLOG 2026-09-06, owner-approved; see
`src/sqlite/deal-materialization.js`); `/api/deals` serves those rows
directly via `defaultQueryDealSignals` (handler switch landed `e58303b`) —
no runtime analytics on the request path. The browse listing
(`GET /api/products`) likewise reads `deal_signals` (plus `offer_revisions`)
page-locally — two indexed probes for the page's product ids, never a join
over the corpus — so a row carries its pay price, the retailer's typed claim
and the record verdict without a per-row follow-up request (#160). Each signal
row also carries the retailer's own claim: `regular_cents` (the retailer's
regular price) and `promotion_data` (the typed promotion verbatim). `reference_cents` is the
COMPUTED 90-day baseline — served as `signal.baselineCents`, never as a
was-price (#176/#177; migration `002_retailer_claim.sql`). The low kind is
`observed_record_low` (never `all_time_low`) with its own observed-bounds
evidence, and the calc version is DERIVED from a manifest rather than a literal
(#178; migration `003_observed_record_low.sql`). See `DECISIONLOG.md`.

## Domain terms

See `CONTEXT.md` for the ubiquitous language (Product / Store / Offer / Special
snapshot / Observation).
