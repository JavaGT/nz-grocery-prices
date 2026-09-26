# Lane 04 — API contract vs what the UI and the data actually need

**Repo:** `/Users/server/Development/nz-grocery-prices`
**Lens:** Does the HTTP surface expose what the product needs, and does it promise things it cannot deliver?
**Mode:** read-only. No source file modified.
**Live evidence:** `PORT=8793 node src/app/server.js` against `data/prices-breadth.db`
(fingerprint `68030a71…`, built `2026-09-26T22:04:02.548Z`, 144,676 records imported).
Verified row counts: `products` 38,348 · `offer_revisions` 100,648 · `deal_signals` 11,645
(5,661 `advertised_only` / 4,516 `history_drop` / 1,468 `all_time_low`) · `price_contexts` 4.

**Verdict:** the API cannot deliver the contract's primary surface. The Ledger's listing
endpoint returns no figures, and the deal feed can reach 2.7% of its own records. Both are
fixable inside the three owned files plus one query each.

---

## Contract requirements this API fails, in one table

| Contract clause (AGENTS.md) | Status | Evidence |
|---|---|---|
| "tabular figures that line up in a column … scan forty of them" | **FAIL** | `/api/products` row has no price at all — F1 |
| "Market … browsing the 497-retailer catalogue. Same records" | **FAIL** | `/api/deals` hard ceiling 200, no offset — F2 |
| "observed-at, observation count, time span, and a verdict" per row | **FAIL** | no such field on any endpoint — F3 |
| "'Insufficient data' is a verdict, not an error state" | **FAIL** | no verdict/confidence field exists — F3 |
| "quote `promotion.type` and `promotion.savePercent` verbatim" | **PARTIAL** | `/history` yes, `/products/:id` **no** — F4 |
| "Pay price … given a stated entitlement" (`memberCents`) | **BROKEN** | lapsed member price reads as "none" — F4 |
| "Never sort on unit price without dropping the garbage" | **FAIL** | `"$0.00 / null"` served with `cents: 0` — F5 |
| "Freshness is AGE, never coverage" | **FAIL** | `storesWithData 4/4`, no age field — F6 |
| "Domain is a facet … vocabulary swaps" | **ABSENT** | no domain concept; `foodstuffs` conflated — F7 |

---

## F1 — CRITICAL: `/api/products` returns no price, no verdict, no evidence

The Ledger is the app's primary surface. Its listing endpoint is the one a Ledger page
must call. It returns **zero figures**.

```
$ curl -s "http://127.0.0.1:8793/api/products?q=milk&limit=1"
row keys: id,retailerId,retailerName,name,brand,category,imageUrl,size,sourceId,gtin,firstSeenAt,updatedAt
has any cents/price key: false
{
  "id": "woolworths:293067",
  "retailerName": "Woolworths",
  "name": "mother earth oaty slices oat bars apricot choc 240g",
  "brand": "mother earth oaty slices",
  "category": "Pantry",
  "imageUrl": null,
  "size": null,
  "sourceId": null,
  "gtin": "9400550638110",
  "firstSeenAt": "2026-09-02T16:04:17.998Z",
  "updatedAt": "2026-09-26T14:30:02.682Z"
}
```

Absent: `cents.regular`, `cents.promo`, `cents.member`, `comparative`, `isOnSpecial`,
observation count, time span, verdict, confidence. The contract's "confidence is a column"
has no column to live in.

**Consequence:** a Ledger page of 40 rows requires 40 follow-up
`/api/products/:id` requests. Measured — 5 ids from one listing, one request each:

```
woolworths:293067 -> regular 489  promo null member null isOnSpecial false
woolworths:789661 -> regular 399  promo null member null isOnSpecial false
woolworths:221793 -> regular 3619 promo null member null isOnSpecial false
woolworths:715669 -> regular 1099 promo null member null isOnSpecial false
woolworths:601151 -> regular 2899 promo null member null isOnSpecial false
```

`listProducts` already reads `products` and returns `total` from a window function; adding
the latest offer per row is one LEFT JOIN or one `correlated` subquery over
`idx_or_product(product_id, observed_at DESC)`. **Seam: `src/server/handlers/public.js:170-237`.**

---

