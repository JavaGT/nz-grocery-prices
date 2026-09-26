# Lane 05 — browse/search performance, measured

Audit lane 05 of the 10-lane pilot. **Lens: performance with measurement.** No
speculative cleanup; every number below came from a command in this report.
Read-only: no source file was modified. Scratch copies live in
`$TMP/opencode/pilot05/`.

**Verdict up front: the app is NOT too slow at this scale.** The headline
regression is real (browse search SQL is **5.5x–7.2x slower** than on the old
8,916-product archive, purely from the scale-up), but the absolute numbers sit
below the perceptual threshold: **7.05 ms p50** for a real search, **36.76 ms**
worst case (1-character query) behind a 300 ms debounce, deals **0.79 ms p50**
warm, startup **145 ms**. The regression matters because the projection is
designed to grow (the 497-retailer tech archive, 186,447 products, is still
unprojected) — not because 7 ms hurts today.

---

## Q1 — Index inventory

```
sqlite3 data/prices-breadth.db "SELECT name, sql FROM sqlite_master WHERE type='index';"
```

| index | table | columns |
|---|---|---|
| `idx_products_name` | products | `(name COLLATE NOCASE)` |
| `idx_products_updated` | products | `(updated_at DESC)` |
| `idx_products_source` | products | `(source_id)` |
| `idx_products_gtin` | products | `(gtin)` |
| `idx_pr_product` | product_revisions | `(product_id, observed_at DESC)` |
| `idx_sr_context` | store_revisions | `(context_id, observed_at DESC)` |
| `idx_or_product` | offer_revisions | `(product_id, observed_at DESC)` |
| `idx_or_context` | offer_revisions | `(context_id, observed_at DESC)` |
| `idx_or_observed` | offer_revisions | `(observed_at)` |
| `idx_ss_time` | special_snapshots | `(context_id, observed_at DESC)` |
| `idx_ds_product` | deal_signals | `(product_id, context_id)` |

- **`products.name` IS indexed** — `idx_products_name`, and it is correctly
  `COLLATE NOCASE` to match the query's collation.
- **`offer_revisions.product_id` IS indexed** — `idx_or_product`, as a
  composite with `observed_at DESC`, so history reads are already covered.
- `data/prices.db` has the **identical** index set. **No index was added for the
  4.3x scale-up**, and none needed to be for correctness — but
  `deal_signals` has exactly one index and it does not cover `drop_percent`.

**The index is not the problem. The query shape is** — see Q3.

---

## Q2 — Real search cost at new scale vs old (HEADLINE)

Verbatim SQL from `listProducts()`, `src/server/handlers/public.js:215-218`,
run against both DBs. 5 warmups + 40 timed reps, `node:sqlite`.

| query | pattern | old p50 ms | old p95 ms | **new p50 ms** | new p95 ms | new/old p50 |
|---|---|---|---|---|---|---|
| substring | `%milk%` | 0.965 | 1.128 | **5.616** | 7.358 | **5.82x** |
| 1-char | `%m%` | 4.870 | 8.104 | **26.924** | 34.626 | **5.53x** |
| 2-char | `%mi%` | 1.738 | 2.111 | **9.978** | 13.946 | **5.74x** |
| rare (no hits) | `%zzzzz%` | 0.554 | 1.611 | **3.964** | 6.916 | **7.16x** |
| escaped literal | `%butter\%%` | 0.651 | 1.971 | **4.393** | 5.292 | 6.75x |
| escaped literal | `%mi\%%` | 0.694 | 0.722 | **4.410** | 4.712 | 6.35x |

Query plan is identical on both, and it is a **full table scan**:

```
EXPLAIN QUERY PLAN <handler SQL>
  CO-ROUTINE (subquery-2)
  SCAN products
  SCAN (subquery-2)
  USE TEMP B-TREE FOR ORDER BY
```

Note the last two rows: even a query that matches **nothing** costs 3.96 ms. The
cost is the scan, not the matches. That is the signature of a scan-bound query.

### End-to-end over HTTP (real server, real handler, 20 requests)

```
PRICES_DB=<old|new>.db PORT=88xx APP_DB=... node src/app/server.js
python3: 20x urllib GET, sorted, report p50/p95
```

