# Pilot lane 03 — correctness of the price model and its materialisation

**Lane:** 03 · **Lens:** does the price model tell the truth?
**Read-only audit.** No source file was modified. All queries against the live
projection `data/prices-breadth.db` (11,645 signals, 144,676 offer revisions,
archive span `2026-08-27 06:07` → `2026-09-26 14:30` = **30.3 days**).

The product's claim is *"the price's own record, checked against the retailer's
own claim"* (AGENTS.md:30-33). That claim has two halves — a **record verdict**
and a **retailer's claim** — and the contract (AGENTS.md:86-102) requires them to
be **three separate figures, never conflated**. The materialisation collapses
them into **one** integer (`drop_percent`) and **one** "was" slot
(`reference_cents`). Everything below follows from that collapse.

---

## Findings, ranked by damage

### F1 — CRITICAL: `reference_cents` is a *computed 90-day mean* that the API names `regular` and the UI renders as the struck-through "was" price. 1,856 signals assert a discount that does not exist.

**The chain, end to end:**

| # | Location | What it does |
|---|---|---|
| 1 | `src/sqlite/deal-materialization.js:108` | `reference_cents: sale.baseline?.averageCents` — for `all_time_low` / `history_drop` this is the **arithmetic mean of the lowest price observed on each of the previous 90 days**. No retailer ever quoted it. |
| 2 | `src/sqlite/deal-materialization.js:127` | For `advertised_only` the *same column* is `sale.regularCents` — the retailer's own figure. **One column, two incompatible meanings.** |
| 3 | `src/server/handlers/public.js:513` | `cents: { regular: r.reference_cents, current: r.current_cents }` — the computed mean is *named* `regular`. |
| 4 | `public/views/deals.js:15` | `regularCents: deal.cents.regular` |
| 5 | `public/components/card.js:60-62` | renders it struck-through in the `pc-was` slot — the visual grammar of a retailer's was-price. |

**How often the "regular" figure is not the retailer's regular price:**

```sql
-- 86–99.9% of history-backed signals
SELECT ds.signal_kind, COUNT(*) n,
       SUM(ds.reference_cents = ro.price_regular_cents)  same_as_regular,
       SUM(ds.reference_cents <> ro.price_regular_cents) differs,
       SUM(ds.reference_cents <  ro.price_regular_cents) baseline_below_regular,
       SUM(ds.reference_cents >  ro.price_regular_cents) baseline_above_regular
FROM deal_signals ds
JOIN offer_revisions ro ON ro.product_id=ds.product_id AND ro.context_id=ds.context_id
                      AND ro.observed_at=ds.calculated_at
WHERE ds.signal_kind IN ('all_time_low','history_drop') GROUP BY ds.signal_kind;
```
→ `all_time_low` **1,266 / 1,468 differ (86.2%)**; `history_drop` **4,510 / 4,516 differ (99.9%)**. In 1,857 rows the "was" figure is *above* the retailer's own regular (overstates the saving); in 3,919 it is *below* (understates it). Worst divergence 18.9%.

**The lie that reaches the reader — a price *cut* rendered as a *discount*:**

```sql
-- rows where the current price is AT OR ABOVE the retailer's own regularCents
-- and no promotion below regular exists -> there is no discount to report
SELECT ds.signal_kind, COUNT(*) n, ROUND(AVG(ds.drop_percent),1) avg_drop,
       ROUND(MAX(ds.drop_percent),1) max_drop
FROM deal_signals ds
JOIN offer_revisions ro ON ro.product_id=ds.product_id AND ro.context_id=ds.context_id
                      AND ro.observed_at=ds.calculated_at
WHERE ds.current_cents >= ro.price_regular_cents GROUP BY ds.signal_kind;
```
→ **1,856 rows (15.9% of all signals): 298 `all_time_low` (avg 24.7%, max **50.1%**) + 1,558 `history_drop` (avg 10.5%, max 43.6%).** In every one of them `no_promo_below_regular` is the total — the retailer is charging its own regular price, or more.

