# Agent Instructions — `nz-grocery-prices`

NZ grocery price archive + SQLite-backed price·minder app. ESM Node, zero
dependencies, `node:test`. **Node 26.3.1+** for the app server / SQLite; Node
20+ for collectors and collector-focused tests. The legacy dashboard is deleted.

## Start here

1. Read this file.
2. Read `docs/agent/project-map.md` — structure and ownership boundaries.
3. Read the **Product identity** section below — the visual identity and
   feature set every UI change is measured against.
4. Read `docs/agent/command-map.md` — install/build/test/run commands.
5. Read `docs/agent/verification.md` — required checks and test seams.
6. Skim `HANDOFF.md` for gotchas. Its status snapshot is dated — for actual
   current state read the newest `artifacts/automation-receipts/<date>/`
   receipt and `gh -R JavaGT/nz-grocery-prices issue list --state open`
   (HANDOFF has listed closed tickets as open before, e.g. #53 on 09-15).
7. For architecture decisions, read `DECISIONLOG.md`.

## Product identity — the visual identity and feature set

This section is the design contract. Every UI change is measured against it.
It was settled from seven independent analyses (DeepSeek v4.1 Flash, MiMo 2.6
Flash, Space Bunny, Luna, Grok 4.7) cross-examined against the real archives.
When a number below is load-bearing, it was measured, not estimated.

### The product in one sentence

**The price's own record, checked against the retailer's own claim.** A deal
with no history is the retailer's sentence. A deal checked against 18 days of
observations is the product. Nothing else in NZ does this — price-comparison
sites can show what a price *is now*, never whether a discount is a lie.

### Metaphor: the ledger

Ink on paper. Ruled rows. Tabular figures that line up in a column so a reader
can scan forty of them and trust the alignment. The record — not the product,
not the retailer, not the discount badge — is the hero.

- **Ledger (surface 1, primary).** Ruled tabular rows, monospace figures,
  serif nameplate. This is the app's face.
- **Watchtower (folded into Ledger, not a mode).** Every row carries its own
  evidence: observed-at, observation count, time span, and a verdict that may
  legitimately be "insufficient data". Confidence is a column, never a global
  banner.
- **Market (surface 2).** Image-forward product cards for browsing the
  497-retailer catalogue. Same records, different arrangement. Never a second
  app, never a second price grammar.
- **Basket is a MODE on the Ledger** — a store-scoped selection of Ledger rows
  plus quantity and a running total. Not a third top-level surface.

### The data is not what the fallback projection says

Breadth serving wiring is done. `resolveProjectionPath` in
`src/app/server.js` prefers `PRICES_DB` when set, otherwise
`data/prices-breadth.db` when that file exists, otherwise `data/prices.db`.
Startup rebuilds only when the chosen file is missing, and then from
`JSONL_PATH` (default `data/prices.jsonl`) — not from the breadth lanes.

`data/prices.db` is that fallback. It still reads an old July archive: 3
days of history, `deal_signals` **empty**, and **zero deals rendered**. The
real corpus is the breadth archive.

**`data/prices-breadth.db` is the serving projection** when it is present.
It was first built 2026-09-27 (144,676 records, 0 errors). The nightly
script (`scripts/breadth-pilot-nightly.sh`) republishes it after the
collection gate by unioning the live lane files — not
`data/breadth-union.jsonl`, which has been stale since 2026-09-26. A
rebuild from that stale union materialises zero `deal_signals` because
`DEAL_SIGNAL_PARAMS.freshWithinDays` is 7. The publish step withholds the
new file when it has 0 `deal_signals` and the current serving DB has more
than 0, so a stale rebuild cannot blank the UI. A failed publish does not
fail the collection night. Measured from the 2026-09-27 build:

| | Grocery (breadth, projected) | Tech / general (497 retailers, still unprojected) |
|---|---|---|
| Offers | 100,648 | 200,769 |
| Distinct products | 38,348 | 186,447 |
| Observed | **27 Aug – 26 Sep** (as built 2026-09-27) | 12 – 25 Sep |
| Products with an image | **15,646 (40.8%)** | ~97% |
| `price.regularCents` | 100% | 100% |
| Genuine discounts | 24,309 promo + 2,913 member = **27,222** | **33,559 — more than grocery** |
| Products with >1 observation | **65.4%** (max depth 8) | **5% (87% are singletons)** |
| Median span (multi-obs) | 18 days | 14 days |
| `deal_signals` materialised | **11,645** | 0 (not projected) |
| Signal mix | 5,661 advertised_only · 4,516 history_drop · 1,468 observed_record_low | — |
| Median / p90 drop among signals | 16.6% / 32.7% (max 64.3%) | — |
| `comparative` unit price present | 92,489 (**Woolworths only**) | **0** |
| `regularCents` moved over the window | **27.6%** | 2.6% |

Both domains have real discounts. Grocery is the **history** corpus; tech is
the **images and volume** corpus. Neither is "the deal domain".

Note the product-level image count (15,646) is far below the product-*record*
count you see in the raw jsonl (43,912 across all lanes) — records repeat per
observation. Always count `distinct` products.

### The price model — three separate figures, never conflated

`data.promotion` is a typed, self-describing record and is the retailer's own
claim. The scalar price model throws it away. Do not re-derive by subtraction
what the archive already states.

1. **Pay price** — what you can actually pay *given a stated entitlement*.
   `memberCents` is set on 2,913 grocery offers, **all** `memberOnly: true`,
   and **none** of them also carry a promo. A non-member pays `regularCents`.
   This mirrors the existing `DEAL_SIGNAL_PARAMS.pricePolicy` and
   `selectEffectivePrice()` in `src/analytics.js` — extend those, don't
   reimplement.
2. **The retailer's claim** — quote `promotion.type` (`SPECIAL`,
   `MEMBER_PRICE`, `MULTIBUY`) and `promotion.savePercent` verbatim. 27,222
   grocery and 33,342 tech offers carry `saveCents`/`savePercent`.
