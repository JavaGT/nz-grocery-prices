# pilot-10 P2 — the priced listing (#160)

**Status:** complete. Commit `5716c9c`.
**Author:** pilot-10 lane (sole implementer).
**Scope:** `src/server/handlers/public.js`, `public/components/card.js`,
`public/views/browse.js`, `public/views/deals.js`, plus a focused test file.
No dependency, schema, or migration changes. `DEAL_SIGNAL_PARAMS`, the
materialised `deal_signals` rows, the derived calc version (#178), and the
`3af7fb5` was-price contract are untouched.

---

## Problem

`GET /api/products` returned no price, no verdict, no evidence: a row was
`{id, retailerId, …, firstSeenAt, updatedAt}`. The Ledger — the contract's
primary surface — could not render a price, so a page of 40 rows needed 40
follow-up `/api/products/:id` requests, and nothing anywhere carried
observation count, time span, or an "insufficient data" verdict.

## Design — two page-local probes, no join over the corpus

`listProducts` already had the page of rows in hand. After the page query, two
indexed probes run for the page's product ids only:

1. `offer_revisions WHERE product_id IN (…) ORDER BY product_id, observed_at DESC`
   — every revision for the page (avg depth ~2.6). `idx_or_product
   (product_id, observed_at DESC)` makes each a range seek.
2. `deal_signals WHERE product_id IN (…)` — the materialised verdict.
   `idx_ds_product` serves it.

The pay price is then chosen in JS by the **canonical `selectEffectivePrice()`**
under the `public` policy — the same helper the history view and the deal
materialiser use, so the three surfaces cannot disagree.

**Rejected shape.** The obvious `WHERE observed_at = (SELECT MAX(observed_at)
FROM offer_revisions WHERE product_id = … AND context_id = …)` correlated
subquery measured **12.3 ms for the same 24-row page** (vs 0.055 ms for the
plain IN scan) and was discarded. No FTS5, no new index, no schema change.

### Selection rule (matches `/api/deals` dedup)
A product can carry both an `advertised_only` claim and a history-backed
verdict for the same offer. The listing orders
`(signal_kind = 'advertised_only') ASC, drop_percent DESC` — the history-backed
verdict wins, mirroring the deals dedup ("history-backed has stronger
evidence"). **This was a live divergence**: the Cadbury product below originally
surfaced `advertised_only` (drop 64.29) over its `observed_record_low` (drop
58.9), disagreeing with `/api/deals`. Fixed and regression-tested.

### The row now carries (in addition to the original fields)
| field | meaning |
|---|---|
| `cents.{regular,promo,member,current}` | the observation's stated prices; `current` is the pay price |
| `priceKind` | `regular` / `promo` / `member` — the kind of the pay price |
| `comparative` | unit price, **null** unless `measure` is present and `display` is not garbage |
| `observedAt` | the latest observation instant |
| `observations.{count,from,to}` | the row's own evidence: observation count and actual span |
| `claim` | the retailer's typed promotion + its own `regularCents`, or **null** |
| `signal.{kind,baselineCents,dropPercent,observed}` | the record verdict; `baselineCents` is the computed 90-day mean, never a was-price |
| `isOnSpecial` | `signal != null` |
| `verdict` | `observed_record_low`/`history_drop`/`advertised_only`, else `insufficient_data` (<2 observations) or `no_discount` |

`cents.regular` is the observation's raw regular price and is **not** a
was-price — only a typed claim makes a was-price, and `claim.regularCents`
carries it. The browse view passes `claim` (null when none), so the card's
claim-aware branch renders an em-dash rather than inventing a number.

---

## Performance — before vs after (real server, `data/prices-breadth.db`, 38,348 products)

p50 over 100 interleaved requests, leading server swapped every iteration,
`Accept-Encoding: identity`:

| endpoint | before p50 | after p50 | delta |
|---|---|---|---|
| `GET /api/products?limit=24` | 0.58 ms | 1.07 ms | **+0.49 ms** |
| `GET /api/products?query=milk&limit=24` | 6.30 ms | 6.87 ms | **+0.57 ms** |
| `GET /api/products?query=a&limit=24` (1-char) | 46.6 ms | 50.3 ms | **+3.6 ms** |

Controlled in-process handler timing (60 iterations, both orderings pooled):
`+0.13 ms` unfiltered · `+0.25 ms` search · `+0.76 ms` 1-char.

The annotation SQL alone, measured in isolation (200 iterations) for the actual
1-char page (24 ids, 52 revisions, 0 signals): **0.040 ms** revisions +
**0.013 ms** signals = **0.053 ms**. The 1-char endpoint is a pre-existing
~46 ms `LIKE` full scan (search optimisation is explicitly out of scope for
#160) with high run-to-run variance (p90 spanned 49–84 ms across runs); the
annotation is a sub-millisecond addition, well under 1% of that endpoint. The
fast paths grow by ~0.5 ms. **No material regression.**

---

## Sample rows (live `data/prices-breadth.db`, `PORT=8799`)

**Thin data — 1 observation, honest verdict:**
```json
{ "id": "foodstuffs:5000116-ea-000", "name": "Swamp Reserve Chardonnay 750ml",
  "verdict": "insufficient_data", "isOnSpecial": false, "priceKind": "regular",
  "cents": { "regular": 3599, "promo": null, "member": null, "current": 3599 },
  "comparative": null,
  "observations": { "count": 1, "from": "2026-09-20T15:32:05.141Z", "to": "2026-09-20T15:32:05.141Z" },
  "claim": null, "signal": null }
```

**Real evidence — 4 observations, record-low verdict with its own bounds, and a typed claim:**
```json
{ "id": "freshchoice:6a5eefeced8d32f596dd3dbf", "name": "Cadbury Bar Caramilk 45g",
  "verdict": "observed_record_low", "isOnSpecial": true, "priceKind": "promo",
  "cents": { "regular": 280, "promo": 100, "member": null, "current": 100 },
  "observations": { "count": 4, "from": "2026-09-05T15:30:05.524Z", "to": "2026-09-20T15:30:02.565Z" },
  "claim": { "type": "SPECIAL", "regularCents": 280, "savePercent": 64.29, "saveCents": 180, "memberOnly": false },
  "signal": { "kind": "observed_record_low", "baselineCents": 243, "dropPercent": 58.9,
              "observed": { "sampleCount": 3, "from": "2026-09-05T15:30:05.524Z", "to": "2026-09-20T15:30:02.565Z" } } }
```

**Unit price surfaces only when comparable** (`woolworths:100046`, 3 obs):
`comparative: { cents: 85, measure: "100g", display: "$0.85 / 100g" }` — while a
product whose latest `comparative.display` is the garbage `"$0.00 / null"`
(`measure: null`) returns `comparative: null`, never a fake zero.

---

## Three-surface agreement (pay price, claim, baseline) — one price rule

For `freshchoice:6a5eefeced8d32f596dd3dbf` against the live server:

| figure | listing `/api/products` | deals `/api/deals` | history `/history` |
|---|---|---|---|
| pay price | 100 | `signal.currentCents` 100 | newest point 100 |
| price kind | promo | — | promo |
| claim | `SPECIAL` 280 / 64.29% / save 180 | identical | promotion present |
| baseline | 243 | `signal.baselineCents` 243 | — |
| verdict/evidence | `observed_record_low`, samples 3 | `observed_record_low`, samples 3 | — |

**Sweep:** 40 distinct signaled products sampled from `/api/deals?limit=200` —
**40/40 fully agree** on pay price, claim, `baselineCents`, `signal.kind` and
`signal.observed` (0 mismatches). Non-signaled rows also agree with the history
view (`Swamp Reserve 3599=3599`, `chef dry cat food 1699=1699`, `multix 350=350`).
This sweep is what caught the advertised-vs-history divergence above.

---

## Verification

- `npm run check` → clean (rc=0).
- `node --test 'test/sqlite/*.test.js' 'test/app/*.test.js' 'test/server/*.test.js' 'test/frontend/*.test.js' 'test/analytics.test.js'`
  → **484 tests, 484 pass, 0 fail** (478 before + 6 new). The known
  `test/server/query-observations.test.js` flake did not fire.
- `npm test` → **1202 tests, 1200 pass, 2 fail**. Both failures are in
  `test/retailers/` — the **foreign uncommitted** work this change does not
  touch: `jsonld-superliquor.test.js` fails deterministically (imports the
  modified `retailers/_lib/jsonld-pdp.js`), and `http-pacing.test.js` passes in
  isolation (8/8) and only fails under full-suite load. Pre-existing, not a
  regression.

New tests — `test/server/listing-evidence.test.js`, asserted against literal
expected values (not tautologies):
- a listed row carries pay price `100`, claim (`SPECIAL`, `280`, `64.29`) and evidence;
- a one-observation product says `insufficient_data`;
- a multi-observation row carries `observed_record_low`, `baselineCents 599`, `observed.sampleCount 3`;
- unit price surfaces with `measure: '100g'` and is `null` for the garbage `"$0.00 / null"` shape;
- the three surfaces return identical pay price / claim / baseline;
- the history-backed verdict wins over an advertised claim for the same offer.

## Risks / assumptions
- The listing reads materialised `deal_signals`, never recomputes analytics at
  request time (the 2026-09-06 owner override is preserved).
- `annotateListing` is page-local and bounded by the existing `limit` clamp
  (max 200 rows); the two probes are indexed range seeks per product id.
- A product signalled in two contexts surfaces its strongest history-backed
  signal; today 0 products span >1 context, so this is latent.
- The browse view now sends `claim` (null when none); the card's claim-aware
  branch is the existing #176/#177 rendering, so a full-price row shows an
  em-dash and no discount.
- Out of scope and untouched: the member-price lane, search optimisation,
  `retailers/`, `/api/deals` paging.

## Docs
- `docs/agent/project-map.md`: the two-DB boundary paragraph now records that
  `GET /api/products` reads `deal_signals` page-locally. Ownership/structure
  unchanged.
- `AGENTS.md`: no contract clause changed. Left unchanged.
