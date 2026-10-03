# 1010 quick-scan — retailers/ packet (2026-10-04)

Read-only scan child (one packet: `retailers/_lib`, hand-rolled adapters, runner/http/observation seams, pacing tests). Dirty WIP files flagged per instruction. Findings ticketed #216-#224 on filing.

## Ranked findings

1. **1.1 STRONG — Magento GraphQL transport bypasses pacing entirely (dirty WIP file).** `retailers/_lib/magento-graphql.js:106-126`: `graphql()` calls `fetchWithRetry` directly; zero `paceOrigin`/`getJson`/`getText` hits in the module. Magento POSTs up to `maxPages` (default 50, :158) rapid requests to one `/graphql` origin — the #82 shape. The uncommitted diff only touches dedupe, so the gap exists in the landed base. Fix: `await paceOrigin(this.origin, this.gapMs, ...)` at the top of `graphql()`, mirroring `curlGetText`.
2. **1.2 STRONG — SKU silently promoted to GTIN in the JSON-LD fallback (dirty WIP file).** `retailers/_lib/jsonld-pdp.js:69-75`: `gtin13 ?? gtin ?? gtin12 ?? sku`. Numeric SKUs of 8-14 digits pass the digits-only guard and are emitted as `product.gtin`; `auto_gtin` pairs are confirmed matches, so fabricated barcodes can create false confirmed cross-retailer pairs. Interplay with #208: such values must also pass mod-10, but many will. Fix: drop the `sku` fallback or move SKU to a non-identity field.
3. **1.3 Worth exploring — GTIN minimum-length guard drifts between siblings (6 vs 8 digits).** `shopify.js:32`, `super-liquor/index.js:33` accept `>= 6`; `estar-category.js:113`, `jsonld-pdp.js:75`, `constructor-io.js:48` require `>= 8`. Fix: one shared `gtinFromDigits(value)` helper in `observation.js`; delete private copies.
4. **1.4 Worth exploring — "stop pagination on zero fresh items" diverges across siblings and truncates cross-category walks.** `estar-category.js:208` breaks at `fresh === 0` on non-empty pages; `magento-graphql.js:193` requires an empty page; `html-grid.js:231` / `sfcc-updategrid.js:112` break at `fresh === 0`. All four share one dedupe set across categories, so overlapping categories (best-sellers) end early. Silent breadth loss with no receipt.
5. **1.5 Worth exploring — Mitre 10 `pageSize` bounds observations, not requests, contradicting its comment and #60.** `retailers/mitre-10/index.js:118-119` vs `fetched` incremented only on successful observation (:150); 404/unmapped details spend requests outside the budget. `jsonld-pdp.js:160-163` fixed exactly this with `attempted += 1`.
6. **1.6 Worth exploring — Unity Books price regexes: two dead alternates plus a first-`$`-in-page fallback.** `retailers/unity-books/index.js:35-38`: comments are stripped, then alternates 1-2 try to match the literal `$<!-- -->` marker they just deleted; only the final `/\$([\d,.]+)/` can fire — grabbing the first dollar figure anywhere in the document. Fixture-tested path ≠ live path.
7. **1.7 Worth exploring — PB Tech: dead `pageSize` config and a "maxPages stays 1" comment nothing enforces.** `retailers/pbtech/index.js:61-62`: `maxPages` never passed so HtmlGridClient's default 50 applies; pagination is client-side so page 2 returns identical tiles. One wasted duplicate request per category.
8. **1.8 Minor — dead `effectiveCents` in buildObservation.** `retailers/_lib/observation.js:95`: computed, never read.
9. **1.9 Minor — runner writes a blank line into the output file on zero-valid runs.** `retailers/_lib/runner.js:95-108`: both branches append `` `\n` `` before the zero-valid exit-1.

## Verified non-issues

- Module-level `g`-flag regex in supercheap-auto (`tileStart`): safe — consumed via `matchAll` which clones (`html-grid.js:46`).
- Pacing/materialized-fetch seam matches lesson #82 exactly (`http.js:57-60`); `http-pacing.test.js` covers chainKey sharing + fake-clock override.
- estar empty UA intentional (`estar-ua.js:13`, #126); `cleanHeaders` drops `undefined`, not `""`.
- curl-transport honors the hard rule: `execFile` argv array, `--fail-with-body`, bounded excerpts, wedge-guard timeout (`curl-transport.js:63-78`).
- Runner safety: `assertNotLiveArchive` before writes (`runner.js:93`), exit 1 on zero valid.
- Parse paths on garbage guard before JSON.parse (`next-data.js:15-27`, `estar-category.js:49-70`, `jsonld-pdp.js` parsers).
- Woo error bodies fail named; negative/junk prices guarded at every mapper call site.
- sfcc-updategrid reuses the proven warehouse parser, curl default transport.
- super-liquor Algolia key is the public storefront-embedded key, documented — not the collector.env secret class.

## What was not looked at

- ~470 thin `collect.js` descriptors (pattern-sampled only); remaining hand-rolled adapters (macpac, moore-wilsons, babycity, hard-to-find, paper-plus, hunting-fishing, officemax, harvey-norman, hyperdrive, commonsense-organics, animates, the-bottle-o, …); `_lib/constructor-io.js` body; most test files beyond `http-pacing.test.js`; `retailers/README.md` verdicts; `src/adapters/fetch-with-retry.js` internals.