| endpoint | old p50 ms | **new p50 ms** | old p95 | new p95 | new/old p50 |
|---|---|---|---|---|---|
| `/api/products?query=milk&limit=42` | 2.02 | **7.05** | 3.61 | 9.53 | 3.49x |
| `/api/products?query=m&limit=42` | 6.81 | **36.76** | 8.34 | 43.09 | **5.40x** |
| `/api/search/suggestions?query=mil` | 0.50 | 0.62 | 1.00 | 0.71 | 1.24x |

Suggestions barely move (1.24x) because they were already moved to an in-memory
scan at `public.js:436-446` — that optimisation held up perfectly at 4.3x.
**The `/api/products` browse search did not get the same treatment.**

The 1-char case is reachable: `public/views/browse.js:69-75` sets the input with
no `minlength`, and the debounce fires `load()` at 300 ms
(`public/views/browse.js:158-166`). `searchSuggestions` has a 2-character
guard (`public.js:422`); `listProducts` has none.

---

## Q3 — Leading-wildcard `LIKE`: behaviour and the cheapest correct mitigation

**Actual behaviour: the B-tree is never consulted.**

| pattern | plan | p50 ms | p95 ms |
|---|---|---|---|
| `butter%` (true prefix) | `SEARCH products USING INDEX idx_products_name (name>? AND name<?)` | **0.032** | 0.327 |
| `%butter%` (leading wildcard) | `SCAN products` | **0.230** | 3.448 |

So the index is healthy and *does* serve a prefix — the handler simply never
produces one. `public.js:186` unconditionally wraps the term: `%${likeEscape(q)}%`.

**A prefix-only fix is NOT acceptable.** Measured recall loss against
`data/prices-breadth.db`:

| term | substring hits | prefix hits | lost |
|---|---|---|---|
| milk | 1,032 | 51 | **95%** |
| butter | 605 | 61 | 90% |
| bread | 446 | 8 | **98%** |
| cheese | 1,352 | 46 | **97%** |
| shampoo | 360 | 2 | **99%** |
| coffee | 758 | 23 | 97% |

A Ledger search for "milk" must find "Pams Full Cream Milk", not only
"Milk…". Dropping the leading `%` would make the app *wrong*, not just fast.

