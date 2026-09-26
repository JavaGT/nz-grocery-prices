# Lane 09 — Is the matching subsystem worth its existence?

**Read-only audit.** Owned paths `src/matching/`, `src/sqlite/app-db.js`.
**No source file was modified** (`git status --porcelain` shows only pre-existing
foreign edits in `retailers/_lib/*` and other lanes' `artifacts/pilot-10/` output).

**Safety method.** `scripts/matching-cli.js` has **no `--dry-run`** and always opens
`AppDatabase` for write (`scripts/matching-cli.js:53`, then `:70` `runAutoMatches()`
persists). So the CLI was run **only against temp copies**:

```bash
T=/private/var/folders/71/.../T/opencode/pilot09
cp data/app.db            $T/app-cli.db      # copy of app.db
cp data/prices-breadth.db $T/breadth-copy.db # copy of projection
node scripts/matching-cli.js --prices-db $T/breadth-copy.db --app-db $T/app-cli.db --fuzzy
```

Verified afterwards: live `data/app.db` is still **0 rows**, mtime still `26 Sep 17:11`.
Read-only DB access used `sqlite3 "file:...?mode=ro"` and `DatabaseSync(..., {readOnly:true})`.

Environment: Node v26.7.0, `node --test 'test/matching/*.test.js'` → **80 pass / 0 fail**.

---

## Corpus correction (the brief's context is stale)

The lane brief says the live DB has `newworld albany`. It does not. Measured:

| retailer_id | products | gtin filled | brand filled |
|---|---:|---:|---:|
| woolworths | 18,044 | 17,944 | 18,044 |
| foodstuffs | 15,646 | 0 | 15,043 |
| freshchoice | 3,559 | 0 | 0 |
| warehouse | 1,099 | 1,099 | 1,079 |
| **total** | **38,348** | **19,043** | **34,166** |

New World was purged from the corpus (see `data/breadth-pilot.jsonl.pre-newworld-purge`).
This matters because `findSourceIdMatches` gates on `newworld` — see F1.

---

## Q1 — What the CLI actually produces against the live DB

```
Loaded 38348 products from projection DB
{ "auto":   { "inserted": 615, "skipped": 0,   "errors": [] } }
{ "fuzzy":  { "inserted": 997, "skipped": 3,   "errors": [] } }
```

Resulting rows in the app.db **copy**:

| match_method | review_state | provenance | rows | conf min | conf max |
|---|---|---|---:|---:|---:|
| `auto_gtin` | `confirmed` | system | 615 | 1.0 | 1.0 |
| `fuzzy_candidate` | `candidate` | system | 997 | 0.4 | 1.0 |

**Measured candidate-pair count: 997 fuzzy candidates (+ 615 confirmed auto pairs = 1,612 rows).**

Two things about that number:

1. **997 + 3 skipped = exactly 1,000 = `FUZZY_BATCH_CAP`** (`src/matching/matcher.js:7`).
   The shipped fuzzy pass is **truncated by its own cap, not measured.** With
   `batchCap: Infinity` the same code yields **33,348** candidates. Which 1,000 you
   get depends on `Map` iteration order of brand groups (`matcher.js:153-162`) —
   effectively arbitrary. The `skipped: 3` is the #43 confirmed-row guard
   (`orchestrator.js:76`) firing on 3 pairs already confirmed by GTIN.
2. **The 615 confirmed pairs are 100% `warehouse ↔ woolworths`.** Zero pairs involve
   foodstuffs (15,646 products) or freshchoice (3,559) — neither carries a GTIN.

Uncapped confidence distribution (33,348 candidates):

| confidence | count |
|---|---:|
| 0.4–0.5 | 10,823 |
| 0.5–0.6 | 7,760 |
| 0.6–0.7 | 5,542 |
| 0.7–0.8 | 4,549 |
| 0.8–0.9 | 2,631 |
| 0.9–1.0 | 1,718 |
| 1.0 | 325 |

Threshold sweep: `0.4→33,348 · 0.5→22,525 · 0.6→14,765 · 0.7→9,223 · 0.8→4,674 · 0.9→2,043 · 1.0→325`.

---

## Q2 — What fraction could EVER be confirmed via `auto_gtin`?

**3.21%.** 1,230 of 38,348 products. 96.79% are unreachable by GTIN.

| metric | n |
|---|---:|
| product rows with a normalizeable GTIN (digits, len 8–14) | 19,042 |
| distinct GTINs | 18,427 |
| GTINs held by 1 retailer | 17,812 |
| GTINs held by 2+ retailers | **615** |
| GTIN group size histogram | **size2: 615** — zero groups of 3 or 4 |
| `auto_gtin` pairs produced (Σ C(n,2)) | **615** (all cross-retailer) |
| products in an `auto_gtin` pair | **1,230 = 3.21%** |

No GTIN group anywhere in the corpus holds 3+ products. So the "compare the same
item at 4 chains" shape **cannot be produced by GTIN at all** — not at 3.3%, not at
any percentage. It is 0%.

### `auto_source_id` produces 0 pairs, for two independent permanent reasons

**Reason A — the input column is 100% empty and the projection never fills it.**

```
SELECT sum(size IS NOT NULL AND trim(size)<>''), sum(source_id IS NOT NULL AND trim(source_id)<>'')
FROM products;  →  0, 0        (of 38,348)
```

`src/sqlite/projection-repository.js:471` binds `data.source_id || null`. The v2
archive **never writes that key.** Measured across all 144,676 breadth-union records,
`data` keys are exactly:

```
address, brand, categories, gtin, id, images, name, price, promotion, region, retailer, source
```

The retailer-native id lives at `data.source.retailerProductId` (present on 100,648
records, i.e. every offer record) and `data.source = {adapter, retailerProductId, url}`.
The projection reads a key that does not exist and never reads the one that does.
`findSourceIdMatches` opens with `if (!p.source_id) continue;` (`matcher.js:95`) — so
**zero products enter the loop**, on any projection the current build produces.

**Reason B — the retailer gate is stale.** `matcher.js:97`:

```js
if (!rid || (rid !== 'paknsave' && rid !== 'newworld')) continue;
```

The corpus contains `foodstuffs, freshchoice, warehouse, woolworths`. Gate retailers
present: **NONE**. 100% of products excluded. Even with Reason A fixed, this yields 0.

And the signal is not duplicated elsewhere: `source_ids held by 2+ products (all
retailers, before the gate): 0`.

This is the 2026-08-24 AGENTS.md lesson repeating in new form — *"Projection
insert/lookup pairs must derive identity from the SAME source."*

---

## Q3 — Name-based matching feasibility: almost no raw material

| measure | distinct keys | keys in 2+ retailers | products in a 2+ retailer group | products in a **4-retailer** group |
|---|---:|---:|---:|---:|
| exact normalized name (lower/trim/collapse-space) | 37,104 | 330 | 663 (**1.73%**) | **0 (0.00%)** |
| token signature (`tokenizeName`, sorted dedup) | 36,627 | 587 | 1,205 (**3.14%**) | **0 (0.00%)** |
| loose (normalized + trailing pack-size suffix stripped) | 34,768 | 405 | 940 (**2.45%**) | **0 (0.00%)** |

**Not one name, and not one token signature, appears in all 4 retailers.** Not one
product sits in a 4-way name group. The "same item at 4 chains" premise is not
"a 3% case" — at 4 retailers it is a **0% case**, and at 2 retailers it is 1.7–3.1%.

The brand gate compounds it (`FUZZY_BRAND_GROUP_MAX_SIZE = 20`, `matcher.js:6`):
292 of 5,090 brand groups are skipped as oversized, covering **20,237 products
(52.77%)** of the corpus. The largest group is the `__no_brand__` bucket at 4,182
products — a bucket, not a brand, so the gate is silently excluding half the corpus
into a catch-all it will then refuse to score.

### The fuzzy queue is 66% intra-retailer noise, and its confidence scale is broken

Of the 997 shipped candidates: **654 same-retailer (65.6%)**, 343 cross-retailer.
`findFuzzyCandidates` has **no cross-retailer filter at all** — it scores every
pair inside a brand group, so store-vs-store duplicate rows enter a queue whose
stated purpose is cross-retailer identity. Uncapped it is worse: **80.5% same-retailer.**

The confidence scale is the deeper problem. `products.size` is **100% empty**, so
`parseQuantity` always returns `null` and `QUANTITY_MATCH_BONUS` (0.1, `fuzz.js:5`)
**never fires on a single pair**. The score's advertised third dimension is
unmeasurable. Consequence, from the real queue:

```
1.0  foodstuffs | Birdseye Hazy IPA Beer Cans 6 x 33     ↔ foodstuffs | ...Cans 12 x 3
1.0  foodstuffs | Summit Ultra Low Carb Lager Beer B...  ↔ foodstuffs | ...Lager With L...
1.0  woolworths | heineken beer lager non alcoholic     ↔ woolworths | heineken beer lager non alcoholic
1.0  woolworths | asahi beer super dry lager 12x330mL   ↔ woolworths | asahi beer super dry lager 12x330mL
```

Different pack counts score a **perfect 1.0**, because `parseQuantity`'s regex
(`fuzz.js:22`) is `^(\d+(\.\d+)?)\s*(g|kg|ml|l|lt|each|pack|count|dozen|ea)$` —
anchored, and it does not understand `NxM` multi-pack formats. The pack-size suffix
is exactly the near-identical case the module was supposed to catch, and the scorer
cannot tell it apart. This one is **not** a projection bug: the archive carries no
`data.size` on any of the 144,676 records. The signal does not exist.

---

## Q4 — VERIFY THE HARD RULE: the rule holds, and it is pinned

**Enforcement points, exact locations:**

1. **Producer (the rule's origin)** — `src/matching/matcher.js:182-185`:
   ```js
   matchMethod: 'fuzzy_candidate',
   confidence: score,
   reviewState: 'candidate',   // ← line 184, hardcoded
   provenance: 'system',
   ```
   `findGtinMatches` and `findSourceIdMatches` hardcode `'confirmed'` at
   `matcher.js:82` and `matcher.js:120` respectively. The two states never mix.

2. **Persistence (cannot upgrade, cannot downgrade)** —
   `src/matching/orchestrator.js:76-79`:
   ```js
   if (existing.review_state === 'confirmed' && pair.review_state !== 'confirmed') {
     result.skipped++;
     continue;
   }
   ```
   Plus `orchestrator.js:65-68` (never overwrite `provenance: 'user'`). The #43
   decision is real and fires 3 times on this corpus.

3. **Read path returns them separately** — `src/server/handlers/public.js:292-293`:
   ```js
   matches   = allPairs.filter(p => p.review_state === 'confirmed').map(toPair);
   candidates = allPairs.filter(p => p.review_state === 'candidate').map(toPair);
   ```
   Two independent filters over one mapper, returned as two distinct response keys
   (`public.js:329-330`).

**Tests that WOULD FAIL if someone relaxed it — four independent pins:**

| test | assertion |
|---|---|
| `test/matching/matcher.test.js:185` | `assert.equal(candidates[0].reviewState, 'candidate')` — direct producer pin |
| `test/matching/orchestrator.test.js:109-123` | end-to-end: fuzzy persists `review_state='candidate'` in a real DB |
| `test/matching/orchestrator.test.js:152-176` | "never lets a fuzzy candidate downgrade an auto-confirmed pair (#43)" |
| `test/server/public-api.test.js:338-368` | "returns fuzzy candidates separately from confirmed matches" |
| `test/server/security.test.js:273-301` | "confirmed matches are returned and fuzzy candidates are excluded from matches" |

Change `matcher.js:184` to `'confirmed'` and the first test fails immediately.
**The rule is not unpinned.** That is the good news of this lane.

### Residual gap (medium, not high-damage)

The invariant is **JS-only, single-layer**. `src/sqlite/migrations/app/002_product_matching.sql:5-9`
CHECKs `match_method` and `review_state` **independently**, so
`match_method='fuzzy_candidate' AND review_state='confirmed'` is **legal SQL**, and
`src/sqlite/app-db.js:222` `createMatchPair()` passes `reviewState` straight through
with no validation. No test asserts the schema refuses the illegal combination.

This is medium rather than high only because no HTTP path calls `createMatchPair`
(F5) — which is itself a reason to fix it in the same change that adds a review UI.
A defence-in-depth trigger would make the rule survive a future refactor.

---

## Q5 — Verdict, argued from the numbers

**Answer: (b) blocked on a data precondition — with one sub-claim falsified outright.**

Not "delete it", and this lane does not recommend deletion. Reasons:

- **The blocker for `auto_source_id` is a one-line projection bug**, not a dead
  premise. `data.source.retailerProductId` exists on all 100,648 offer records. Bind
  it at `projection-repository.js:471` and a whole confirmed method comes alive. That
  is a wiring defect, and the repo's own rule is "root cause over workarounds."
- **The code is correct and fully tested** (Q7). Deleting 423 lines of green,
  well-reasoned code over a one-line binding bug is the wrong trade.
- **615 real confirmed pairs already exist** covering 1,230 products, never surfaced
  because `app.db` has 0 rows and the CLI has apparently never been run against the
  breadth DB. Cheap win available today.

But the premise the *product contract* rests on is wrong:

- **"The same item at 4 chains is a 3% case" is false.** At 4 retailers it is a **0%**
  case (0 of 37,104 names, 0 of 36,627 token signatures). At 2 retailers it is
  1.73–3.14%. The honest statement is: *cross-retailer identity is a ~3% two-retailer
  case, Woolworths↔Warehouse only, and a 0% four-retailer case.*
- The confirmed layer covers **2 of 4 retailers**. Foodstuffs (15,646 products) and
  freshchoice (3,559) — 50% of the corpus — cannot participate, because they carry no
  GTIN, no `source_id`, and no `size`.

**Recommended posture: keep the module, strike the contract claim, fix one line, and
stop tuning fuzzy until `size` exists in the archive.**

---

## Q6 — User-facing payoff, and whether the contract is reachable

`product_match_pairs` is empty, so **today the payoff is exactly zero.** But that is
not the whole picture; the reachable payoff is measurable and small:

- Best case with everything wired: **615 confirmed pairs across 1,230 products
  (3.21%)**, all Woolworths↔Warehouse. A product-detail page would show "same item
  elsewhere" for roughly 1 row in 31.
- `public/` has **zero** references to `reviewState`, `matches`, or `candidates`.
  The API returns them (`public.js:329-330`); the SPA ignores them entirely. So even
  the 615 are invisible today.
- The fuzzy side has no reachable payoff at all, by construction — see F5.

**AGENTS.md overclaims.** The "Known data traps" line — *"'The same item at 4 chains'
is a 3% case, not the norm"* — is contradicted by the corpus: 4 retailers is 0%, and
the 3% is a 2-retailer figure. The line should be corrected in the same change that
fixes `source_id`, or the next agent will build against a shape that does not exist.

---

## Q7 — Is the code correct and tested, or speculative-and-broken?

**Correct and tested. 423 lines, 80/80 tests passing, no rewrite cost.**

- Every decision point carries its rationale inline: the #77 GTIN-precedence note
  (`orchestrator.js:21-25`), the #43 no-downgrade note (`orchestrator.js:70-75`), the
  canonical-ordering evidence-hash note (`matcher.js:13-22`).
- Batching is deliberate and tested (`orchestrator-batching.test.js`); deferred
  per-brand-group preparation is deliberate (`matcher.js:150-152`).
- Idempotence, evidence-hash churn suppression, and user-provenance protection are
  all pinned by named tests.

So the cost here is **not** "rewrite it later." The cost is "a correct engine is
parked on a data precondition, and its output has never been measured or rendered."
That is a much cheaper problem than bad code — and it is why the verdict is
*blocked*, not *delete*.

---

## Findings, ranked by damage

| # | severity | finding | issue |
|---|---|---|---|
| **F1** | **HIGH** | `auto_source_id` permanently dead: `products.source_id` is 0/38,348 because `projection-repository.js:471` reads `data.source_id` while the archive writes `data.source.retailerProductId`. Second dead gate: `matcher.js:97` requires `paknsave`/`newworld`, neither in the corpus. 0 pairs, forever. | #1 |
| **F2** | **HIGH** | AGENTS.md overclaims: "the same item at 4 chains is a 3% case" — 4-retailer name overlap is **0%** (0/37,104 names, 0/36,627 token signatures). The 3% is a 2-retailer, Woolworths↔Warehouse-only figure. | #2 |
| **F3** | **MEDIUM-HIGH** | `products.size` is 0/38,348 and absent from all 144,676 archive records, so `QUANTITY_MATCH_BONUS` never fires and two different pack sizes score a perfect 1.0. Compounded by 292 oversized brand groups skipping 52.77% of the corpus. | #3 |
| **F4** | **MEDIUM** | The fuzzy pass is truncated by `FUZZY_BATCH_CAP=1000` (997 + 3 skipped = exactly 1,000). Uncapped it yields 33,348. Its output has therefore never been measured, and which 1,000 appear depends on brand-group `Map` order. No cross-retailer filter: 65.6% of shipped candidates are same-retailer. | #3 |
| **F5** | **MEDIUM** | The human-review half is unreachable: `acceptMatch`/`rejectMatch`/`deleteMatchPair` have **zero callers** outside the class and tests; `scripts/matching-cli.js` has no list/accept/reject mode despite `docs/execution-plan.md:235` documenting exactly that; `public/` never reads the fields. **And `npm run matching` (package.json:49) defaults to the live `data/app.db` with no `--dry-run`, so the documented default invocation writes 615 confirmed rows into the never-rebuild DB.** | — (3-issue cap) |
| **F6** | **LOW (good)** | Hard rule verified intact and pinned by 5 tests across 4 layers. Residual: the invariant is JS-only; the schema CHECK permits `fuzzy_candidate` + `confirmed` and `createMatchPair` does not validate. | — (3-issue cap) |

---

## Reproduction

```bash
T=/private/var/folders/71/2pg61l9d535gyhsjzvyj58kc0000gn/T/opencode/pilot09
mkdir -p $T && cp data/app.db $T/app-cli.db && cp data/prices-breadth.db $T/breadth-copy.db

# Q1 — 615 auto, 997 fuzzy. Writes only to the copies.
node scripts/matching-cli.js --prices-db $T/breadth-copy.db --app-db $T/app-cli.db --fuzzy

# Q2 — 3.21% GTIN ceiling
sqlite3 $T/breadth-copy.db "WITH g AS (SELECT retailer_id, gtin FROM products
  WHERE gtin NOT GLOB '*[^0-9]*' AND length(gtin) BETWEEN 8 AND 14)
  SELECT count(DISTINCT gtin) FROM g;"   # 18427 distinct, 615 shared by 2+ retailers

# Q2/Q3 — the empty columns
sqlite3 $T/breadth-copy.db "SELECT sum(size IS NOT NULL AND trim(size)<>''),
  sum(source_id IS NOT NULL AND trim(source_id)<>'') FROM products;"   # 0, 0

# Q4 — the hard rule
sed -n '182,186p' src/matching/matcher.js          # reviewState: 'candidate'
sed -n '76,79p'  src/matching/orchestrator.js      # no downgrade
sed -n '292,293p' src/server/handlers/public.js    # separate filters
node --test 'test/matching/*.test.js'              # 80 pass / 0 fail
```

Scratch analysis (outside the repo, not committed):
`$T/pilot09/analyze.mjs` (Q1–Q4 measurements), `$T/pilot09/sizes.mjs`,
`$T/pilot09/src.mjs` (archive key survey).