## F2 — CRITICAL: `/api/deals` caps at 200 rows and has no pagination

`listDeals` clamps `limit` to 1..200 (`public.js:595`) and **never reads an offset**. An
`offset` parameter is silently ignored rather than rejected:

```
$ curl -s ".../api/deals?limit=2&offset=7000"    -> first id freshchoice:6a5eefe…  drop 58.9
$ curl -s ".../api/deals?limit=2"                 -> first id freshchoice:6a5eefe…  drop 58.9
```

Byte-identical. The universe is 7,517 deals; **7,317 (97.3%) are permanently unreachable.**

```
limit=120 -> total: 7517  historyBacked: 120  advertised: 0
limit=200 -> total: 7517  historyBacked: 200  advertised: 0
```

**Two compounding defects in one response:**

1. **The `advertised` bucket is structurally invisible at the default limit.** Buckets are
   concatenated (`public.js:628`) and then truncated (`public.js:656`), and history-backed
   always sorts first — so `limit=120` returns 120 history-backed and **zero** advertised
   deals. The contract documents 5,661 `advertised_only` signals; a default feed shows none.

2. **`total` cannot be reconciled with `deal_signals`.** 11,645 signal rows dedup to
   7,517 distinct `(product_id, context_id)` pairs. `filter=advertised` reports
   `total: 1533`, not 5,661. 4,128 suppressed signals are invisible — no field reports the
   loss, and AGENTS.md's documented mix (5,661 / 4,516 / 1,468) does not describe what the
   API serves. Per-retailer totals *do* reconcile exactly (934+1815+19+4749 = 7,517), so
   `?retailer=` is sound; only the paging and the dedup reporting are broken.

**Seam: `src/server/handlers/public.js:592-682`** (add `offset`, return per-bucket counts
and `hasMore`; decide whether dedup is reported or reversed).

---

## F3 — HIGH: no observation count, time span, confidence, or verdict exists anywhere

The contract's Watchtower, "folded into Ledger, not a mode", requires every row to carry
observed-at, observation count, time span, and a verdict that may be "insufficient data".

`/api/deals` row — the complete key set:

```
row keys:    product,priceContext,signal,cents,calculatedAt
signal keys: kind,policy,dropPercent,referenceCents,currentCents,suspect,savingsText
product keys:id,name,brand,category,imageUrl
any comparative key present:  false
any member key present:       false
any observedAt/span/count/confidence/verdict key:  false
rows with imageUrl: 40 of 200
```

`calculatedAt` is when the *signal was computed*, not when the price was *observed* — it is
not the contract's observed-at. Nothing distinguishes a 1-observation product from an
8-observation one, so "insufficient data" cannot be rendered as a verdict and the honesty
rule "no trend arrow on a single observation" has no field to gate on.

`/api/products/:id/history` returns raw rows with no count, span, or verdict either
(see F7 detail below). The data is on disk (65.4% of products have >1 observation, max
depth 8) — the API simply does not surface it.

---

## F4 — HIGH: `promotion` is dropped on the product detail path; member pay price reads as "none"

