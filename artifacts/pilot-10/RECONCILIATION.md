# Pilot 10 — reconciliation

Ten read-only audit lanes, 2026-09-27. **70 findings, 29 issues (#150–#178).**
Zero write collisions. No source file was modified by any lane.

Every number below was re-measured against `data/prices-breadth.db` by the
coordinator. Where a lane's figure did not reproduce, that is recorded as
**NOT REPRODUCED** rather than restated as fact.

---

## P0 — the app misstates prices

The product's claim is *"the price's own record, checked against the retailer's
own claim."* These four break that claim.

### 1. #176 — a computed baseline is rendered as the retailer's was-price

`reference_cents` is a **computed 90-day baseline** for history-backed signals,
not the retailer's `regularCents`. `public.js:513` serves it as `cents.regular`
and `deals.js:15` → `card.js:60-62` render it struck-through as a was-price.

Measured (latest offer_revision per product+context, via `ROW_NUMBER`):

| | |
|---|---|
| Signals where `reference_cents` **differs** from the retailer's `regularCents` | **5,776 of 11,645 (49.6%)** |
| …where it is **lower** than the retailer's regular | 3,919 (33.7%) |
| App `drop_percent` disagrees with the retailer's own `promotion.savePercent` | **3,849 of 5,661 advertised (68.0%)** |

Worked example — *V Energy Drink Blue Guarana Spritzed 350mL*:

```
retailer:  regular 460 → promo 400,  savePercent 13.04
app shows: was  438  → now  400,  drop_percent 8.57
```

The app invents a was-price the retailer never quoted, and a discount
percentage the retailer never claimed. This is precisely what the contract
forbids: *"quote `promotion.type` and `promotion.savePercent` verbatim rather
than re-derive by subtraction."*

**NOT REPRODUCED:** the lane reported "1,856 signals (15.9%) claim up to 50% off
while `current_cents >= regularCents` — a permanent price cut rendered as a
discount." Measured against the latest offer revision, that count is **0**.
The lane's figures appear inflated by join fan-out across `offer_revisions`.
**Treat the 1,856 as unverified.** The underlying defect is real and larger in
scope than claimed (49.6% of all signals), but the specific "invented sales"
framing is not supported.

### 2. #177 — `data.promotion` is dropped at the signal row

`promotion_data` reaches `offer_revisions` on 43,505 rows, then
`deal-materialization.js` reduces it to scalars. `type`, `memberOnly`, multibuy
`threshold`, and `description` are lost, and the displayed `drop_percent` is
recomputed rather than quoted. Same root cause as #176; fixing them together is
one change, not two.

### 3. #151 — the price-history view has never rendered

`detail-dialog.js:135` reads `data.points`; the API returns `data.history`.
The guard is therefore always true and **100% of products** — including the
ones with 8 observations — show *"Not enough price history available yet."*
The element shape differs too (`observedAt` vs `at`; `cents` is an object of
regular/promo/member, not a scalar), so it is not a rename.

**Coupling:** `renderSparkline` divides by `tMax - tMin`, which is `0` for a
single observation. Today that is masked by the dead path; the moment history
is fixed, 34.6% of products hit it and emit `points="NaN,96"` — silently
discarded geometry, not a crash. **The two fixes must ship together.**

CI never caught it: the only test stubs a fabricated `{points}` fixture.

### 4. #175 — a Hard Rule is violated on arrival

The rule *"never discard `data.promotion`"* was added to AGENTS.md on
2026-09-26. `deal-materialization.js:72` already violates it:

```js
if (hasReduction && r.promotion_data) observation.promotion = JSON.parse(r.promotion_data);
```

Reduction-free `MULTIBUY` claims (302 records carry a `threshold`) are dropped
silently. The rule was correct and the code was already breaking it.

---

## P1 — most of the corpus is unreachable

### 5. #162 / #152 — `offset` is accepted and silently ignored

`public.js:595` reads `limit` but never `offset`; `:656` slices the
**concatenated** history-backed-then-advertised list. Verified by curl:
`?limit=3` and `?limit=3&offset=3` return a byte-identical first row.

Consequences: the default view returns 120 history-backed and **zero**
advertised deals, so all 5,661 `advertised_only` signals are unreachable; and
7,397 of 7,517 deals (**98.4%**) have no reachable path. `total: 7517` is
reported with no working offset and no `hasMore`.

Found independently by two lanes (01 as "48.6% withheld", 04 as "97.3%
unreachable") — same three lines. ~3-line fix.

### 6. #160 — the Ledger's own listing endpoint carries no price

`GET /api/products` returns `id, retailerId, retailerName, name, brand,
category, imageUrl, size, sourceId, gtin, firstSeenAt, updatedAt` — **no price
at all**. The contract's core promise, *"tabular figures that line up in a
column so a reader can scan forty of them,"* is unrenderable from the listing
page; every row needs a follow-up request. No endpoint anywhere carries
observation count, time span, confidence, or an "insufficient data" verdict.

---

## P2 — the app's own trust signals are missing or wrong

- **#154 / #155** — freshness is reported as *coverage* ("4/4 stores with data"),
  never as age. `archiveFreshness` has no `latestCollection`, so the banner can
  never print when data was collected, though `_freshness.builtAt` already
  holds the date — a ~4µs fix. Compounding it, `formatRelativeTime` stops
  saying "ago" past 30 days, so the banner degrades to a bare date exactly when
  staleness matters most.
- **#150 / #178** — 1,106 of 1,468 `all_time_low` verdicts (75.4%) rest on
  exactly 3 prior observations. **0 of 1,468 have any observation older than
  −90 days**, because the corpus is only 30.3 days old — so *"all-time low" is
  unearnable at any gate*. `minSamples: 4` would cut it to 362 rows.
  Independently confirmed by three lanes.
- **#174** — the coordinator's own commit `5de348b` (wiring the app to the
  breadth projection) has an untested seam. `rg -ln "createAppServer" test/`
  returns nothing; the 5 new tests pin the extracted resolver, not the call
  site. Reverting `src/app/server.js:252` to a hardcoded `prices.db` keeps
  5/5 green and silently restores the 0-deals bug.

---

## P3 — safety and data integrity

- **#158** — 2 of 13 clients bypass the paced HTTP client.
  `magento-graphql.js:12` imports `fetchWithRetry` straight from
  `src/adapters/`, skipping `getJson`/`getText` — the only callers of
  `paceOrigin` (`http.js:91,112`). Its own header says it serves "the shared
  Briscoes/Rebel Sport platform": multiple retailers, one edge. This is the
  #82 incident shape that 429'd 151/250 retailers. `ikea/index.js:77` also
  calls raw fetch: 27 queries at 0 ms gap, dead timeout, no retry.
- **#159** — `getStore()` is hand-rolled 13 times; 2 copies
  (`mitre-10`, `unity-books`) silently **drop `scopeId`**, which 9 mappers read.
  Drift here is data loss, not noise. `http.js:144` `onlineStore` and `:132`
  `collectPages` have 0 callers repo-wide.
- **#171** — the lock can wedge a night unattended: unknown-pid holders are not
  treated as stale.

---

## P4 — correctness in the collection scripts

- **#111** — `key = token.slice(2)` never splits on `=`, so a **valid** flag
  `--batch=3` is silently dropped, producing a byte-identical plan to omitting
  it. `--slugs ""` parses to `[]`, which is truthy, so `okFraction = 1` and the
  night reports `healthy: true` and advances the streak.
- **#114** — dry-run and the real run diverge on two fields; `nextCursor` is
  written at `:565` and absent from the CLI dry-run, making the library's
  `dryRun` branch dead for the entry point.
- **#153** — `assertNotLiveArchive` exists in 3 copies with drifted error text.
  (It *does* fire, and is un-bypassable on the nightly path — this **refutes**
  #109's "production-dead" framing.)
- **#136** — confirmed but harmless: the two `nzDate` implementations diverge on
  **0 of 6** test inputs. Cheaper than churn to consolidate, not a bug.

---

## P5 — measured, pre-emptive, or refuted

- **#164** — search is **5.5–7.2× slower** at 4.3× scale (`%milk%` 0.97→5.6 ms;
  1-char 4.87→26.9 ms) because the handler wraps every term as `%q%` so
  `idx_products_name` is never consulted. **The lane's own verdict: the app is
  not too slow at this scale** (7 ms p50 behind a 300 ms debounce). Filed
  pre-emptive for the 186k-product tech archive. A prefix-only fix is invalid —
  it would drop 90–99% of matches (cheese 1,352 → 46).
- **Refuted, recorded so nobody "fixes" them:** the `ORDER BY CASE` rank sort
  costs nothing; a `drop_percent` index would not help (the deals SQL never
  orders or limits).
- **#170** — memory ceiling measured at **~1.8 GB of JSONL**; the 200 MB tech
  archive fits (730 MB peak RSS). Today the archive is at **11% of budget**.
  The real cost is `planAppend()` copying the whole index per call: 279 ms and
  62 MB for an append that adds zero records, ~70 s/night, quadratic in age.
- **#166 / #167 / #169** — matching is **blocked on a data precondition, not
  dead**: the code is correct and 80/80 tested. But `products.source_id` is
  **0 of 38,348** populated *and* the gate at `matcher.js:97` admits only
  `paknsave`/`newworld` while the corpus carries `foodstuffs` — so
  `auto_source_id` can never fire. GTIN is the only live path (615 pairs).
  Separately, **0 of 38,348 products appear in all four retailer contexts** and
  only 54 appear in ≥2, so "the same item at 4 chains" is a **0% case** — this
  falsified a claim in the coordinator's own AGENTS.md, corrected in `abd4421`.
  The fuzzy matcher returns 997 candidates, exactly its `FUZZY_BATCH_CAP` of
  1,000 — it is silently truncating.
- **#156** — `capture-har.js` reachable only from a README.
- **#173** — `test/frontend/format.test.js` and `api.test.js` import **nothing**
  from `public/`; the copies have already drifted (`formatCents` test asserts
  `'$'+toFixed(2)`, source uses `Intl.NumberFormat('en-NZ')`). The 30-day
  `formatRelativeTime` cliff has **zero** coverage.

---

## Verified-correct (do not re-audit)

- **Truncated final line is handled safely** — proven, not assumed: the partial
  record is dropped and never half-accepted; `stats()`/`query()` still serve the
  good records; `append()` and `compact()` both refuse with the repair command;
  **file bytes unchanged (122694 = 122694)**.
- **0 hash defects across 573,519 records** in all three archives.
- **Compact is genuinely atomic** — SIGKILL mid-compact left the original
  byte-identical, no orphan `.tmp`.
- **Dedup preserves promotional A→B→A recurrence** — the property the product's
  core claim depends on.
- **No unpinned sort at any hash site** — the one `localeCompare` is pinned to
  `"en"`; 0 non-ASCII keys in 144,676 records bounds the residual ICU risk.
- **v1 refusal** throws with the exact line number and the migrator command,
  and poisons the file whether the v1 line is first or last.
- **The "never confirm fuzzy matches" rule IS pinned** — 5 tests across 4 layers
  would fail if relaxed. One gap: the schema CHECK permits
  `fuzzy_candidate` + `confirmed` and `createMatchPair` does not validate.
- **NZDT handling is correct** — 0 hardcoded offsets remain; the helper was run
  across both boundaries and the 00:00–00:59 NZDT window is closed. (The lane
  also corrected the coordinator's brief: NZ is +12/+13, not +13/+14.)
- **`PRODUCT_ID_RE` rejects 0 of 38,348** real ids; per-retailer deal totals
  reconcile exactly; `_freshness` is present on every path including errors.

## The suite is NOT deterministic

`npm test` → 1159 tests, 1158 pass. The one failure is inside another lane's
uncommitted WIP. But **#123 is a genuine ~8% flake** (2 failures in 25 runs on
an idle machine) — real-time millisecond coalescing between two `Date.now()`
reads at seed time. A 20/20 run would have proved nothing.

## Hard-rule pinning (of 10)

| Status | Rules |
|---|---|
| Pinned | two-DB separation, `DEAL_SIGNAL_PARAMS` literal, never-confirm-fuzzy (5 tests/4 layers), Warehouse `curl`-via-`execFile`, v1 refusal, no-FTS5 |
| **Unpinned** | async-scrypt-only (zero `scryptSync` assertions), never-discard-promotion (**and already broken**) |
| Partial | fuzzy "closed set of confirmable methods" (CHECK permits an illegal pair) |
| Unguarded | `collector.env` gitignore |

---

## Recommended order

1. **#176 + #177 together** — quote the retailer's claim; stop rendering a
   computed baseline as a was-price. One migration, and it is the difference
   between the product telling the truth and inventing prices.
2. **#151 + its NaN guard** — make the price record render at all.
3. **#162** — restore 98.4% of the corpus and make paging honest.
4. **#160** — give the Ledger a priced listing and per-row evidence.
5. **#175, #154, #155, #150/#178** — honesty rules; #178 also forces the
   "all-time" wording decision.
6. **#158, #159, #171** — before the next unattended nightly.
7. **#174** — close the regression seam this pilot exposed in the
   coordinator's own commit.
8. P4, then P5 pre-emptive work.

## Corrections this pilot forced on the coordinator's own artifacts

- **AGENTS.md `abd4421`** — "the same item at 4 chains is a 3% case" was false;
  it is 0 of 38,348, from 54 names in ≥2 contexts. Recorded in-file so the
  number is not reintroduced.
- **AGENTS.md `d838843`** — "43,912 products with images" counted product
  *records*, not distinct products. The figure is **15,646 (40.8%)**.
- **Lane briefs** — two factual errors of mine were caught and corrected by the
  lanes themselves: the NZ offset (+13/+14 → +12/+13) and the `newworld` vs
  `foodstuffs` retailer id.
- **#176's headline count is NOT REPRODUCED** (1,856 reported, 0 measured).
  Recorded above rather than restated.