3. **The record verdict** — computed from the observed series, carrying its own
   confidence.

`deal_signals` materialises these as separate fields (migrations
`002_retailer_claim.sql`, `003_observed_record_low.sql`): `regular_cents` +
`promotion_data` are the retailer's claim (`promotion_data` is the typed record
verbatim — `type`, `memberOnly`, `saveCents`, `savePercent`, MULTIBUY
`threshold`/`description`); `reference_cents` is the computed 90-day baseline
and is served as `signal.baselineCents`, **never** as a was-price. `/api/deals`
sets `cents.regular` only from the claim, so a signal with no typed promotion
renders an em-dash and no discount. For `advertised_only`, the shown drop is
the retailer's `savePercent`, not an arithmetic re-derivation (#176/#177).

The low kind is **`observed_record_low`** (#178), never `all_time_low`: the
corpus is ~30 days and analytics only sees a rolling 90-day window, so
"all time" is *structurally* unearnable. The verdict requires the current
effective price to be strictly below every earlier observed price for the same
offer inside the window, **and** ≥3 prior observations (`minSamples`), **and**
≥14 days from the earliest qualifying prior to the current
(`RECORD_LOW_MIN_SPAN_DAYS`, a named export in `src/analytics.js` — deliberately
not a `DEAL_SIGNAL_PARAMS` key). A row that fails the span gate keeps its drop
verdict and may still qualify as `history_drop`; it only loses the low label.
The row carries its own evidence — `observed_samples`, `observed_from`,
`observed_to` — served as `signal.observed`, and the UI reads
**`Lowest observed · <from>–<to>`**, never an "all-time" or "90-day" claim.

The calc version is **derived, never hand-bumped** (#178):
`deriveDealSignalsCalcVersion()` SHA-256s a manifest of every
`DEAL_SIGNAL_PARAMS` key/value, the explicit `includeAllTimeLows` argument, the
semantics revision, the bytes of `analytics.js` and `deal-materialization.js`,
and the ordered `schema_migrations` `(name, sql_hash)` pairs (keys sorted with
the locale-pinned comparator, DECISIONLOG 2026-08-23). The value is persisted
in every signal row and in `_meta`, and is part of the `/api/deals` cache
identity alongside the opened-DB identity and generation.

**Never label `regularCents` "Shelf".** It moves within the window for 27.6%
of grocery products, so it is not a stable reference price.

**Never key a discount off "promoCents exists".** 40,592 grocery offers carry
that key; only 24,309 are a real discount. The test is
`promoCents < regularCents`.

### Honesty rules (these are the product)

- **"Insufficient data" is a verdict, not an error state.** With one
  observation the app says it cannot tell you whether a sale is real. An app
  that admits ignorance on most rows is believed on the ones where it speaks.
- **No trend arrow on a single observation.** One point is not a trend.
- **Freshness is AGE, never coverage.** "5/5 stores with data" is not
  freshness. State the date and the age.
- **Watch the 30-day formatter cliff.** `formatRelativeTime` in
  `public/utils/format.js` returns `${days}d ago` only under 30 days, then
  silently degrades to a bare `Jul 16, 2026`. The banner currently gets *worse*
  exactly when it matters most. Reuse `freshnessLevel()` (same file) rather
  than re-deriving a threshold.
- **Never fabricate a was-price.** If there is no typed promotion, there is no
  struck-through figure — an em-dash, no number.
- **Never claim "all-time".** The low verdict is record-scoped and shows its
  own observed bounds (`Lowest observed · Aug 27–Sep 26`), because the archive
  cannot support an all-time claim at any gate.
- **Flagged ≠ removed.** Implausible discounts are labelled and kept.
- **Colour is never the only signal.** Every state carries a glyph, a word, and
  a position as well as a hue.
- **Domain is a facet, not a fork** — one search, one watchlist, one
  saved-search set. But the facet **vocabulary swaps**: grocery is 4 brands × 6
  store contexts, tech is 497 shops with brand/stock tag categories. A single
  untyped retailer or category filter is a bug, and a saved search must
  re-bind its facets on recall.

### Palette and type

Warm light is the primary identity; honour `prefers-color-scheme` for the dark
palette. Warm paper, deep ink, one accent for *verified*, amber for *stale or
uncertain*, berry for *flagged*. Figures are monospace and tabular so columns
align; display type is a serif nameplate. Colour meanings are fixed and must
read the same in both themes.

### Sequencing — read this before starting any UI work

`scripts/build-db.js --file <jsonl> --output <db>` ingests this v2 format and
already refuses to write to `app.db`. Breadth serving wiring is **done**:
the app opens `data/prices-breadth.db` when it exists
(`resolveProjectionPath`). `scripts/breadth-pilot-nightly.sh` rebuilds that
file after the collection gate. The union is the five live lane archives
the run just updated:

- `data/breadth-pilot.jsonl` — PAK'nSAVE only (New World was purged from
  this file on 2026-09-05)
- `data/breadth-pilot-nw.jsonl` — New World
- `data/breadth-pilot-fc.jsonl` — FreshChoice
- `data/breadth-pilot-tw.jsonl` — The Warehouse
- `data/breadth-pilot-ww.jsonl` — Woolworths

Do not rebuild from `data/breadth-union.jsonl`. That file is a stale 26 Sep
snapshot, and a rebuild from it materialises zero `deal_signals` under
`freshWithinDays: 7`. The publish step builds to a staging file first and
withholds the rename when the new build has 0 `deal_signals` and the
current serving DB has more than 0. A first build (no serving DB yet) still
publishes. A failed or withheld publish does not change the collection
exit. Startup does not do this rebuild: it rebuilds only when the chosen
projection file is missing, from `JSONL_PATH`.

If the app is showing zero deals, read the projection health line before
calling it a wiring bug. `DEAL_SIGNAL_PARAMS.freshWithinDays: 7` is why a
stale archive materialises zero rows; the 2026-09-27 breadth build
materialised 11,645.

The record/history layer (Ledger table, confidence readout, unit-price column)
renders against data already on disk. Do not starve it waiting on the deal
layer, and do not mistake "the app shows zero deals" for "the app has no data".

### Known data traps

- **Unit price is Woolworths-only.** `comparative.measure` is populated for
  42,599 Woolworths offers and **0** FreshChoice / New World / Warehouse
  offers. **6,160 `comparative.display` values are garbage** (`"$0.00 / null"`)
  in archives collected before 2026-10-08 — the adapter stopped writing a
  comparative on the `cupPrice 0`/null-measure no-unit-price signal that
  day (#267), but historical rows keep the garbage, so the serve-side
  drop-and-pin discipline stays. Never sort on unit price without dropping
  the garbage and pinning the unrankable rows below.
- **Tech has no unit prices at all** and no `measure`. A mixed list
  (bread, drill, shampoo) has incomparable units; unit price is a column and an
  explicit sort key, never the hero figure.
- **Cross-retailer identity is essentially absent in the projection.** Of
  38,348 products, only **54 names appear in 2 or more retailer contexts and
  ZERO appear in all four**. `app.db.product_match_pairs` is **0 rows**. Do not
  design for "the same item at 4 chains" — it is a 0% case. (An earlier draft of
  this file claimed 3%; that came from counting GTINs shared across the raw
  archive, which is not the same as products co-occurring in the projection.
  Corrected 2026-09-27 by pilot lane 09.)
- **`findSourceIdMatches` is doubly dead.** `products.source_id` is **0 of
  38,348** populated (the projection reads a key the archive never writes), and
  the gate at `src/matching/matcher.js:97` only admits `paknsave`/`newworld`
  while the live corpus carries `foodstuffs` (15,646), `woolworths` (18,044),
  `freshchoice` (3,559), `warehouse` (1,099). `auto_source_id` can never fire.
  `gtin` is populated on 19,043 products, so GTIN is the only live match path
  (615 confirmed pairs). Fuzzy matches are candidates and are never shown as
  confirmed.
- **`app.db` is empty** — 0 users, 0 watchlist entries, 0 saved searches, 0
  match pairs. Organisational debates about migrating user data are moot; do
  not build for a migration that has nothing to migrate.
- **Per-retailer windows differ.** FreshChoice ends 09-23, Woolworths starts
  09-02, The Warehouse is 1,790 offers total. Only New World spans the full
  month. Never present the union as if it were one window.
- **This is a single-user, local-first app.** The primary question is "what
  makes the owner open this tomorrow", not "what does this scale to".

## Default workflow

1. **Inspect** relevant files and their adjacent tests before editing.
2. **Reuse** existing canonical helpers, fixtures, adapters, and patterns.
3. **Smallest coherent change** in the layer that owns the concept (see
   `project-map.md` ownership table). Don't patch the wrong layer.
4. **Add or update focused tests** for meaningful behavior, failure modes, and
   data transforms. Use the seams in `verification.md`.
5. **Verify**: run `npm run check` first, then the targeted test for the layer,
   then `npm test` before handoff.
6. **Maintain**: if you changed commands, structure, ownership, env vars, or
   verification paths, update the relevant `docs/agent/*` file in the same
   change (see `docs/agent/maintenance.md`).
7. **Unattended runs write receipts**: if this is a scheduled/automation run,
   record one receipt per `docs/agent/automation-receipts.md` before
   finishing (path, JSON status line, run_id/attempt derivation). The JSON
   enums come from the scheduler schema, not free choice: `status` is
   `success`, `meaningful-progression`, or `honest-stop`.

## Hard rules (load-bearing — violating these is a bug)

- **Two-DB separation.** Projection files (`data/prices.db`,
  `data/prices-breadth.db`) are rebuildable and hold no user data.
  `data/app.db` (persistent user data) is never rebuilt. A rebuild script
  that opens `app.db` is a critical bug. The server opens the projection
  from `resolveProjectionPath`, not `app.db`.
- **Never confirm fuzzy matches.** Fuzzy candidates are `review_state:
  'candidate'`, returned separately. Only `auto_gtin`, `auto_source_id`, and
  `human_reviewed` are confirmed. Don't relax this.
- **Async scrypt only.** Password hashing uses `crypto.scrypt` (async), never
  `scryptSync` — the sync variant blocks the event loop on request paths.
- **`collector.env` is gitignored and may contain `WOOLWORTHS_COOKIE` (a
  secret).** Never commit it. Never put secrets in the plist or logs.
- **`npm run archive:local` and `npm run <retailer>` are NOT tests.** They hit
  live retailer APIs and mutate `data/prices.jsonl`. Never run them to verify a
  change.
- **No FTS5.** Search uses `LIKE` + `COLLATE NOCASE` on `products.name`. Don't
  assume FTS5 exists.
- **Deal signals pre-materialization is APPROVED and FULLY LANDED** (owner
  override, 2026-09-06 — see DECISIONLOG). The rebuild populates
  `deal_signals` via `src/sqlite/deal-materialization.js`, which MUST keep
  reusing `src/analytics.js` with the pinned parameter set (parity test:
  `test/sqlite/deal-materialization.test.js`). The `/api/deals` handler
  reads the materialized rows (`defaultQueryDealSignals` in
  `src/server/handlers/public.js`; landed `e58303b`) — no runtime analytics
  on the request path. `product_matches` stays deleted —
  match truth = `app.db.product_match_pairs`.
- **The calc version is derived, never hand-bumped** (#178). Any change to
  `DEAL_SIGNAL_PARAMS`, the semantics revision, either source file's bytes, or
  a projection migration changes `deriveDealSignalsCalcVersion()` automatically;
  do not reintroduce a literal version constant. Persist it in every signal row
  and in `_meta`, and keep it in the `/api/deals` cache identity.
- **The projection handle follows the file** (#178). The rebuild publishes with
  an atomic rename (new inode); a read-only handle opened once keeps serving
  the deleted file silently. The server must read through
  `src/app/projection-reader.js`, which re-opens on identity change. Fail closed
  only when the identity is genuinely unknown or the re-open fails, and name the
  cause — never leave the server permanently refusing deals after a rebuild.
- **Warehouse adapter uses `curl` via `execFile`** (anti-bot TLS fingerprint),
  never shell strings. Don't switch to shell-string execution.
- **Never discard `data.promotion`.** The typed promotion record
  (`type`, `memberOnly`, `saveCents`, `savePercent`, multibuy `threshold`) is
  the retailer's own claim and is present on 43,505 grocery and 33,353 tech
  offers. Re-deriving a discount by subtracting prices throws it away and gets
  member pricing wrong. See the price model in Product identity.
- **Never label `regularCents` "Shelf".** It moves within a single month for
  27.6% of grocery products; it is not a stable reference price.

## Design rules

- Keep orchestration (`src/app/server.js`) separate from business rules
  (`src/analytics.js`, `src/matching/`).
- Keep side effects behind seams (injectable `fetch`, `clock`, `getDb` closure).
- Optional fields must be genuinely optional.
- Dependencies are passed by closure/parameter, not globals.
- Split files that become hard to scan; filenames act as context pointers.

## Handoff requirements

End every task with:
- changed files
- behavior changed
- verification run (`npm run check` + `npm test`), with output summary
- risks or assumptions
- `docs/agent/*` updated, or why none were needed

## Lessons learned

(Capture codebase-specific lessons here as dated atomic bullets. Global
behavior lessons go in `~/.config/opencode/rules/lessons.md`.)

- 2026-08-24 — Projection insert/lookup pairs must derive identity from the
  SAME source. `price_contexts` was keyed on display payloads (`data.id`,
  `data.retailer`) at insert but on envelope `storeId` at lookup, so valid
  archives with unprefixed store IDs silently dropped (later: refused)
  offers. Rule: envelope IDs are identity; payload fields are display only.
- 2026-08-24 — "Count as imported" must mean "verifiably projected." Any
  insert path that can no-op or early-return while the caller still
  increments a counter will eventually hide data loss; make callees return a
  reason and let one place decide success.
- 2026-09-18 — NZ-local stamps (run ids, gate dates) must derive the UTC
  offset from the INSTANT being stamped, not at module load: both
  `scripts/retailers-nightly.js` and `scripts/breadth-pilot-gate.js`
  hardcoded +12 and would silently mis-stamp across the 2026-09-27 NZDT
  jump. Shared helper: `scripts/lib/nz-time-offset.js` (accepts Date, epoch
  ms, or ISO string; env overrides preserved).
- 2026-09-14 — Campaign-client pacing is load-bearing and easy to silently
  disable: campaign clients materialize the default fetch
  (`options.fetch ?? globalThis.fetch`), and `shouldPace` must treat that as
  the real network (#82 — an unpaced nightly sweep 429'd 151/250 retailers
  on Shopify's shared edge). New adapters: don't bypass `getJson`/`getText`
  pacing; test seams inject a fixture fetch, which is what skips it.
- 2026-09-24 — A health streak counted from log lines is only as honest as
  its date contiguity: a run that dies before writing its summary leaves a
  HOLE, not an unhealthy line, and a line-counting walk silently bridges it
  (#137: the 09-24 rotation died mid-import with no summary line; #138: fix
  anchors streakFromSummaries to the current run's NZ date — a delta other
  than exactly 1 night breaks the chain). Any new streak/gate counted from
  appended lines must anchor the same way, and "no summary line for a run"
  is a failure signal, never absence of evidence.
- 2026-10-05 — `data/breadth-pilot.jsonl` is the PAK'nSAVE lane only. New
  World writes `data/breadth-pilot-nw.jsonl`. `data/breadth-union.jsonl` is
  not a live lane; the nightly unions the five live lane files and must not
  cat a combined snapshot back in (#237).
- 2026-10-05 — A breadth health-log line that matches
  `<stamp> <token> exit=<n>` is a retailer verdict.
  `breadth-pilot-gate.js` marks a run complete only when `latest.size === 5`.
  An extra `exit=` line (projection publish included) marks the night
  unhealthy. Projection outcome lines omit `exit=` (#237).