`getProduct`'s offer query (`public.js:255-257`) is an explicit, deliberately-audited
column list whose comment claims it skips only unused blobs — and in doing so omits
`promotion_data`, the field AGENTS.md marks as a hard rule ("**Never discard
`data.promotion`**"). Result: `/api/products/:id` cannot quote `promotion.type` or
`savePercent`; only `/history` can.

**Member price is worse than absent — it is wrong.** `getProduct` takes only the newest
observation per `(product, context)`, so a lapsed member price renders as "no member price":

```
# DB, woolworths:296661, both observations:
{"context_id":4,"price_regular_cents":349,"price_member_cents":null,"observed_at":1789918202560}  <- 2026-09-20
{"context_id":4,"price_regular_cents":349,"price_member_cents":320,   "observed_at":1788365057998}  <- 2026-09-02

$ curl -s ".../api/products/woolworths:296661"   # -> offers[0]
"cents": { "regular": 349, "promo": null, "member": null }
```

A member looking at this product sees `member: null` and concludes there is no member
price, when one existed 18 days earlier. The contract's "Pay price — what you can actually
pay *given a stated entitlement*" is unanswerable from this response. 2,913 offers are
affected corpus-wide. Neither "no member price" nor "member price ended" is expressible.

**Fix:** add `or2.promotion_data` to the detail query and map it the same way `getProductHistory`
already does (`public.js:366`), plus carry the previous member value (or a boolean
`hadMemberPrice`) so the UI can say "ended" rather than "none".

---

## F5 — HIGH: garbage unit price served verbatim with `cents: 0`

AGENTS.md: "**6,160 `comparative.display` values are garbage** (`"$0.00 / null"`). Never sort
on unit price without dropping the garbage and pinning the unrankable rows below." The API
passes them straight through on both endpoints, with a sortable `cents: 0`:

```
$ curl -s ".../api/products/woolworths:644247"   # -> offers[0].comparative
{ "cents": 0, "measure": null, "display": "$0.00 / null" }
```

`$0.00 / 100g` is not merely ugly — any client that sorts or ranks on `comparative.cents`
puts a **$0.00** row at the top of the unit-price column, which is exactly the trap the
contract names. `measure: null` also means the row is not comparable to any other unit.
**Fix belongs in the projection or a mapper seam:** drop `comparative` when
`cents` is 0/null or `measure` is null, so absence is representable as `null` rather than
as a fake zero.

---

## F6 — HIGH (small fix): freshness is coverage, never age

This is a direct, named contract violation. The only freshness signal the API offers:

```
$ curl -s ".../api/deals?limit=3"
"archiveFreshness": { "totalStores": 4, "storesWithData": 4 }
```

100% coverage. Zero age. AGENTS.md: *"Freshness is AGE, never coverage. '5/5 stores with
data' is not freshness. State the date and the age."* `_meta` holds `built_at` (when the
projection was built) and no observation date at all, so the transport envelope
(`#freshnessEnvelope`, `server.js:384-392`) and `#respondCached` (`server.js:469-474`) can
only ever report build time. `/api/health` (`public.js:151-168`) has no age field and
returns `status: "ok"` unconditionally whenever the DB opens.

The real age is available and is not uniform per retailer:

```
newest observation 2026-09-26T14:30:02.682Z   (0.3 days old)
oldest observation 2026-08-27T06:07:36.117Z
freshchoice 2026-08-27 -> 2026-09-23  10,364 rows
newworld    2026-08-27 -> 2026-09-25  39,629 rows
warehouse   2026-08-27 -> 2026-09-25   1,790 rows
woolworths  2026-09-02 -> 2026-09-26  48,865 rows
```

`FreshChoice` ends 09-23 and Woolworths starts 09-02 — the contract says *"Never present
the union as if it were one window"* — and the API exposes no per-retailer window at all.

**Smallest fix, entirely inside the owned files, no projection change:**

`idx_or_observed ON offer_revisions(observed_at)` makes both bounds a covering-index probe:

```
EXPLAIN QUERY PLAN SELECT MAX(observed_at) FROM offer_revisions
  -> SEARCH offer_revisions USING COVERING INDEX idx_or_observed
1000x MAX(observed_at) probes = 4 ms        (4 µs each)
```

Add `oldestObservedAt` / `newestObservedAt` to `#projMeta()` (`server.js:177-193`) — which
is already memoized once per request at `server.js:257-258` — and echo them in
`#freshnessEnvelope` (`server.js:384`) and the cached copy (`server.js:469`). `health`
(`public.js:151`) inherits it for free. Purely additive; the existing `dbSignature` probe
already governs when the values change. Optional third step: per-retailer windows via
`GROUP BY retailer_id`, for the same 4µs.

---

## F7 — MEDIUM: no domain/marketplace concept, and `foodstuffs` is presented as a retailer

`/api/stores` returns 4 stores, none of them `foodstuffs`. But `foodstuffs` is 15,646 of
the 38,348 products (40.8% — exactly the image count) and the API presents it in the same
untyped retailer slot as a real store brand:

```
$ curl -s ".../api/products?retailer=foodstuffs&limit=1"
total foodstuffs products: 15646   first: foodstuffs:5203717-ea-000   retailerName: foodstuffs

$ curl -s ".../api/deals?retailer=foodstuffs"
total: 0   historyBacked 0   advertised 0

$ curl -s ".../api/stores" | 4 stores: freshchoice, newworld, warehouse, woolworths
```

