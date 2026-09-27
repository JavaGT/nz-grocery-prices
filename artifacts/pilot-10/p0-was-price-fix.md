# Pilot-10 P0 — stop the app inventing was-prices (#176, #177)

**Status:** complete.
**Scope:** the highest-severity finding of the 10-lane pilot-10 audit — the
deal card rendered a **computed 90-day baseline** as a struck-through
was-price, and the shown discount was re-derived by subtraction instead of
quoting the retailer's own `promotion.savePercent`. Second half: the typed
`data.promotion` record was discarded at materialisation.

## What changed

The product identity's three separate figures now exist as three separate
fields end-to-end:

| figure | before | after |
|---|---|---|
| retailer's claim | dropped at materialisation | `deal_signals.regular_cents` + `deal_signals.promotion_data` (verbatim) |
| computed record verdict | served as `cents.regular` (the was-price) | `signal.baselineCents`, labelled "90-day avg", never struck |
| shown discount | `(regular - current)/regular`, re-derived | `promotion.savePercent` quoted verbatim |

- **Migration** `src/sqlite/migrations/projection/002_retailer_claim.sql`:
  `ALTER TABLE deal_signals ADD COLUMN regular_cents INTEGER;` and
  `... ADD COLUMN promotion_data TEXT;`. Both nullable — no typed promotion ⇒
  no claim. Follows the `001_initial.sql` + runner pattern; occurs on every
  rebuild (new DBs get 001 then 002).
