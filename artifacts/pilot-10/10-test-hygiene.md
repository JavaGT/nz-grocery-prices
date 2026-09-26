# Pilot lane 10 — test hygiene and coverage truthfulness

Read-only audit. No source or test file was modified.
Suite: `npm test` → **1159 tests, 1158 pass, 1 fail**. The single failure is
`test/retailers/jsonld-superliquor.test.js:58` — inside the foreign uncommitted
WIP lane, not reportable. Treat as deterministic (see Q5 for one exception).

---

## Q1 — Tautology sweep

### 1.1 `test/frontend/format.test.js` — whole file is a copy, and the copy has already drifted

**This is the #112 shape at whole-file scale, and it is the worst instance in the repo.**

`rg -n "^import" test/frontend/format.test.js` returns exactly two lines —
`node:test` and `node:assert/strict`. **Zero imports from `public/`.**

| | source `public/utils/format.js` | test's private copy `format.test.js:4` |
|---|---|---|
| `formatCents` | `currencyFmt.format(cents/100)` where `currencyFmt = new Intl.NumberFormat('en-NZ',{style:'currency',currency:'NZD',minimumFractionDigits:2})` (`:1`, `:5-8`) | `'$' + (cents/100).toFixed(2)` (`:4-7`) |

The test's copy is **already wrong** — it does not use `Intl`, so it would not
catch a regression to a non-`en-NZ` locale or a lost `minimumFractionDigits`.

The five re-implemented symbols are `formatCents`, `formatDropPercent`,
`freshnessLevel`, `retailerColor`, `retailerLabel` (`test/frontend/format.test.js:4-43`),
asserted at `:47-62, :68-83, :94-124, :130-139`.

**Bug class that can no longer be caught: every real regression in the five
frontend formatters.** Concretely, the three source exports with **no test at
all** are `formatDate` (`format.js:10-13`), `formatShortDate` (`:15-18`), and
`formatRelativeTime` (`:20-31`). The last is the trap AGENTS.md names by hand —
*"Watch the 30-day formatter cliff. `formatRelativeTime` … returns `${days}d ago`
only under 30 days, then silently degrades to a bare `Jul 16, 2026`."* It is
the single load-bearing formatter in the Product identity section and it is
**uncovered**, because the file that appears to cover it imports nothing.

### 1.2 `test/frontend/api.test.js` — same shape, plus ceremonial asserts

Local `ApiError` (source `public/api.js:3-11`, `isAuthError = status === 401`)
and local `buildURL` (source `public/api.js:56-63`, prepends `BASE`) at
`test/frontend/api.test.js:4-21`; asserted at `:26-37`, `:43-57`. Zero imports
from `public/`. A regression in the real `buildURL`'s `BASE` prefix is green.

Note the repo **already has the right pattern**: `test/frontend/api-cache.test.js:8`
does `const { api } = await import('../../public/api.js')`, and six other frontend
tests import real `public/` modules. So these two files are the outliers, and
the fix is a one-line import change, not new infrastructure.

### 1.3 `test/domain/fingerprint-serializer.test.js:20` — "reference" shares the implementation

`assert.equal(fingerprint(value), referenceDigest(value))` where
`referenceDigest = sha256(JSON.stringify(stable(value)))` and **`stable` is
imported from the same source module** (`:4`, `src/archive-records.js:44-55`).
A regression inside `stable()` — dropping `undefined` keys, losing the
`localeCompare(key, "en")` collation pin, breaking memo-cache eviction — moves
**both sides** and the test stays green. The header comment (`:6-14`) claims the
file pins "undefined handling, key-order quirks, numeric forms"; it pins none
of them.

### 1.4 `test/sqlite/deal-materialization.test.js:60-94` — parity test consumes the params on both sides

`expectedSignals()` re-runs `calculateSales` / `calculateOngoingSales` with the
same `DEAL_SIGNAL_PARAMS` (`:65-67`, `:81-82`) *and* re-implements the
materializer's own filter (`if (dropPercent <= 0 && !sale.isAllTimeLow) continue`,
source `src/sqlite/deal-materialization.js:92-118`).
**Missed class:** any `src/analytics.js` semantic change makes both sides agree.
**This one is honestly disclosed and mitigated** — the file's own comment at
`:27-31` says so, and two independent anchors exist: literal expectations at
`:129-136` and the params pin at `:33-41`. Report as *documented partial
tautology*, not a hidden one. It is the correct shape for a parity test; flag it
only so nobody reads the file as proof `analytics.js` is correct.