So a facet built from `/api/stores` can never filter to the 40.8% of the catalogue that
`/api/products` returns. Worse, on one screen the same product disagrees with itself —
`/api/products` says `retailerId: "foodstuffs"`, while that product's own offer says
`priceContext.retailerId: "newworld"` (verified: `foodstuffs:5000116-ea-000`). `foodstuffs`
is a data-supplier lane, not a retailer; the API has no vocabulary that says so.

**Also: a duplicated, drifted source of truth for retailer names.** `RETAILER_DISPLAY`
(`public.js:5-11`) hardcodes 5 ids. `defaultQueryDealSignals` maps through it
(`public.js:500`) while `getProduct` joins `retailers.name` (`public.js:259`) — two sources
for one fact. They already disagree: the map has no `foodstuffs` (so `/api/deals` would
render the raw id `"foodstuffs"`) and carries a `paknsave` entry that does not exist in the
`retailers` table.

**What would have to be added, and where the seam belongs:**

- **Projection schema owns the domain.** `price_contexts` needs a `domain` column
  (`'grocery' | 'marketplace'`) and `retailers` needs a typed role, because "grocery is
  4 brands × 6 store contexts, tech is 497 shops" is a fact about the archive, not about
  the request. It is derivable today by joining `retailers` → `price_contexts`, but only
  after tech is projected, and it would be recomputed on every request.
- **`public.js` owns the read surface.** Given a domain, the API needs: `domain` on
  `/api/stores` rows; a typed facet endpoint that returns grocery (brand × store context)
  and marketplace (shop × tag category) vocabularies **from different sources** so the
  swap is server-driven, not client-guessed; `domain` as a filter on `/api/products` and
  `/api/deals`; and `domain` echoed into the saved-search payload so recall can re-bind
  (contract: "a saved search must re-bind its facets on recall").
- **Derive, do not duplicate:** `formatProduct` should take the joined `retailers.name`
  the way `getProduct` does, deleting `RETAILER_DISPLAY`.

---

## F8 — MEDIUM (latent, not active): search is a full table scan; the name index cannot serve it

`idx_products_name ON products(name COLLATE NOCASE)` exists but a leading `%` wildcard can
never use it. Measured against the live 38,348-row DB:

```
EXPLAIN QUERY PLAN ... WHERE name LIKE '%milk%' ESCAPE '\' COLLATE NOCASE ORDER BY CASE ... , updated_at DESC LIMIT 42
  7  0  SCAN products
 41  0  USE TEMP B-TREE FOR ORDER BY

# for contrast, the paths that DO use an index:
browse:    SCAN products USING INDEX idx_products_updated
count:     SCAN products USING COVERING INDEX idx_products_updated
suggest:   SCAN products USING COVERING INDEX idx_products_name  (+ TEMP B-TREE FOR DISTINCT)
```

**Honest read: this is not currently damaging.** 38,348 rows is 4.3× the 8,916 the
projection was designed for, and latency is fine:

```
q=milk        1.1–2.9 ms
q=a (broad)   1.5–3.2 ms
no query      1.0–1.7 ms
offset=38200  1.9 ms
suggestions   0.7 ms (in-memory after first call)
```

It is a latent fact, not a fire: the `COUNT(*) OVER ()` window also forces SQLite to
materialize every match before `LIMIT`, so the page query is O(matches). The 200-char query
cap, the 200-row limit, and `dealsCacheTtlMs` bound the damage today. **No issue filed for
this lane** — filing it would misrepresent a non-defect. The day this corpus goes to
186,447 tech products, the scan is 5× deeper and the window aggregate is 2× the matches.

---

## F9 — MEDIUM: response shapes that shift with data

Enumerated inconsistencies, each verified by curl:

1. **`/api/deals` ignores unknown query params silently.** `?offset=7000` returns 200 with
   the first row, unmentioned. `?filter=bogus` and `?suspect=bogus` correctly 400
   (`public.js:599-604`). Strictness is inconsistent *within one endpoint*.