Worked example (`Guarana Energy Drink 500ml`, newworld):

| field | value | source |
|---|---|---|
| `reference_cents` shown as **"was"** | **399** | 90-day mean (the *old* price) |
| `regular_cents` (what the retailer actually charges) | **199** | `offer_revisions` |
| `promo_cents` | 199 | — |
| `current_cents` | 199 | — |
| `drop_percent` | **50.13** | re-derived from the mean |
| `savingsText` | **"50% off"** | `public.js:511` |

The card renders `$1.99` struck-through-through `$1.99` and **−50%**. The retailer
is not discounting anything. The drop is real (a permanent price cut is useful
information) but the app has exactly one magnitude field and one label, so it
**must** call a price cut a discount. That is the three-figure rule violated at
the schema level.

**Rule already broken:** AGENTS.md:245 — *"**Never label `regularCents` "Shelf".**
It moves within a single month for 27.6% of grocery products; it is not a stable
reference price."* Here we do strictly worse than label it "Shelf": we present a
number that **is not any price the retailer quoted**, in that slot, on 86–99.9%
of rows. (`public/components/card.js:75` and `detail-dialog.js:33` still carry
the literal `'Shelf price'` label for `priceKind: 'regular'`.)

**Scope:** `reference_cents` is the "was" figure of every Ledger deal row. This
is the single highest-damage defect in the price model.

---

### F2 — CRITICAL: `data.promotion` is discarded at materialisation, and 4,563 rows show a re-derived number where the retailer's verbatim claim was available.

**Trace, archive record → `deal_signals` row:**

| stage | location | promotion survives? |
|---|---|---|
| archive record | `data/breadth-*.jsonl` | ✅ `data.promotion` = `{id, type, memberOnly, saveCents, savePercent, imageUrl, threshold?}` |
| projection | `offer_revisions.promotion_data` | ✅ **43,505 rows** (40,290 `SPECIAL` · 2,913 `MEMBER_PRICE` · 302 `MULTIBUY`) |
| observation feed | `deal-materialization.js:72` | ✅ parsed — **but only** `if (hasReduction && r.promotion_data)`, and only the *existence* matters downstream |
| analytics | `analytics.js:241-243` | ❌ **re-derived**: `savePercent = (regularCents - current.cents)/regularCents`, with `observation.promotion?.savePercent` used only as a *fallback* when the arithmetic yields nothing |
| `deal_signals` row | schema | ❌ **no promotion column at all** — `type`, `saveCents`, `savePercent`, `memberOnly`, and the `MULTIBUY` `threshold` are all dropped |
| API | `public.js:504-513` | ❌ only `kind`, `dropPercent`, `referenceCents`, `currentCents` |

**What is lost, measured:**

```sql
-- advertised_only rows: the app's number vs the retailer's own claim
SELECT COUNT(*) rows_with_claim,
       SUM(ABS(ds.drop_percent - json_extract(ro.promotion_data,'$.savePercent')) <= 0.01) agrees,
       SUM(ABS(ds.drop_percent - json_extract(ro.promotion_data,'$.savePercent')) >  0.01) differs,
       ROUND(MAX(ABS(ds.drop_percent - json_extract(ro.promotion_data,'$.savePercent'))),2) worst_gap
FROM deal_signals ds
JOIN offer_revisions ro ON ro.product_id=ds.product_id AND ro.context_id=ds.context_id
                      AND ro.observed_at=ds.calculated_at
WHERE ds.signal_kind='advertised_only'
  AND json_extract(ro.promotion_data,'$.savePercent') IS NOT NULL;
```
→ **5,661 rows carry a claim. 1,098 agree. 4,563 (80.6%) differ. Worst gap 19.97 points.**

The worst cases are a genuine **upstream Woolworths defect** the app silently
overrides — and never surfaces:

```json
{"id":"woolworths:6064488:2400","type":"SPECIAL","memberOnly":false,"saveCents":599,"savePercent":0}
```
regular 2999 → promo 2400. The retailer states **0%**; the arithmetic says
**19.97%**. The app shows 19.97% and says nothing.

```sql
-- advertised_only rows where the retailer's claim is <= 0 but a saving is shown
SELECT COUNT(*) n, ROUND(AVG(ds.drop_percent),1) avg_computed FROM deal_signals ds
JOIN offer_revisions ro ON ... WHERE ds.signal_kind='advertised_only'
  AND COALESCE(json_extract(ro.promotion_data,'$.savePercent'),0) <= 0;
```
→ **2,169 rows** where the retailer claims no saving, rendered as a saving of
**13.2% on average**. Whether the retailer or the arithmetic is right is exactly
the question the product exists to answer — and the schema has **no column to
answer it in**.

**Type loss, measured on signals:**

```sql
SELECT ds.signal_kind, COALESCE(json_extract(ro.promotion_data,'$.type'),'none') ptype, COUNT(*)
FROM deal_signals ds JOIN offer_revisions ro ON ro.product_id=ds.product_id
  AND ro.context_id=ds.context_id AND ro.observed_at=ds.calculated_at GROUP BY 1,2;
```
→ `advertised_only`: 5,656 `SPECIAL` + **5 `MULTIBUY`**; `all_time_low`: 1,461
`SPECIAL` + 7 none; `history_drop`: 4,469 `SPECIAL` + 7 `MEMBER_PRICE` + 40 none.
A "buy 2 for $10" reaches the reader as a single-unit "−N% off" with the
threshold discarded. The contract (AGENTS.md:98-100) says quote `promotion.type`
and `promotion.savePercent` **verbatim**; today the type is never shown and the
percent is re-derived, not quoted.

---

### F3 — HIGH: `all_time_low` is asserted from a 30-day record; 75.4% of the rows sit at the exact `minSamples: 3` floor; and the row's own evidence is computed then thrown away.

**Observation counts behind every `all_time_low` signal** (offer revisions with
`observed_at <= calculated_at`, i.e. baseline samples + the current one):

```sql
WITH s AS (SELECT ds.*, (SELECT COUNT(*) FROM offer_revisions o
       WHERE o.product_id=ds.product_id AND o.context_id=ds.context_id
         AND o.observed_at<=ds.calculated_at) obs
     FROM deal_signals ds WHERE ds.signal_kind='all_time_low')
SELECT obs, COUNT(*) n, ROUND(AVG((last_obs-first_obs)/86400000.0),1) avg_span_days,
       ROUND(AVG(drop_percent),1) avg_drop FROM s GROUP BY obs;
```

| obs | baseline samples | n | share | avg span | avg drop |
|---|---|---|---|---|---|
| 4 | **3 (the floor)** | **1,106** | **75.4%** | 18.8 d | 24.6% |
| 5 | 4 | 355 | 24.2% | 24.0 d | 25.6% |
| 6 | 5 | 6 | 0.4% | 23.5 d | 26.3% |
| 8 | 7 | 1 | 0.1% | 27.4 d | 48.1% |

Three-quarters of the "all-time low" verdicts in the product rest on **exactly
three prior observations spanning ~19 days**.

**"All-time" is unfalsifiable with this archive, at any gate.**