### 1.5 `test/matching/matcher.test.js:56-64` and `fuzzy-preparation.test.js:63-66` — same hash function both sides

`matches[0].evidenceHash` compared against `evidenceHashForGtin(...)` /
`evidenceHashForFuzzy(...)` — the same functions the source calls
(`src/matching/matcher.js:41-58`, `:84`, `:186`). `fuzzy-preparation.test.js:73`
does `assert.deepEqual(prepared._tokens, tokenizeName('Anchor Milk'))` where the
source builds the field with that exact call (`matcher.js:136`).
**Missed class:** dropping `brand` or `size` from the fuzzy evidence inside
`hashPairEvidence` is invisible — the evidence hash is the dedup key for match
pairs, so a silent weakening there re-admits rejected candidates.

### 1.6 `test/retailers-nightly.test.js:257-261` — the constant is both filter and expected value

`assert.deepEqual(sleeps.filter(ms => ms === DEFAULT_REQUEST_GAP_MS), [DEFAULT_REQUEST_GAP_MS])`
with `DEFAULT_REQUEST_GAP_MS` imported from `retailers/_lib/http.js`.
**Missed class:** the actual pacing gap. The constant could become `0` or `1` and
this assertion still passes — it only proves *one* sleep happened, not that it
waited. This matters directly: AGENTS.md lesson 2026-09-14 records an unpaced
nightly sweep 429-ing 151/250 retailers. The only literal guard is
`test/retailers/http-pacing.test.js:68`, and that one is itself weak (see 1.7).

### 1.7 `test/breadth-helpers.test.js:33-34`, `test/retailers/http-pacing.test.js:68`

`assert.equal(DEFAULT_PILOT_BUDGET > 0, true)`,
`assert.equal(DEFAULT_REQUEST_GAP_MS > 0, true)`.
**Missed class:** the actual cap. A budget cut to 5, or a gap cut to 1ms, is
green. These assert the operators are in a plausible order of magnitude, not the
values.

### 1.8 `test/domain/fingerprint.test.js:61` — the same call twice

`assert.equal(fingerprint(observation), fingerprint(observation))`.
`() => "x"` satisfies it. **Missed class: everything.** Adjacent asserts at
`:74`/`:79` are weaker but legitimate — same function, genuinely different inputs,
i.e. an equivalence property rather than a tautology.

### 1.9 `test/archive-index.test.js:215`, `test/migrate-v1.test.js:427`

`assert.deepEqual(await reopened.stats(), await repository.stats())` — same
`stats()` both sides. **Missed class:** any `stats()` shaping regression.
Mitigated by the literal stats object at `archive-index.test.js:219-229`.

### 1.10 `test/freshchoice-breadth.test.js:344-346` — defaults compared to themselves

`assert.equal(opts.file, DEFAULT_FILE)` / `delayMs, DEFAULT_DELAY_MS` /
`budget, DEFAULT_PILOT_BUDGET`, with the constants imported from
`scripts/freshchoice-breadth.js:48-50`. **Missed class:** changing a default.
Low harm — real literal pins do exist at `:945-947`. These three lines are
redundant, not dangerous.

---

## Q2 — Are the AGENTS.md Hard Rules pinned by a test that would FAIL?