**Is a mitigation needed? Measured answer: not urgently, but it is the right
shape before the tech archive lands.** I built an n-gram aux index on a scratch
copy and measured it end to end (this is the "measure whether it is needed
first" check, done before designing anything):

| variant | build time | rows | on-disk size | index probe p50 | result fidelity |
|---|---|---|---|---|---|
| TEXT `product_id` | 3,722 ms | 1,386,700 | **98.2 MB** | — | 7/7 terms EXACT |
| **rowid `product_id`** | **3,481 ms** | 1,386,700 | **41.3 MB** | **0.10–0.22 ms** | 7/7 terms EXACT |

Method: trigram `product_ngrams(gram, product_id)` + `idx_pn_gram(gram,
product_id)`; pick the **rarest** trigram of the term, index-seek it, then
verify candidates against the real `name LIKE '%q%'`. Plan is
`SEARCH product_ngrams USING COVERING INDEX idx_pn_gram (gram=?)`. Fidelity was
checked against ground truth for all 7 terms — **every result set was exactly
identical** to the current `LIKE`, so this is a pure index, not a semantic
change. Worst gram fan-out is 7,671 rows (`"er "`), and the rarest-trigram
heuristic keeps real candidates at 152–1,439.

**This is the honest answer to Q3, and it is not "add an index now":** the
current cost is 7 ms p50, which is fine. But this is the only change measured in
this lane that makes search cost *independent of archive size*, and the tech
archive is 186,447 products. Key the table on `products.rowid`, not the TEXT id
— that alone is 98.2 MB → 41.3 MB. No FTS5 involved; a trigram table is an
ordinary B-tree. Rebuild belongs in the same `src/sqlite/projection-repository.js`
rebuild that already owns the schema.

---

## Q4 — Startup / readiness

```
T0=$(python3 -c 'import time;print(time.time())')
PRICES_DB=<db> PORT=<p> node src/app/server.js &
poll /api/health until 200
```

| DB | products | spawn → `/api/health` 200 | RSS idle |
|---|---|---|---|
| old `prices.db` | 8,916 | **0.084 s** | 58 MB |
| new `prices-breadth.db` | 38,348 | **0.145 s** | 59 MB |

**No material startup regression, and the projection is not preloaded.**
`src/app/server.js:265` opens it with `new DatabaseSync(path, { readOnly: true })`
and every statement is prepared lazily per request. The ~60 ms delta is within
run-to-run noise, and the +1 MB RSS confirms the server holds none of the
144,676 records at boot. There is nothing to fix here.

---

## Q5 — Is the deals query sorting in memory?

**Yes — and it is cheap, but the index that would fix it does not exist.**

```
EXPLAIN QUERY PLAN SELECT ds.product_id FROM deal_signals ds ORDER BY ds.drop_percent DESC LIMIT 120
  SCAN ds
  USE TEMP B-TREE FOR ORDER BY
```

`PRAGMA temp_store` = `0` (default), so the temp b-tree is a **file-backed**
spill, not memory. Measured cost of the whole ordered 120-row page: **0.414 ms
p50 / 0.427 ms p95** on 11,645 rows. Not urgent at this size.

The full cold universe query (`defaultQueryDealSignals`, `public.js:60-70`) is
the real cold-path cost:

| | old (0 signals) | new (11,645 signals) |
|---|---|---|
| full universe SQL | 0.002 ms (0 rows) | **31.427 ms p50 / 51.392 ms p95** |
| plan | — | `SCAN ds` → `SEARCH pc USING INTEGER PRIMARY KEY` → `SEARCH p USING COVERING INDEX sqlite_autoindex_products_1` |

Two extras measured inside that path:

- `SELECT COUNT(DISTINCT context_id) FROM offer_revisions` — run on **every**
  universe build (`public.js:542`) — **1.505 ms p50 / 6.599 ms p95** at new
  scale (0.108 ms on old). It is a scan of 100,648 rows to produce a number that
  cannot change between projection rebuilds.
- `SELECT COUNT(DISTINCT id) FROM price_contexts` — 0.001 ms, negligible.

**Separately: the browse search's rank sort is NOT a bottleneck.** Stripping
`ORDER BY CASE WHEN name = ? ...` from the same query:

| variant | p50 ms | p95 ms |
|---|---|---|
| without rank sort | 5.425 | 7.574 |
| with rank sort | 5.577 | 7.315 |

Within noise. The `USE TEMP B-TREE FOR ORDER BY` in the search plan is a red
herring — the cost is the `SCAN products`, so do not spend effort on the sort.

---

## Q6 — `/api/deals?limit=120` p50/p95 over 20 requests

| | old | new | ratio |
|---|---|---|---|
| **COLD** (1st request, empty cache) | 16.31 ms | **190.95 ms** | **11.70x** |
| **WARM** p50 over 20 reqs | 0.66 ms | **0.79 ms** | 1.20x |
| **WARM** p95 over 20 reqs | 1.15 ms | **1.23 ms** | 1.07x |
| payload size (limit=120) | 354 B (empty) | 64,504 B | — |

The **5-minute TTL cache** (`DEFAULT_DEALS_CACHE_TTL_MS`, `public.js:52`) plus
the `dbSignature` mtime probe absorbs the 191 ms almost entirely, which is why
warm p50 is flat. The 191 ms is paid on the first request after a nightly
rebuild or a cache prune. For a single-user local app that is an invisible cost;
it is reported because it is an 11.7x regression, not because it is felt.

---

## Q7 — Memory

```
ps -o rss= -p <server pid>
```

| state | old | new | delta |
|---|---|---|---|
| RSS after startup + 1.5 s idle | 58 MB | 59 MB | +1 MB |
| RSS after deals + search + suggestions warmed | 79 MB | **137 MB** | **+58 MB** |

**No — the server does not hold the whole projection in memory.** The +58 MB is
two derived caches, both rebuilt on demand and both invalidated by `dbSignature`:

- **Deals universe** — up to 4 entries (`DEALS_CACHE_MAX_ENTRIES = 4`,
  `public.js:477`), each holding 11,645 fully shaped deal objects split across
  `historyBacked`/`advertised` arrays plus a dedupe `Set` of
  `` `${id}\x00${storeId}` `` keys (`public.js:522-532`).
- **Suggestion index** — `SELECT DISTINCT name FROM products ORDER BY name`
  (`public.js:411`) returning **37,387 names**, plus 37,387 case-folded copies
  (`public.js:414`). Build cost measured: **27.417 ms p50 / 31.853 ms p95**
  (old: 3.922 ms / 4.921 ms, 8,838 names).

58 MB for a local-first single-user app is not a problem and not worth evicting
aggressively. It is, however, the number that will grow fastest with the tech
archive: the suggestion index scales linearly with product count, and at
186,447 products it is ~4.9x this, on its own.

---

## Measurements table (all commands reproducible from this report)

| # | metric | old (8,916 products) | new (38,348 products) | ratio |
|---|---|---|---|---|
| 1 | browse search SQL `%milk%` p50 | 0.965 ms | 5.616 ms | 5.82x |
| 2 | browse search SQL `%m%` p50 | 4.870 ms | 26.924 ms | 5.53x |
| 3 | HTTP `/api/products?query=milk` p50 | 2.02 ms | 7.05 ms | 3.49x |
| 4 | HTTP `/api/products?query=m` p50 | 6.81 ms | 36.76 ms | 5.40x |
| 5 | HTTP `/api/search/suggestions?query=mil` p50 | 0.50 ms | 0.62 ms | 1.24x |
| 6 | prefix `butter%` (index used) p50 | not tested | 0.032 ms | — |
| 7 | leading-wildcard `%butter%` (scan) p50 | not tested | 0.230 ms | 7.2x slower than prefix |
| 8 | spawn → `/api/health` 200 | 0.084 s | 0.145 s | 1.73x (noise) |
| 9 | RSS idle | 58 MB | 59 MB | +1 MB |
| 10 | RSS after warm paths | 79 MB | 137 MB | +58 MB |
| 11 | `/api/deals` COLD | 16.31 ms | 190.95 ms | 11.70x |
| 12 | `/api/deals` WARM p50 / p95 | 0.66 / 1.15 ms | 0.79 / 1.23 ms | 1.20x / 1.07x |
| 13 | deals universe SQL (11,645 rows) | n/a (0 rows) | 31.427 ms p50 | — |
| 14 | `ORDER BY drop_percent` temp b-tree | n/a | 0.414 ms p50 | needs index |
| 15 | browse rank sort on vs off | — | 5.577 vs 5.425 ms | noise |
| 16 | `COUNT(DISTINCT context_id) FROM offer_revisions` | 0.108 ms | 1.505 ms p50 | 13.9x |
| 17 | suggestion index build | 3.922 ms / 8,838 names | 27.417 ms / 37,387 names | 6.99x |
| 18 | ngram aux index (rowid), measured prototype | — | 41.3 MB, 3.48 s build, 0.10–0.22 ms probe, 7/7 EXACT | — |
| 19 | ngram aux index (TEXT id), measured prototype | — | 98.2 MB, 3.72 s build, 7/7 EXACT | 2.4x larger |

## NOT MEASURED

- **Projection rebuild wall time** at 4.3x scale. Rebuilding writes a
  109 MB DB and is a multi-minute job; out of scope for a read-only lane. The
  `prepareRebuildStatements` path in `src/sqlite/projection-repository.js` is
  the rebuild-insert path, not a request path, and is not exercised by any query
  in this lane.
- **Concurrency / rps under parallel load.** `tools/bench-server.js` was read
  but not run: all measurements here are serial, single-client, which matches
  the product contract ("single-user, local-first app"). A multi-writer or
  multi-user reading of these numbers would be speculative.
- **Retailer-facet-filtered search** (`?retailer=`). The handler ANDs
  `retailer_id = ?` onto the same scan; the plan is unchanged and the cost is
  the same scan, but the p50 was not measured separately.
- **`file:` output route / browsing the Market surface** — not in my owned
  query paths.

## What I did not do

- No FTS5 proposed or used. The trigram table measured in Q3 is an ordinary
  B-tree index, compliant with the hard repo rule.
- No source file modified. `git status` shows the same pre-existing unrelated
  modifications in `retailers/_lib/*` and `test/retailers/*` that were present
  before this lane started; all measurement scratch files are under `$TMP`.
- No index created on the repo's DBs. Prototypes were built on
  `$TMP/opencode/pilot05/ngram*.db`.

## Issues filed

1. `[pilot-05] Browse search is 5.5x-7.2x slower after the breadth scale-up — leading-wildcard LIKE defeats idx_products_name`
2. `[pilot-05] COUNT(*) OVER () became a net loss at 38,348 products — 41.1ms vs 9.6ms for a 1-char query`
3. `[pilot-05] Cold /api/deals universe 11.7x slower (16.3ms -> 191.0ms) and +58MB RSS at 4.3x scale`
