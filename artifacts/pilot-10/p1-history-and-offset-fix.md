# pilot-10 P1 — price-history rendering (#151) and deals paging (#162)

**Status:** complete. Commit `<pending>`.
**Author:** pilot-10 lane (sole implementer).
**Scope:** `src/analytics.js`, `src/server/handlers/public.js`,
`public/components/detail-dialog.js`, plus focused tests. No dependency or
schema changes. `DEAL_SIGNAL_PARAMS`, the materialised `deal_signals` rows, and
the `3af7fb5` was-price contract are untouched.

---

## #151 — the price-history view has never rendered

### Root cause
`public/components/detail-dialog.js` read `data.points`; the API returns
`data.history`. The guard was therefore always true and **100% of products**,
including those with 8 observations, rendered *"Not enough price history
available yet."* The element shapes also differed: API rows carry
`cents: { regular, promo, member }` (an object), the view needs a scalar.

### Fix
1. **Canonical price selection, no re-derivation.** `selectEffectivePrice()`
   in `src/analytics.js` is now exported (it was module-private) and the
   handler projects each history row through it under the `public` policy.
   This is the same helper `calculateSales`/`calculateOngoingSales` use, so
   the history view and the deals view cannot disagree about what a price is.
   `null` promo/member columns are normalised to `undefined` because
   `selectEffectivePrice` tests `!== undefined` (a stored `null` would be
   picked as a 0-cent price).
2. **`series`, grouped by store context.** `getProductHistory` now returns
   `series: [{ contextId, retailerId, storeId, storeName, points: [...] }]`
   in addition to the unchanged `history`. The query JOINs `price_contexts`
   for the store label. Points are per-context so two stores can never be
   plotted as one line — latent today (0 of 38,348 products span >1 context)
   but correct when cross-retailer matching lands.
3. **NaN guard in the same change.** `renderSparkline` refuses to draw when
   there are fewer than 2 finite points or the time span is degenerate. The
   dialog renders *"One observation on {date} at {price} — no trend yet."*
   for a single observation instead of emitting `points="NaN,96"` geometry
   (34.6% of products have exactly one observation).
4. **Retailer's claim surfaced, verbatim.** The history table gained
   `Retailer claim` (typed promotion quoted: `SPECIAL — save 20%`, or a
   MULTIBUY description) and `Unit price` (`comparative.display`, em-dash
   when absent or when it is one of the known garbage `"$0.00 / null"`
   values). Nothing is struck through; no was-price is invented. The
   #176/#177 contract is intact.

`history` is kept as the raw observed records (contract-test pinned); `series`
is the computed projection the view draws. They are the two layers the price
model already separates, not duplicated data.

### DOM proof (real server, `PORT=8796`, breadth projection)
Driven in Chrome against `http://127.0.0.1:8796/` by importing the real
dialog module and fetching the real endpoint:

```json
{
  "multi":  { "productId":"foodstuffs:5045821-ea-000", "hasSvg":true,  "hasNaN":false,
              "polyline":"<polyline points=\"56,32.666… 63.557…,121.333…\"",
              "text":"…Date Price Retailer claim Unit price 24 Sept 2026 $5.99 SPECIAL $47.92/1kg 17 Sept 2026 $9.89 — $79.12/1kg …" },
  "single": { "productId":"foodstuffs:5000116-ea-000", "hasSvg":false, "hasNaN":false,
              "text":"Price History One observation on 21 Sept 2026 at $35.99 — no trend yet. …" }
}
```

Multi-observation product (8 observations): a real sparkline, no `NaN`.
Single-observation product: no SVG, the honest one-observation verdict.

---

## #162 — 98.4% of the corpus was unreachable

### Root cause
`listDeals` read `limit` but never `offset`, and sliced the concatenated
history-then-advertised list from the head. `?limit=3` and `?limit=3&offset=3`
returned a byte-identical first row; the default 120-row page returned 120
history-backed and zero advertised deals. `total: 7517` was reported with no
way to fetch past the first page.