| Hard Rule | Pinned? | By which test |
|---|---|---|
| **Two-DB separation** — a rebuild that opens `app.db` is a critical bug | ✅ **PINNED** | `test/sqlite/rebuild.test.js:575` (*"refuses data/app.db as the output path without opening it"*, also asserts `existsSync(dbPath) === false`) and `:588` (refuses `APP_DB`-configured paths + any `app.db` suffix, case-insensitive). Plus `test/app/projection-selection.test.js:46` for the resolver side. Best-pinned rule in the repo. |
| **Never confirm fuzzy matches** (`candidate` ≠ confirmed) | ⚠️ **PARTIAL** | `test/matching/orchestrator.test.js:109-123` pins `runFuzzyCandidates` → `review_state === 'candidate'`; `:152` pins that a fuzzy candidate never downgrades an auto-confirmed pair. **Unpinned:** no test asserts the *closed set* of confirmable methods. `src/matching/matcher.js:80,118` hardcode `auto_gtin`/`auto_source_id` and `:223` uses `human_reviewed`, but nothing would fail if a new `fuzzy_v2` method self-confirmed at the persist layer. |
| **Async scrypt only, never `scryptSync`** | ❌ **NOT PINNED** | `rg -n scryptSync test/` → **zero hits**. `src/app/auth.js:113-115` correctly uses the callback form, and `test/app/auth.test.js` exercises register/verify — but only for *functional* correctness. Swap in `scryptSync` and every test stays green while the event loop blocks on a request path. A 3-line static-source guard would close it. |
| **Never discard `data.promotion`** (typed promotion record) | ❌ **NOT PINNED — and violated** | See §Q6.3. `src/sqlite/deal-materialization.js:72` reads `if (hasReduction && r.promotion_data)`. `test/server/query-observations.test.js:93` asserts `promotion` is *absent* for a no-promotion offer, but **no test asserts a present promotion survives the materializer**, and none covers a promotion with no price reduction. |
| **Deal signals pre-materialization reuses `src/analytics.js` with pinned params** | ✅ **PINNED** | `test/sqlite/deal-materialization.test.js:32-41` — `assert.deepEqual(DEAL_SIGNAL_PARAMS, {windowDays:90, freshWithinDays:7, baselineDays:90, minSamples:3, minDropPercent:0, pricePolicy:'public'})` plus `assert.equal(DEAL_SIGNALS_CALC_VERSION, '1')`. The comment at `:27-31` correctly notes the *parity* asserts alone would not catch param drift and that this literal is the real pin. Well done. |
| **`collector.env` gitignored, never commit secrets** | ⚠️ **NOT PINNED by test** (but structurally safe) | `rg -n "collector.env" test/` → no assertion. Protected by `.gitignore` + the 2026-09-14 secret rule, not by a test. Low risk; a `.gitignore` regression is caught by review, not by `npm test`. |
| **`npm run archive:local` / `npm run <retailer>` are NOT tests** | ✅ structural | No test invokes them. Several tests assert the *reverse* guard — `assertNotLiveArchive('data/prices.jsonl')` throws (`test/breadth-helpers.test.js:54`, `test/freshchoice-breadth.test.js:967`, `test/warehouse-breadth.test.js:750`, `test/foodstuffs-mobile-breadth.test.js:1344`, `test/import-observations.test.js:117`, `test/repository-repair.test.js:84`). Good. |
| **No FTS5** — search uses `LIKE` + `COLLATE NOCASE` | ⚠️ **PARTIAL** | `test/server/handler-sql-audit.test.js` audits handler SQL, but no test asserts the absence of an FTS5 virtual table. SQLite would throw on FTS5 use, so this is a loud failure, not a silent one. Acceptable. |
| **Warehouse adapter uses `curl` via `execFile`, never shell strings** | ✅ **PINNED** | `test/warehouse-breadth.test.js:591,611,639` — the `urlArg` literal asserts plus the no-shell-string claim. (See §Q3: the two `Array.isArray(capturedArgs)` asserts at `:591`/`:611` beside them are the ceremonial ones.) |
| **Never label `regularCents` "Shelf"** | ✅ **PINNED** | `test/server/public-api.test.js:485` asserts the exact response-key set `['cents','comparative','contextId','observedAt','offerKey','promotion']` under *"column audit: no source/promotion leakage"* (`:389`). A new `shelf` field would fail it. |

**Count of hard rules with NO test that would fail if violated: 2 outright**
(async scrypt, never-discard-promotion), **+1 partial** (fuzzy closed set),
**+1 unguarded** (gitignore).

---

## Q3 — Ceremonial asserts