```sql
SELECT datetime(MIN(observed_at)/1000,'unixepoch'), datetime(MAX(observed_at)/1000,'unixepoch'),
       ROUND((MAX(observed_at)-MIN(observed_at))/86400000.0,1) FROM offer_revisions;
-- 2026-08-27 06:07:36 | 2026-09-26 14:30:02 | 30.3 days
SELECT COUNT(*) total_atl,
       SUM(EXISTS(SELECT 1 FROM offer_revisions o WHERE o.product_id=ds.product_id
                  AND o.context_id=ds.context_id
                  AND o.observed_at < ds.calculated_at - 90*86400000)) has_older_than_90d
FROM deal_signals ds WHERE ds.signal_kind='all_time_low';
-- 1468 | 0
```
`previousLowCents` (`analytics.js:145,153-155`) is the running min over every
previous observation **inside the 90-day query window** — and **0 of 1,468** rows
have any observation older than `calculated_at − 90d`, because the entire corpus
is 30.3 days long. So "all-time low" means, in every case, *"lower than anything
we happened to see in the ≤30 days we have been watching."* That is a real and
useful verdict — it is just not the one the label claims.

**Is raising the gate analytics-layer work?** Two separable parts:

- **The constant — yes, trivially.** `minSamples` is a plain parameter
  (`analytics.js:109,157`; the constant is `deal-materialization.js:19`, pinned
  by the literal at `test/sqlite/deal-materialization.test.js:33-40`). From the
  table above: `minSamples: 4` cuts `all_time_low` 1,468 → **362 (−75.3%)**;
  `minSamples: 5` → **7**. One-line change + test literal + a calc-version bump.
  Note `history_drop` uses the *same* gate and is mostly unaffected —
  2,981 / 1,518 / 17 at 4/5/6 obs — so a shared gate is doing two unrelated jobs.
  **A per-kind gate is the correct shape:** a 3-sample *mean* is a legitimate
  history comparison; a 3-sample *superlative over the whole record* is not.
- **The label — no, it is not constant work.** "All-time" cannot be earned from a
  30-day archive at any `minSamples`. Either rename the kind (`window_low`) or
  qualify it with the observed span. That needs analytics + schema + contract
  agreement, not a parameter tweak.

**The row's own evidence is computed and discarded.** `sale.baseline.sampleCount`
is produced at `analytics.js:177` and exported as `baselineSampleCount` in the
agent feed (`analytics.js:325`) — then dropped by the materialiser. The stored
`deal_signals.min_samples` holds the **gate constant**, not the row's own count:

```sql
SELECT min_samples, price_policy, baseline_window_days, calc_version, COUNT(*)
FROM deal_signals GROUP BY 1,2,3,4;
-- 3 | public | 90 | 1 | 11645
```
And the handler never reads it — `test/server/handler-sql-audit.test.js:52-60`
asserts `calc_version`, `baseline_window_days`, `min_samples`, `context_id` are
**not** selected. So no deal row carries its own observation count, span, or
`previousLowCents`. The Watchtower contract (AGENTS.md:41-46, "observation
count, time span, and a verdict") **cannot be satisfied from the deal layer**; the
client must recompute the series. Related: `public.js:511` renders
`dropPercent > 0 ? "${n}% off" : "All-time low"` — but **all 1,468** `all_time_low`
rows have `drop_percent > 0` (min > 0), so the honest verdict is never surfaced
on any row; every one of them renders as a percentage.

---

### F4 — MEDIUM: the whole deal layer is `price_policy: 'public'`, so **0 of 2,913** member-only offers ever produce a signal.

```sql
SELECT min_samples, price_policy, COUNT(*) FROM deal_signals GROUP BY 1,2;
-- 3 | public | 11645
```

**Trace `selectEffectivePrice` (`analytics.js:26-49`):** the `member` candidate
is guarded by `pricePolicy === "member"` (line 41-42). With `'public'`,
`memberCents` is **never** a candidate. Consequences, each measured:

- `calculateOngoingSales` gates on
  `price.promoCents !== undefined || (pricePolicy === "member" && memberCents !== undefined)`
  (`analytics.js:234-235`) → a member-only offer fails the gate and is skipped.
- `queryDealObservations` sets `isOnSpecial: hasReduction` and attaches
  `promotion` for member deals (`deal-materialization.js:46-47,72`), but nothing
  downstream can use it under a public policy.

```sql
WITH m AS (SELECT product_id, context_id, observed_at FROM offer_revisions
           WHERE price_member_cents IS NOT NULL)
SELECT COUNT(*) member_offer_observations,
       SUM(EXISTS(SELECT 1 FROM deal_signals ds WHERE ds.product_id=m.product_id
                  AND ds.context_id=m.context_id AND ds.calculated_at=m.observed_at)) has_signal
FROM m;
-- 2913 | 7
```
→ **2,906 of 2,913 (99.8%) produce nothing.** All 2,913 are `memberOnly: true`
with no promo below regular (`SELECT COUNT(*) … WHERE price_member_cents <
price_regular_cents AND NOT (promo below regular)` → **2,913**). The 7 that do
appear are `history_drop` rows whose drop came from a *regular-price move*, not
from the member price.

**Should a member price produce a signal?** Under a *public* policy, no — the
public price is what the public pays, and the policy is explicit in the stored
row. So this is **not a bug in the public view**; it is a **missing capability**.
The consequence for a Woolworths/FreshChoice member is concrete: the deal layer
is the only place a price is judged, and it is hard-wired to the one entitlement
they do not hold. There is no path to "is this a good deal *for me*" — no query
parameter, no second materialisation, no `price_policy` other than `'public'`
(2,913 member offers / 2,732 products / 0 signals). AGENTS.md:92-97 explicitly
names `DEAL_SIGNAL_PARAMS.pricePolicy` and `selectEffectivePrice()` as the
mechanism to *extend* for the pay-price figure. The extension point exists and
is unused.

---

### F5 — MEDIUM: the parity test is a genuine insert-path round-trip, but the decision rules it claims to pin are pinned by one assertion each — and the calc-version bump is convention-only.

**Is it real?** Partly. After `931e0d3` the `DEAL_SIGNAL_PARAMS` literal assert
(`test/sqlite/deal-materialization.test.js:32-42`) is a **genuine independent
pin** — change the constant and the test fails. #139's "self-referential pin"
complaint is **resolved for parameter drift**.

**What remains self-referential.** `expectedSignals` (test:60-94) is a verbatim
re-implementation of `materializeDealSignals`'s two loops
(`deal-materialization.js:92-132`) using the **same** `calculateSales` /
`calculateOngoingSales`, the **same** two filters
(`dropPercent <= 0 && !isAllTimeLow` → skip; `savePercent <= 0` → skip) and the
**same** field mapping. It can only detect a divergence in the INSERT path
(`projection-repository.js:353-364`) — never a wrong decision inside the shaping,
because both sides call the same function. That is exactly what the honest
header (test:1-9) now says, so I record it as **disclosed, not hidden**.

**Real residual gap:** the test's *name* promises "changing them requires a
calc-version bump" but nothing asserts the coupling. test:29-31 states it in a
comment; test:41 pins the version to the literal `'1'` independently. A commit
that changes `DEAL_SIGNAL_PARAMS` **and** the test literal, without bumping
`DEAL_SIGNALS_CALC_VERSION`, passes all three tests:

```
$ node --test test/sqlite/deal-materialization.test.js
✔ DEAL_SIGNAL_PARAMS are pinned; changing them requires a calc-version bump
✔ rebuild-materialized deal_signals round-trip the materializer shaping (fixture-anchored)
✔ rebuild of an archive with no in-window offers stores zero signals
ℹ pass 3  ℹ fail 0
```
…while silently redefining the meaning of every already-published row (all
11,645 carry `calc_version = '1'`). No skew check exists: `_meta` is written at
`projection-repository.js:374-378` and read for the response envelope
(`server.js:180`), but nothing compares the stored `deal_signals_calc_version`
against the running code. A stale DB is undetectable.

**Decision-rule coverage is thin:** one fixture asserts the `all_time_low`
precedence (`test:126-129`, where 200 < all previous). There is **no** fixture
for (a) an all-time low that *also* has a positive drop, (b) a negative drop,
(c) `MULTIBUY`, (d) a member price, (e) an expired promotion window. Each of
those is a live branch in the code under audit (F1's worst case is branch (a)).

---

### F6 — RESOLVED, not a defect: the 78% "Pistachio Papi Stuffed Egg" 4490→999 is real, but it lives only in the retired July archive. **No filter, floor, or shape difference suppressed it.**

The premise checks out against the raw archive:

```json
{"id":"freshchoice:69b9df2e42ce06ca10fe6354:4490:999","type":"SPECIAL",
 "memberOnly":false,"saveCents":3491,"savePercent":77.75}
```
regular 4490 → promo 999, `observedAt: 2026-07-13T08:21:25.968Z` — in
`data/prices.jsonl`, the archive AGENTS.md:55-57 already flags as stale and which
is **not** the source of the breadth projection.

Precise reasons it is absent from `data/prices-breadth.db`:

1. **Provenance (primary).** `SELECT COUNT(*) FROM products WHERE
   id='freshchoice:69b9df2e42ce06ca10fe6354'` → **0**. The projection holds no
   July observations at all (`SELECT COUNT(*) … WHERE observed_at < 1787000000000`
   → **0**); its span starts `2026-08-27`. The record was never ingested.
2. **Freshness, had it been ingested.** The 90-day window
   (`deal-materialization.js:80`) reaches back to ~`2026-06-29` and would *not*
   have excluded it; the **`freshWithinDays: 7`** gate
   (`analytics.js:134`, `currentAtMs < atMs - freshWithinDays*DAY_MS`) would
   have: 13 Jul is 76 days before the 27 Sep build.
3. **Sample count, for the record verdict only.** `timed.length < 2`
   (`analytics.js:129`) and `baselineCount < minSamples` (line 157) mean a
   single-snapshot offer can never be a `history_drop`/`all_time_low`.
4. **It could still have surfaced as `advertised_only`** — that path needs only
   `promoCents !== undefined` plus a fresh `promotion` (`analytics.js:226-236`),
   and **26 such single-observation signals already exist** in the projection.

So the `max 64.29` in the contract is the max over the *projected* corpus
(`advertised_only` max 64.29 · `all_time_low` max 58.90 · `history_drop` max
51.81) and is correct. One near-miss worth noting: the implausibility floor
`AUDIT_DROP_PERCENT = 90` (`public.js:42-49`) would **not** have flagged 77.75%.

---

## What is right (so the fix does not break it)

- `selectEffectivePrice` tie-breaking and its `atMs` anchoring are carefully
  documented and correct (`analytics.js:5-49`).
- The **90-day window never suppressed a signal**; the freshness gate and the
  2-sample requirement are the real filters, and both are correct per contract.
- `advertised_only` rows are **internally consistent** — all 5,661 satisfy
  `drop_percent == (reference-current)/reference` (3 apparent misses are a
  SQLite `ROUND` float artifact on 25.025, not a code defect).
- Price-cut data is genuinely valuable to a shopper. F1 is about **labelling and
  structure**, not about discarding the record.

## Suggested ownership

- F1, F2 → **analytics + schema + handler** (`src/analytics.js`,
  `src/sqlite/deal-materialization.js`, migration, `public.js:504-513`,
  `public/views/deals.js:15`, `public/components/card.js:60-77`). Needs a new
  column family: `claim_drop_percent`, `claim_type`, `claim_threshold`,
  `observation_count`, `span_days`, `previous_low_cents`, and a rename of
  `reference_cents` per kind. Not a one-liner.
- F3 gate value → **analytics** (constant + pin + calc-version bump). F3 label
  and F3 evidence columns → **schema/contract**.
- F4 → **analytics capability**, deliberately deferred: it is a new
  materialisation under `pricePolicy: 'member'`, not a fix.
- F5 → **test** (add the five missing decision-rule fixtures; assert the
  params↔calc-version coupling or drop the promise from the test name).
