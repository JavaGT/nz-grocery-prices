# Automation receipt — nz-grocery-prices-1130

{"schema_version":1,"run_id":"2026-09-13-1130","attempt":1,"status":"success","failure_class":"none","time_box":"completed-within-budget","started_at":"2026-09-13T11:06:00+12:00","finished_at":"2026-09-13T11:40:00+12:00","next_action":"Owner decisions on #79 (deal-signal sanity floor), #80 (scheduled non-grocery lane), #81 (deal-blind retailers); then a collection pass over the next retailer tier using scripts/import-observations.js.","evidence":[{"path":"artifacts/automation-receipts/2026-09-13/2026-09-13-1130-attempt-1-nz-grocery-prices-1130.md","kind":"artifact"},{"path":"scripts/import-observations.js","kind":"artifact"},{"path":"test/import-observations.test.js","kind":"check"},{"path":"test/retailers/html-grid.test.js","kind":"check"}]}

## Goal

"Start fleshing out the other retailers beyond groceries, try some runs over
their data and fix any bugs you come across" — owner asked to start with the
most well-known retailers.

## What ran (live collection, page-1 unless noted)

18 well-known non-grocery retailers collected via
`node retailers/<slug>/collect.js --stdout --max-pages 1` (mitre-10 capped
with `--page-size 4` PDP budget): jb-hifi 250, noel-leeming 96,
harvey-norman 96, pbtech 493, bunnings 216, kmart 2573 (full sweep),
ikea 944, mitre-10 4, briscoes 927, rebel-sport 704, kathmandu 1210,
macpac 97, glassons 73, postie 291, supercheap-auto 360, whitcoulls 96,
smiths-city 318, animates 178 — 7,497 observations, 0 validation
rejections, 0 zero-price records, 0 was<now inversions, 0 duplicate ids.
Multi-page probes (`--max-pages 2`) clean for glassons/postie/rebel-sport/
whitcoulls/briscoes/supercheap-auto.

## Bugs found → fixed (3 commits on main)

1. `a204433` — **supercheap-auto wasPrice regex** anchored the SFCC span's
   class attribute to its closing quote; live markup adds
   `title="Standard Price"`, so every sale tile parsed as full-price
   (0 promotions). After the fix: 81/360 promotions live. Regression
   fixture in `test/retailers/html-grid.test.js` (live-markup shape).
2. `0054743` — **constructor-io collectProducts ignored the runner's
   `--max-pages`** (only read constructor-injected `maxPagesPerQuery`), so
   every kmart probe ran the full 26-letter sweep. Aliased
   `maxPages → maxPagesPerQuery`; `--max-pages 1` now collects 1,144 rows
   instead of 2,573. Fixture asserts the bound.
3. `9144d6e` — **campaign JSONL had no ingest path**: the projection
   rebuild refuses whole-observation lines as legacy v1 (CORE-6), so none
   of the ~497 non-grocery archives could reach build-db/deals/matching.
   Landed `scripts/import-observations.js` (campaign observations → v2
   archive via `JsonlObservationRepository.append`; refuses the live
   archive and `.db` targets; re-import is a no-op; `--dry-run`).
   Tests: `test/import-observations.test.js` (3/3).

## End-to-end verification (campaign data through the real pipeline)

18-retailer observations → import → v2 archive (15,012 records) →
`build-db --file` → projection: 18 retailers, 7,497 products, 18 price
contexts, 816 deal_signals, 0 errors. Deals spot-checked (top savers are
real was/now pairs; the 100%-off rows are ticket #79).

## Verification

- `npm run check` clean.
- Full suite: 1073/1073 pass, 0 fail (was 1044+ pre-existing growth;
  includes the 3 new importer tests and the supercheap fixture).
- Incidental note: an early `build-db` invocation used `JSONL_PATH`/
  `PRICES_DB` env vars (build-db takes `--file/--output` flags), so it
  rebuilt the default `data/prices.db` from the authoritative archive —
  a routine projection rebuild (18,726 records, 0 errors, 8,916 products).
  No damage; flagged for transparency.

## Tickets filed (decisions, not report-only)

- #79 evaluate: deal-signal sanity floor — upstream $0.01 specials become
  100%-off top deals (briscoes evidence).
- #80 evaluate: scheduled non-grocery collection lane (breadth-style) for
  the retailers/ roster.
- #81 evaluate: harvey-norman + macpac tiles carry no was-price — those
  retailers can never emit deal signals.

## Not bugs (verified)

- harvey-norman `<span class="hidden currency">SG</span>` — CS-Cart
  secondary-currency artifact; page declares NZD 101×; collected prices NZD.
- animates specials-all page: no old-price markup in the snapshot — 0
  promotions is accurate for page 1 at collection time.