| # | Location | Assert | What it really protects |
|---|---|---|---|
| C1 | `test/foodstuffs-mobile-breadth.test.js:666` | `assert.ok(true, "doneEmpty filtering applied at pending filter step")` | **Nothing.** Prefaced by three comment lines conceding it tests nothing. (Also in #112.) |
| C2 | `test/adapters/foodstuffs-mobile.test.js:36` | `assert.ok(client)` on a client just constructed at `:32-35` | **Nothing** — truthiness of a fresh object. (Also in #107.) |
| C3 | `test/frontend/api.test.js:62-77` | `assert.equal(c1.signal.aborted, false)` ×2 on a `new AbortController()` the test itself made (`:66,69,72,74`); plus `:76 controllers.delete(key)` | **Nothing.** Tests the JS AbortController. The real behaviour is `public/api.js:70-73`'s inflight dedup — **the #13-class bug (no dedup at all) is entirely uncaught.** |
| C4 | `test/frontend/api.test.js:81-87` | `assert.equal(fired, true)` after `target.dispatchEvent(new CustomEvent('auth:required'))` | **Nothing.** Tests `EventTarget`. The real path is `public/api.js:92` `window.dispatchEvent(...)`; deleting that line leaves the test green. |
| C5 | `test/frontend/api.test.js:26-37` | `assert.equal(err.isAuthError, true)` on the test's *own* `ApiError` copy whose line 10 is `this.isAuthError = status === 401` | **Nothing** (same root as 1.2). |
| C6 | `test/warehouse-breadth.test.js:591` and `:611` | `assert.ok(Array.isArray(capturedArgs))` where `const capturedArgs = []` is built by the test at `:582-584` / `:599-601` | **Nothing.** An array literal is always an array. The real anti-shell-injection claim *is* covered by the `urlArg` literal asserts at `:594`/`:610` and `:639`. |

**Every assert C1–C6 is provably unfalsifiable.** C3 and C4 are the concerning
pair: they sit in a file whose name promises API-dedup coverage, and a reviewer
skimming it would reasonably believe `#13` is covered.

---

## Q4 — Deliberation comments (thinking, not explanation)

| # | Location | Comment |
|---|---|---|
| D1 | `test/adapters/foodstuffs-mobile.test.js:59-63` | `// Actually just verify the constructor doesn't throw and the URL is sane` / `// by making a request that goes through the origin` — records the author abandoning the assertion, then the test keeps the shadowed `calls`/`fetch` pair from the previous test. (Also in #107.) |
| D2 | `test/foodstuffs-mobile-breadth.test.js:660-665` | `// We don't assert page2Fetched=true/false since it depends on concurrency timing.` / `// (In a real scenario with many categories, the filter would prevent re-scheduling.)` — three lines of self-talk immediately before `assert.ok(true)`. |
| D3 | `test/foodstuffs-mobile-breadth.test.js:553` | `// Import the summary logic used in runCollection` — a comment asserting an import that does not happen (the block at `:556-569` inlines a copy). Actively misleading. (Also in #112.) |
| D4 | `test/adapters/foodstuffs-mobile.test.js:49-50` | `// No public accessor for apiOrigin, but the constructor strips` / `// via .replace(/\/+$/, "")` — restating a private implementation detail; brittle prose that will rot the moment the regex changes. |

Pattern note: all four are in the two Foodstuffs files, consistent with #107's
"clean when next touching this file" framing. D3 is the sharpest — it is a
comment that *claims* a stronger test than the file contains.

---

## Q5 — Flakiness

### Full suite
`npm test` → `tests 1159 · pass 1158 · fail 1 · duration 4206ms`. The one failure
is `test/retailers/jsonld-superliquor.test.js:58`, in the **foreign uncommitted
WIP lane** — out of scope per the lane brief.

### #123 — **CONFIRMED, and worse than reported**

`for i in $(seq 1 25); do node --test test/server/query-observations.test.js; done`
→ **PASS=23 FAIL=2 (~8% flake rate in isolation).** Not 3/3 as previously
observed. Observed failure:

```
+ '2026-09-23T22:10:59.078Z'
- '2026-09-23T22:10:59.079Z'
```

**The window, precisely.** `test/server/query-observations.test.js:97-102` asserts
two rows share an `observedAt` ISO string. Both rows are seeded through
`offerRec(...)` in `before()`, but the seeding path calls `Date.now()` **once per
row** (`:47` is the captured `const toMs = Date.now();` inside `queryWindow()`;
the fixture timestamps come from separate wall-clock reads at seed time). The
assert then only holds if both seeds landed in the same millisecond.

So the pass condition is: *the two `Date.now()` calls inside `before()` are
< 1ms apart.* That is a real hardware-coalescing race, not a load-dependent one —
which is why it reproduces on an idle machine and why 20/20 passing proves
nothing. Under full-suite load the window widens to near-certainty, which is how
it was caught originally.

**Decision question the ticket asks:** is it worth fixing? Yes, cheaply — capture
one `const T = Date.now()` at the top of `before()` and derive both seeds from
it. That converts a coin-flip into a deterministic assertion about the query's
ISO formatting, which is what the test was written to check.

---

## Q6 — Coverage truth of the new code

### 6.1 `test/app/projection-selection.test.js` — GOOD, this is the right shape

It **imports the real function** (`:6` `import { resolveProjectionPath } from '../../src/app/server.js'`),
and the source comment at `src/app/server.js:235-236` says it was exported
specifically to make that possible. The test file's own comment (`:12-14`) names
the #112 anti-pattern it is avoiding. **This is the model the other frontend
tests should follow.** 5 tests, all meaningful, no ceremonial asserts.

### 6.2 The wiring is NOT pinned — the highest-risk gap in the code that just landed

**`createAppServer()` has zero test coverage.** `rg -n createAppServer test/` →
**no hits**; the only references are `src/app/server.js:244` (definition), `:328`
(the `main()` call) and the `:352` export.

The 5 new tests pin `resolveProjectionPath` *in isolation*. Nothing pins that
`createAppServer` **uses** it. Change `src/app/server.js:252` from

```js
const pricesDbPath = resolveProjectionPath();
```
to
```js
const pricesDbPath = join(DATA_DIR, 'prices.db');
```

and **all 5 tests stay green** while the app silently reverts to
`/api/deals` → 0 rows and the empty "No current deals" page. That is precisely
the failure the commit (`5de348b`, *"Effect: /api/deals returns 7,517 deals (was
0)"*) set out to fix, and it is one deleted call away with no test objecting.

Compounding it: `test/server/server-helpers.js:29` builds its own fixture DB at
`join(d, 'prices.db')` in a temp dir and injects it — so the entire server/API
suite (~55 `productRec` fixtures in `test/server/public-api.test.js`) exercises
the **old** path shape and never goes through `resolveProjectionPath` at all.

AGENTS.md itself draws this distinction: *"If the app is still showing zero deals,
that is a **wiring** problem, not a data problem."* The test pins the unit; the
wiring is the bug class, and it is unpinned.

### 6.3 `data.promotion` is discarded without a price reduction — hard-rule violation

`src/sqlite/deal-materialization.js:47-48, 72`:

```js
const isAdvertisedDeal = r.price_promo_cents != null && r.price_promo_cents < r.price_regular_cents;
const isMemberDeal     = r.price_member_cents != null && r.price_member_cents < r.price_regular_cents;
const hasReduction     = isAdvertisedDeal || isMemberDeal;
...
if (hasReduction && r.promotion_data) observation.promotion = JSON.parse(r.promotion_data);
```

The **write** side is correct and unconditional (`src/sqlite/projection-repository.js:530`
`data.promotion ? JSON.stringify(data.promotion) : null`), and the public handler
reads it unconditionally (`src/server/handlers/public.js:366`). The **materializer**
is the outlier.

**What breaks:** AGENTS.md's price model is explicit that a typed promotion is
*"the retailer's own claim"* and that `promotion.type` must be quoted **verbatim**,
including **`MULTIBUY`** with its `threshold`. A multibuy deal — or any `SPECIAL`
where `promoCents >= regularCents` — has `hasReduction === false`, so its
promotion is silently dropped, the `MULTIBUY`/`threshold` display fields vanish,
and `src/analytics.js:29` / `:232` then evaluate `promotionIsActive` against an
observation that no longer has a promotion. That is exactly the
"re-deriving a discount by subtraction throws the claim away" failure the rule
was written to forbid — reintroduced one layer down, via a `hasReduction` gate.

**No test would catch this.** `test/sqlite/deal-materialization.test.js`'s fixtures
(`:45-57`) contain **no `memberCents` and no reduction-free promotion**;
`test/server/query-observations.test.js:93` only asserts promotion is *absent*.

### 6.4 The member-price path is half-covered

| Layer | Coverage |
|---|---|
| `selectEffectivePrice()` in `src/analytics.js:26` | ✅ **PINNED** — `test/analytics.test.js:331` (*"member cents are excluded under the default public policy"*) and `:341` (*"member cents apply under the member policy"*, asserts `kind === "member"`, `cents === 500`). Good. |
| Member path in the **materializer** | ❌ **NOT PINNED** — `DEAL_SIGNAL_PARAMS.pricePolicy` is pinned to `'public'` (`test/sqlite/deal-materialization.test.js:37`), and **no materializer fixture has `memberCents` at all**. So the 2,913 `memberOnly: true` grocery offers in the live corpus travel a completely untested code path. |

### 6.5 `comparative` unit-price column and its garbage

`src/sqlite/projection-repository.js:529` writes `price.comparative` whole;
`projection-repository.js:609-610` and `src/server/handlers/public.js:321,365`
parse it back. Round-trip **is** pinned
(`test/server/query-observations.test.js:86` — `assert.deepEqual(eggs.price.comparative, {type:'was', price:900})`),
and the optional-absence contract too (`:88-90`).

**Unpinned:** AGENTS.md's known data traps — *"**6,160 `comparative.display`
values are garbage** (`"$0.00 / null"`)"* and *"Never sort on unit price without
dropping the garbage and pinning the unrankable rows below."* `rg -n "unrankable|0\.00" test/`
→ **zero hits**. `comparative.measure` is written by only one adapter
(`src/adapters/woolworths.js:119`) and is never asserted anywhere in `test/`. If
the unit-price sort key ships, nothing catches the garbage rows.

### 6.6 Coverage-gap list, ranked by risk

| # | Gap | Risk | Why |
|---|---|---|---|
| G1 | `createAppServer()` never tested — the breadth-DB **wiring** is unpinned (§6.2) | **CRITICAL** | One-line revert restores 0 deals with 5/5 tests green. Guards the exact regression the latest commit fixed. |
| G2 | `deal-materialization.js:72` drops `promotion_data` without `hasReduction`; no test asserts a promotion survives (§6.3) | **HIGH** | Violates a Hard Rule; silently destroys `MULTIBUY`/`threshold` claims on the live corpus. |
| G3 | `formatRelativeTime`'s 30-day cliff + `formatDate`/`formatShortDate` have **no** test; the file that looks like coverage imports nothing (§1.1) | **HIGH** | AGENTS.md names this cliff as a named trap. Currently zero coverage wearing a coverage costume. |
| G4 | `public/api.js` inflight dedup + `auth:required` dispatch effectively untested (C3, C4) | **MED-HIGH** | #13-class regression (dedup silently removed) is green. |
| G5 | `memberCents` never exercised through the materializer (§6.4) | **MEDIUM** | 2,913 live offers on an untested path. |
| G6 | `comparative` garbage (`"$0.00 / null"`, 6,160 rows) + `measure` unasserted (§6.5) | **MEDIUM** | Sorting on unit price will surface garbage; no test objects. |
| G7 | Closed set of confirmable match methods unpinned (§Q2) | **LOW-MED** | A new self-confirming method would be green. |
| G8 | `scryptSync` absence unpinned (§Q2) | **LOW** | Only breaks under load, but the failure mode is an event-loop stall. |
| G9 | Pacing gap / pilot budget assert only `> 0` (§1.6, §1.7) | **LOW** | Values can collapse and stay green. |

---

## Q7 — Would any test fail against the live breadth DB but pass against the old `prices.db`?

**No — and that is the finding, not a reassurance.**

`rg -n "prices-breadth" test/` returns hits in **exactly one file**:
`test/app/projection-selection.test.js`, and every one of them is a
`mkdtempSync` empty file created by the test's own `dataDirWith()` helper
(`:16-20`). **Not one test opens `data/prices-breadth.db` or `data/prices.db`.**
Every DB fixture in the suite is a temp dir: `test/server/server-helpers.js:29`,
`test/sqlite/deal-materialization.test.js:110,149`, `test/repository-repair.test.js:46`.
The suite is fully hermetic.

**The consequence is the real coverage truth of this lane:** the 4.3x scale change
is **invisible to `npm test`**. The largest fixture in the entire suite is
~55 `productRec` calls in `test/server/public-api.test.js`; most use 3-4. The
breadth projection holds 38,348 distinct products and 100,648 offers. Every
test therefore asserts behaviour that is *consistent with* the breadth DB but
proves nothing about it.

Specifically untested at live scale — the properties AGENTS.md measured:

- **65.4% of products have >1 observation (max depth 8)**. No fixture anywhere
  exceeds ~5 observations, so the multi-observation history path (18-day median
  span) is only ever exercised at toy depth. A depth-8 ordering or windowing bug
  cannot surface.
- **40.8% image coverage (15,646 products)** — the Market surface's image path is
  never asserted against a realistic missing/present mix.
- **The 6,160 garbage `comparative.display` values** (G6) — invisible to a
  hermetic suite by construction.
- **Per-retailer windows differ** (FreshChoice ends 09-23, Woolworths starts
  09-02). AGENTS.md warns: *"Never present the union as if it were one window."*
  No test has two retailers with disjoint windows.
- **`DEAL_SIGNAL_PARAMS.freshWithinDays: 7` against a live 27 Aug – 26 Sep span** —
  the parameter is pinned as a *literal*, but no test proves it behaves correctly
  on a window that straddles the boundary. The July archive materialised 0 rows
  *correctly*; the breadth archive materialises 11,645. Both are consistent with
  the pinned params, and no test distinguishes them.

**The cheapest fix that closes most of this:** one opt-in integration test,
gated on `existsSync('data/prices-breadth.db')`, that runs a handful of
assertions against the real projection — distinct product count > 0,
`deal_signals` non-empty, `promotion_data` non-null where `price_member_cents`
is set, and no `"$0.00 / null"` in `comparative.display`. Gated so it skips
rather than fails in CI and in the hermetic temp-dir world. That single test
would have caught G2, G5 and G6 on the first run.

---

## Existing tickets — independent verification

| Ticket | Verdict | Evidence |
|---|---|---|
| **#112** runCollection health predicate tautology | ✅ **STILL TRUE** | `test/foodstuffs-mobile-breadth.test.js:536-573` still inlines `summaryStores.some(s => s.budgetExhausted \|\| s.error \|\| s.incompleteCoverage) \|\| manifestPersistFailures > 0` and asserts `unhealthy === true` on the copy; `runCollection` is never called. Vacuous `assert.ok(true)` still at `:666`. Mitigation noted in the ticket (`:1288-1468` do go through `runCollection`) is also still present. **New siblings found** — §1.1/§1.2 are the same shape at whole-file scale. |
| **#107** ceremonial asserts + deliberation comments | ✅ **STILL TRUE** | `assert.ok(client)` at `test/adapters/foodstuffs-mobile.test.js:36` unchanged; `// Actually just verify…` at `:59-63`; shadowed `calls`/`fetch` pair still there. |
| **#106** pins `String(undefined)` token artifact | ✅ **STILL TRUE** | `test/server/deals-cache.test.js:236` `assert.match(plain.token, /^\*\|undefined\|/)` — asserts the `String(undefined)` artifact of an absent `dbSignature`, exactly as described. Cosmetic-brittle, cheap to fix. |
| **#123** query-observations ms-tick flake | ✅ **STILL TRUE — REPRODUCED, 2/25** | See §Q5. The ticket says "passes 3/3 in isolation"; in fact **2 of 25 runs failed on an idle machine**, so the window is real-time coalescing, not suite load. Ticket understates the rate. |
| **#115** unowned `"zero valid observations"` contract | ⚠️ **STILL TRUE, and it is itself a tautology** | Producer `retailers/_lib/runner.js:106`; consumer `scripts/retailers-nightly.js:242`. The test `test/retailers-nightly.test.js:346` asserts the mapping — but it **hardcodes its own copy of the message string** and does not import it from `runner.js` (which exports only `parseArgs` and `runCollect`, no message constant). So if `runner.js:106` is reworded, the test stays green and the nightly silently misclassifies an empty collection as a hard failure. This is the §1 pattern in a new place, and it makes #115 slightly *more* urgent than filed. |