- `src/sqlite/deal-materialization.js`: removed the `hasReduction &&` gate on
  `observation.promotion` (#177 line 72), so a typed promotion survives
  materialisation verbatim; `isOnSpecial` is now true for any promotion; the
  advertised row stores `regular_cents`, `promotion_data`, and
  `drop_percent = promotion.savePercent`; **reduction-free MULTIBUY** ("2 for
  $10" with no per-unit cut) now materialises when the promotion states a
  saving. A **member-only** claim the active `public` policy does not admit is
  *not* materialised (that keeps the previous exclusion; the member path is
  #178/F4, out of scope). `DEAL_SIGNALS_CALC_VERSION` → `'2'`;
  `DEAL_SIGNAL_PARAMS` unchanged.
- `src/analytics.js`: `calculateSales` exposes the current observation's
  `regularCents`; `calculateOngoingSales` admits a stated claim without a unit
  reduction (member-gated).
- `src/server/handlers/public.js`: `defaultQueryDealSignals` selects the new
  columns; the deal gains a `claim` object (`type, regularCents, saveCents,
  savePercent, memberOnly, threshold, totalCents, description`) and
  `cents.regular` is populated **only** from a claim. `signal.referenceCents`
  became `signal.baselineCents` (null for advertised); `savingsText` for
  history rows says "N% below baseline", not "off".
- `public/views/deals.js`, `public/components/card.js`,
  `public/components/detail-dialog.js`, `public/style.css`: struck was-price
  and discount badge render only when a typed promotion exists; no claim ⇒
  em-dash and no discount, plus a labelled `90-day avg $X` baseline line.
  Browse/watchlist (no `claim` key) keep their existing rendering.
- `scripts/audit-deal-claims.js`: the rerunnable measurement lever (below).

## Before / after — the measurement that defines the bug

`node scripts/audit-deal-claims.js --db data/prices-breadth.db`
(latest-offer-per-(product,context) join via `ROW_NUMBER`, never a naive join):

| measurement | before (legacy DB) | after (rebuilt) |
|---|---|---|
| signals | 11,645 | 11,645 |
| A. shown was-price differs from the retailer's `regularCents` | **5,776 / 11,645 (49.6%)** | **0** |
| B. `advertised_only` shown drop differs from `promotion.savePercent` by >0.5pt | **3,849 / 5,661 (68.0%)** | **0** |

After: 11,645 signals (5,661 `advertised_only` + 4,516 `history_drop` + 1,468
`all_time_low`); 11,598 carry a typed claim (`promotion_data`) — 11,586
SPECIAL, 7 MEMBER_PRICE (history rows whose current observation had a member
price; `regular == current` there, so the card shows no was-price), 5 MULTIBUY.
The 47 signals with no promotion show an em-dash. MULTIBUY
`threshold`/`description` survive verbatim, and every advertised row has
`regular > current` (0 exceptions).

Worked example from the live page — Cadbury Caramilk 45g @ FreshChoice:
retailer `regular 280 → promo 100, savePercent 64.29`; the card now shows
`$2.80` struck (the retailer's own regular), `−64%`, and a separate labelled
`90-day avg $2.43` — the baseline is no longer the was-price.

## Projection rebuild

```
rm -f data/prices-breadth.db-wal data/prices-breadth.db-shm
node scripts/build-db.js --file data/breadth-union.jsonl \
                         --output data/prices-breadth.db --force
[migrate] Applied 001_initial (0ms)
[migrate] Applied 002_retailer_claim (1ms)
{ "status": "rebuilt", "fingerprint": "68030a71…a726",
  "recordsImported": 144676, "errors": 0 }
```

## Verification (real output)

- `npm run check` → **clean** (exit 0).
- `node --test "test/sqlite/*.test.js" "test/app/*.test.js" "test/server/*.test.js"` → **355 pass, 0 fail**.
- `node --test "test/frontend/*.test.js"` → **74 pass, 0 fail** (incl. 4 new
  card-truth tests).
- `node --test test/analytics.test.js test/archive.test.js test/types-surface.test.js` → **54 pass, 0 fail**.
- `query-observations.test.js` (#123 flake) did not fire in any of these runs.
- `npm test` (full suite) → **1,162 pass / 2 fail**. Both failures are in the
  foreign `retailers/` WIP lane (`test/retailers/http-pacing.test.js` — a
  timing assert; `test/retailers/jsonld-superliquor.test.js` — a file that lane
  modified), which `verification.md` says to attribute to the lane while it is
  dirty. Neither imports anything this change touches.
- **UI, live** (`PORT=8794 node src/app/server.js`, chrome-devtools DOM read):
  - 120 live cards: 95 struck numeric was-prices (all `line-through`), 25
    em-dashes (all `none`), **0** baselines struck, **0** numeric was-prices
    unstruck.
  - detail dialog: `$2.80` struck / `Save 64%` / "Our 90-day average: $2.43
    (computed from observed prices, not a retailer price)" / "SPECIAL — save
    64.29%".
  - rendered card with no claim: `now $1.00 · was — (no strike) · no discount ·
    90-day avg $2.43`; full-price product: `now $5.00 · was — · no baseline`.
- New tests pin behaviour against literal values: `test/sqlite/deal-materialization.test.js`
  (calc-version 2 pin; the retailer's 0% quoted not the 19.97% arithmetic;
  MULTIBUY threshold/description; reduction-free MULTIBUY materialises; a
  member-only claim does not), `test/server/public-api.test.js`,
  `test/frontend/card-truth.test.js`.

## Risks / assumptions

- **Rebuild is required** for the new columns; the app opens the projection
  read-only and does not migrate in place. A pre-002 DB would fail the deals
  query until rebuilt. `data/prices-breadth.db` is rebuilt above; nightly
  rebuilds pick up 002 automatically.
- `reference_cents` still holds the computed baseline for history rows (and the
  retailer's regular for advertised rows); it is no longer served as a
  was-price. Kept rather than dropped so the record verdict stays renderable.
- A retailer statement that is internally inconsistent (the 2,169 Woolworths
  rows claiming `savePercent: 0` on a real reduction) is now shown as the
  retailer claimed; the disagreement with the arithmetic is computable from
  `cents.regular`/`cents.current` but is not yet narrated. That is #178's
  territory.
- The reduction-free-MULTIBUY path has **0 rows** in the current corpus, so it
  is pinned by fixture only; a bundle-specific UI ("2 for $10") is not built.
- `calculateOngoingSales` now emits a bundle claim with no unit reduction;
  corpus impact is 0 (no such grocery rows). `Sale.regularCents` added to the
  public `.d.ts`.
- Out of scope, untouched: #178, #151, #160, #162, #175 siblings, `getStore`
  duplication, pacing bypass. Foreign WIP (`retailers/_lib/{estar-category,
  jsonld-pdp,magento-graphql}.js`, `test/retailers/*`) was not touched.