### Fix
- `offset = clamp(ctx.query.offset, 0, Infinity, 0)` (mirrors `listProducts`).
- `page = ordered.slice(offset, offset + limit)`; response gains `offset` and
  `hasMore` so a short page is never mistaken for a complete list. `total`
  already reflected the pre-page corpus.
- **Cache-key trap closed.** The `CachedResponse` token now ends with
  `|${limit}|${offset}`. Without it, `?offset=200` would have been served
  cached page 1 by the transport's byte cache.

### Curl proof (real server, breadth projection, `total: 7517`)
```
limit=3            -> offset=0 first=freshchoice:6a5eefeced8d32f596dd3dbf [all_time_low]
limit=3&offset=3   -> offset=3 first=freshchoice:6a5eefeced8d32f596dd3dd3 [history_drop]
```
Different first rows. The advertised tier is reachable past the history-backed
block (5,984 history-backed / 1,533 advertised):
```
offset=5984        -> kinds ["advertised_only","advertised_only","advertised_only"]
default (limit=120)-> historyBacked 120, advertised 0, total 7517, hasMore true
```
Cache-warm repeats stay distinct per offset (the token rotates; unit-tested):
```
limit=3          -> offset=0  first=freshchoice:…ddbf
limit=3&offset=3 -> offset=3  first=freshchoice:…dd3
limit=3          -> offset=0  first=freshchoice:…ddbf
limit=3&offset=3 -> offset=3  first=freshchoice:…dd3
```

`renderTiered()` is untouched; the added `offset`/`hasMore` fields do not
interact with `d.tier`.

---

## Verification (real output)

- `npm run check` → clean (rc=0).
- `node --test 'test/sqlite/*.test.js' 'test/app/*.test.js' 'test/server/*.test.js' 'test/frontend/*.test.js'`
  → **437 tests, 437 pass, 0 fail** (Node v26.7.0). The known
  `query-observations.test.js` flake did not fire.
- `npm test` → **1172 tests, 1171 pass, 1 fail**. The single failure is
  `test/retailers/jsonld-superliquor.test.js` — it imports the **foreign
  uncommitted** `retailers/_lib/jsonld-pdp.js` / `jsonld-superliquor.test.js`
  work, which this change does not touch. Pre-existing, not a regression.

New tests (authored against literal expected values, not tautologies):
- `test/server/public-api.test.js` — history maps to per-context `series` with
  scalar effective prices (`429`/`promo`, `599`/`regular`); single observation
  yields a one-point series; `?limit=1` and `?limit=1&offset=1` return
  different products and the second reaches `advertised_only`.
- `test/server/deals-cache.test.js` — the response token includes `offset`
  (`…|1|0` vs `…|1|1`); two offsets page different products off one universe
  computation; `hasMore` true then false.
- `test/frontend/detail-dialog-dom.test.js` — two observations draw a
  `polyline` with no `NaN`; one observation draws no SVG and shows *"no trend
  yet"*; two contexts render two labelled series, never one merged line.
- `test/frontend/fake-dom.js` — added an `innerHTML` getter/setter so the
  sparkline string can be asserted.

## Risks / assumptions
- `selectEffectivePrice` is a newly exported internal of `src/analytics.js`.
  It is NOT added to the root public surface, so `test/types-surface.test.js`
  (exactly 8 exports) is unaffected.
- The history response now carries both `history` and `series`; payload for a
  200-row product roughly doubles. Bounded by `LIMIT 200` and brotli-compressed
  by the transport; acceptable for a local-first app. `history` is retained
  because its shape is pinned by the public-api contract test.
- Grouping by `contextId` uses the projection's `price_contexts.id`; the store
  label comes from `store_name` (null-safe join is not needed — `context_id`
  is a FK and the row must exist).

## Docs
- `docs/agent/project-map.md`: no ownership or structure change — the history
  projection is a read on the server layer reusing analytics. Left unchanged.
- `AGENTS.md`: no contract clause changed. Left unchanged.