2. **`total` ≠ returned rows, with no explanation.** `total: 7517` with 200 rows, and no
   `hasMore`, `nextCursor`, `historyBackedCount` or `advertisedCount`. A client cannot
   compute a page count.
3. **A typo'd product id is 400, a well-formed missing one is 404.** `PRODUCT_ID_RE`
   (`public.js:3`) requires a colon, so `/api/products/doesnotexist` →
   `400 INVALID_PRODUCT_ID` while a valid-shaped absent id → `404 PRODUCT_NOT_FOUND`.
   *Mitigating, measured:* **0 of 38,348** real product ids are rejected by that regex, so
   this is a message-quality wart, not data loss. The error envelope is consistent.
4. **`/api/stores` returns no `total`** while `/api/products` does. Minor, but a client
   paging both needs two conventions.
5. **Bucket arrays are always present** (never omitted or null) and an empty filter result
   is a clean `200 {products: [], total: 0}` / `{suggestions: []}` — consistent, and worth
   saying so.
6. **`_freshness` is present on every path** — 200, 400, 404, 405, and the cookie-only
   finalize path — verified. This part of the contract is genuinely solid.

**The one that actually matters** is #1 + #2 together: an API that silently ignores the
parameter that would page it is worse than one that 400s, because the client believes it
paged.

---

## Answers to the seven questions, condensed

1. **`/api/deals` fields:** `product{id,name,brand,category,imageUrl}`,
   `priceContext{retailerId,retailerName,storeId,storeName}`,
   `signal{kind,policy,dropPercent,referenceCents,currentCents,suspect,savingsText}`,
   `cents{regular,current}`, `calculatedAt`.
   **Missing:** observation count, time span, confidence/verdict, observed-at,
   `comparative` (absent from all 200 sampled rows), `promotion` (type/savePercent),
   `memberCents`. `imageUrl` non-null on 40/200. Note `cents.regular` is
   `reference_cents` — a *computed* reference, so the key name is itself a mislabel risk
   next to the "never label `regularCents` Shelf" rule.
2. **`/api/products/:id`:** has product identity + per-offer `cents{regular,promo,member}`,
   `comparative`, `isOnSpecial`, `lastSeenAt`, `historyUrl`, and `matches`/`candidates`.
   **Absent:** `promotion` (F4), observation count/span/verdict (F3), unit-price
   sanitisation (F5), and any signal/drop figure. Not enough to render the contract's row.
3. **`/api/products/:id/history`:** returns the raw row array, `LIMIT 200`, newest first.
   1-observation product → `history.length === 1`; 4-observation product → 4 rows with
   `observedAt` timestamps the sparkline needs. It **cannot distinguish "no history" from
   "one observation"** — both are a positive-length array with no count/span/verdict field,
   and there is no `total`/`hasMore` for the 200 cap (measured: 0 products currently
   exceed 200, so the truncation is latent).
4. **Search:** `SCAN products` + temp b-tree; `idx_products_name` unusable for `%q%`.
   Latency 1–3 ms at 38,348 rows — fine. F8, not filed.
5. **Domain facet:** entirely absent. F7 enumerates the additions and assigns each to the
   projection schema (owns the fact) vs `public.js` (owns the read surface).
6. **Health/`_freshness`:** coverage only (`4/4` stores), no age, no observation date, no
   per-retailer window. F6 has a 4µs fix in these files.
7. **Shape drift:** F9, nine items, two that matter (#1 ignored `offset`, #2 unexplained
   `total`).

## What I verified is NOT broken (negative results, for the record)

- `PRODUCT_ID_RE` rejects **0 of 38,348** real product ids.
- Per-retailer deal totals reconcile exactly: 934 + 1,815 + 19 + 4,749 = 7,517.
- `_freshness` present on all 200/400/404/405 paths.
- Suggestions are in-memory cached and ~0.7 ms after the first call.
- 0 products exceed the 200-row history `LIMIT`.
- `suspectCount: 0` is correct — max drop in the corpus is 64.3% (< 90%) and no
  `current_cents` < 50.
- `resolveProjectionPath` (`src/app/server.js:237-242`) correctly prefers
  `prices-breadth.db`; the server did open the breadth projection (144,676 records in the
  `_freshness` envelope). The AGENTS.md "wiring" concern is already resolved.
