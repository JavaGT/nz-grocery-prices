# Pilot 10 — Lane 01: component audit of the deals surface

**Lens:** component audit — does each UI component fit the job, are the call sites
consistent, do states conflict, is it accessible?

**Owned paths (read-only):** `public/views/deals.js`, `public/components/card.js`

**Method:** all claims verified against the RENDERED page at
`http://localhost:8793/#deals` (server started with
`PORT=8793 node src/app/server.js`, 200 OK, 120 cards rendered), plus the
`data/prices-breadth.db` projection. The `browser` MCP backend was
disconnected for this session; all rendered evidence below was captured through
the `chrome-devtools` backend instead, including a real accessibility-tree
snapshot. No source file was modified.

**Verdict:** the card is a competent price tile and a *failed* evidence
readout. It renders the retailer's claim with a green dot, and renders nothing
of the observation series that the product's entire thesis rests on. Three
contract clauses are violated by construction, not by omission of polish.

---

## Finding 1 — The card carries no evidence for its own claim (HIGHEST DAMAGE)

**Rank 1.** The product sentence in AGENTS.md is *"A deal checked against 18
days of observations is the product."* The card shows the conclusion and
withholds every input.

### Evidence

**The information is dropped at the mapping boundary.**
`public/views/deals.js:8-23` — `dealToCard()` copies name, retailer, store,
two prices, image, `calculatedAt`, a label and `suspect`. It drops
`signal.kind`, `signal.policy`, `signal.savingsText`, and the whole observation
series. `public/components/card.js:4-85` then has nothing left to render.

**The evidence is not in the API payload either**, so this is not a client-only
bug — it is a contract gap spanning both layers. `src/server/handlers/public.js:504-514`
builds `signal` from `deal_signals` and emits five fields; none is a sample
count. `.schema deal_signals` has **no `observation_count` column at all** — the
table stores `min_samples INTEGER NOT NULL` and nothing about the achieved
depth.

**The depth is recoverable from disk and is badly distributed.** Counting
`offer_revisions` per `product_id`+`context_id` for `all_time_low` signals:

```
observations  signals
  4             1106     <-- 75.3% of all all_time_low
  5              355
  6                6
  8                1
                 ----
                1468
```

`min_samples` is `3` for all 11,645 signals. So a signal materialises at 3
observations, three quarters of all `all_time_low` verdicts rest on exactly 4
observations, and **the card renders all of them as the identical flat string
"All-time low"**.

**Rendered proof.** Probing the live DOM for the strings
`/observ|confidence|insufficient|sample/i` across the whole page returns
`null` — not one occurrence anywhere in the rendered surface. Sample card text:

```
C | All-time low | FreshChoice |   | FreshChoice Avondale | Cadbury Bar Caramilk 45g | $1.00 | $2.43 | −59%
```

There is no observation count, no time span, no confidence, and no
"insufficient data" verdict anywhere on the page.

### Contract clauses violated

- *Watchtower (folded into Ledger): "Every row carries its own evidence:
  observed-at, observation count, time span, and a verdict that may
  legitimately be 'insufficient data'."* — **none** of the four is present.
- *"An app that admits ignorance on most rows is believed on the ones where it
  speaks."* — the app never admits ignorance, so it is believed on all of them.

### Smallest correct fix

Do **not** patch the card alone; the field does not exist to render. Add
`observation_count` to `deal_signals` at materialization
(`src/sqlite/deal-materialization.js` already has the observation array in hand
at the point it writes `calculated_at`, line 111/130), surface it in
`public.js:504-512` as `signal.observations`, map it in `dealToCard`, and render
one line in `card.js` next to the pricebox: the count plus the existing
`formatRelativeTime` span. Where the count is below `min_samples + 2`, render
the honest verdict word rather than the bare label — the contract's
"insufficient data is a verdict, not an error state."

---

## Finding 2 — The default "Best deals" view silently withholds 48.6% of the corpus

**Rank 2.** The flagship surface never shows an advertised-only deal, so the
`Current specials` grid and its section-subhead code in `deals.js` are
unreachable in the default view.

### Evidence

`src/server/handlers/public.js:628,656-658` concatenates then caps:

```js
const combined = [...historyBacked, ...advertised];   // :628
const capped = ordered.slice(0, limit);              // :656
const resultHistory = capped.filter(...);            // :657
```

`deals.js:34` requests `limit: 120`. Because `historyBacked` is sorted by drop
descending (`:535`) and holds **5,984** signals, the first 120 entries are
always history-backed, so `resultAdvertised` is always empty at the default
limit.

Rendered, default filter:

```
subheads: ["History-backed deals • 120"]   grids: 1
```

Rendered, after clicking `On special`:

```
subheads: ["Current specials • 120"]      grids: 1   placeholders: 120
```

So 5,661 of 11,645 signals (48.6%) — the entire `advertised_only` class —
appear only if the user happens to click the `On special` filter. Meanwhile
`deals.js:90` labels the default view "Current advertised specials." the moment
`state.deals.length === 0`, and `deals.js:88` calls the section "Best deals right
now" — a heading over a set that is deliberately missing half the corpus.

### Contract clauses violated

- *"Never present the union as if it were one window."*
- *"the record — not the product, not the retailer, not the discount badge — is
  the hero."* A "Best deals" surface that ranks purely on `dropPercent` while
  hiding every advertised claim is presenting a partial union as the whole.

### Smallest correct fix

Cap each class independently rather than the concatenation, e.g. request the
`advertised` class with its own limit, or interleave by tier. Cheapest correct
version: have the server return `capped` plus a truthful `shownByKind` count and
have `deals.js:88` drop the "Best deals right now" claim when either class was
truncated.

---

## Finding 3 — Freshness is a constant green dot, and the banner is coverage-only

**Rank 3.** This is the sharpest provable violation, because both halves of the
clause are demonstrably wrong on the live page.

### Evidence — the dot

`public/components/card.js:9-10` builds a 4-entry map
(`fresh/stale/old/none`) and `:46-50` renders a 7px circle whose **only** text
content is `'\u00a0'` and whose only label is a `title` attribute.

Rendered, default view, all 120 cards:

```json
{"dotDistribution": {"Fresh rgb(7, 95, 59)": 120}}
```

One value. Zero discrimination. The other three states are unreachable on this
corpus: the `calculated_at` values in the projection span 2026-09-20 to
2026-09-25, and `freshnessLevel` (`public/utils/format.js:38-45`) buckets
anything ≤7 days as `fresh`. The 4-entry map is dead code on this surface.

The dot is also invisible to assistive tech. It is a bare whitespace character
with `aria-label: null`, so it contributes **nothing** to the accessible name —
visible in the accessibility snapshot, where the freshness state is simply absent
from the name.

### Evidence — the banner is coverage, not age

`public/components/card.js:137-144` writes the age clause **only** `if
(latestCollection)`. But `public.js:549` sends
`archiveFreshness: { totalStores, storesWithData }` and **no
`latestCollection`**. The branch can therefore never fire, and the rendered
banner is:

```
· 4/4 stores with data
```

No date, no age, no collection time. It opens with a stray `·`.

### Contract clauses violated

- *"Colour is never the only signal. Every state carries a glyph, a word, and a
  position as well as a hue."* — the dot carries a hue and nothing else.
- *"Freshness is AGE, never coverage. '5/5 stores with data' is not freshness.
  State the date and the age."* — the banner states coverage and no date, in
  the exact form the clause forbids.
- *"Watch the 30-day formatter cliff… The banner currently gets **worse**
  exactly when it matters most."* — `createFreshnessBanner` imports
  `formatRelativeTime` (`card.js:2`) and calls it at `:139` on a code path that
  is unreachable, so the cliff is latent, not fixed.

### Smallest correct fix

Replace the dot with the existing `freshnessLevel()` word rendered as text
(`Fresh` / `7–14d old` / `>14d old`) beside a glyph, reusing the labels already
defined at `card.js:10` — they are correct and already written. Separately, add
`latestCollection` to `archiveFreshness` at `public.js:549` (it is derivable from
`MAX(offer_revisions.observed_at)`) so the age clause renders.

---

## Finding 4 — The placeholder is a fabricated identity cue on 84% of rows (not ticketed)

**Rank 4.** Real damage, filed below the top three only to stay inside the
3-issue budget.

`card.js:24-30` renders `(offer.productName || '?')[0].toUpperCase()` at 0.4
opacity (`style.css:303-308`) on a brand-tinted wash.

Measured on the live page: **95 of 120** placeholders in the default view, and
**120 of 120** in the `On special` filter — the entire advertised grid is
letter-avatars.

This is a bad empty state, and "neither" is defensible only for the *visual*
layer, where a tinted block is a reasonable quiet state. It fails on two further
counts:

- **It is the first token of every accessible name.** The a11y snapshot shows
  `button "C On special FreshChoice   FreshChoice Avondale Cadbury Caramilk
  Biscoff Bar 45g $1.00 $2.80 −64%"`. A screen-reader user meets 120 identical
  letter prefixes before any product information, and for these very products
  the letter is the least informative token available.
- **It reads as a logo.** A single glyph in brand colour at large size on the
  image slot asserts an identity the archive does not have — the same failure
  mode as the never-fabricate-a-was-price rule, applied to the image slot.

Contract: *"every state offers a next step; quiet is fine, stranded is not."*
The placeholder offers no next step and no route to the product; it replaces the
only per-row evidence a shopper could scan visually.

---

## Non-findings and dead call sites (recorded, not ticketed)

- **The was-price is NOT fabricated.** `reference_cents > current_cents` for
  5,661/5,661 `advertised_only` and 4,514/4,516 `history_drop`, and
  5,661/5,661 `advertised_only` rows carry a `promotion_data` record. However
  `card.js:60-62` strikes it through with no label, and `deals.js:18-20`
  invents `"On special"` rather than quoting `promotion.type` verbatim
  (`SPECIAL` / `MEMBER_PRICE` / `MULTIBUY`) as the contract requires. MULTIBUY
  claims are flattened to a scalar percentage.
- **`.pc-kind` never renders.** `dealToCard` omits `priceKind`, so the badge at
  `card.js:74-77` is dead on this surface (rendered count: 0 on both grids).
  `price_policy` is `public` for all 11,645 signals, so no member price reaches
  this feed at all — the three-figure model's "Member price" state is
  unreachable here.
- **`renderTiered()` is unreachable.** `deals.js:104-107` and `:138-161` guard on
  `state.tiers`, which is `undefined` because `app.db` has 0 users
  (`loadUserTiers` returns null at `public.js:635`). ~24 lines of live-looking
  rendering code with no reachable caller.
- **The audit chip is a stranded state.** `suspectCount: 0`; max drop in the
  projection is 64.29% against a 90% threshold and min current price is 90c
  against a 50c floor (`public.js:42-43`). Clicking `⚠ Audit` renders
  `"No deals match your filters / Try adjusting the filters or check back later"`
  with 0 cards and an `h2` of `"No current deals"` — while `data.stale` is
  always `undefined` (removed at `public.js:661-662`), so the
  `state.stale` branch at `deals.js:96` is dead too. Two of the card's four
  status affordances (`.pc-audit`, `.pc-kind`) plus this chip can never fire.

## Q5 — cross-grid duplication: no, verified clean

120 unique `.pc-title` values, 0 duplicates, on both the default and
`On special` grids. `public.js:520-532` dedupes on
`product.id + priceContext.storeId`, keeping history-backed. One latent mismatch:
the dedup key uses `storeId` while the card renders `storeName` (`deals.js:13`),
so two distinct store IDs sharing a display name would silently collapse into
one row.

## Q6 — accessibility of the `role="button"` card: partially honest

`card.js:12` puts `role="button" tabindex="0"` on an `<article>`, with
click plus Enter/Space at `:81-82`.

- **Does the name include the price?** Yes — `role="button"` falls back to
  name-from-content, and the snapshot confirms the price is inside the name
  (`… $1.00 $2.43 −59%`). So this is better than the `aria-label: null` might
  suggest.
- **But the name is polluted and the evidence is absent.** Every name starts
  with the placeholder letter, repeats the retailer twice (`.pc-brandmark` and
  `.pc-storeline`), and carries a meaningless double space where the freshness
  dot's `&nbsp;` sits. The signal arrives as bare "All-time low" with no
  qualifier. This is why a screen-reader user cannot honour the contract's
  "insufficient data is a verdict" rule — the verdict is not in the name.
- **The role override destroys semantics.** An `<article>` is a landmark-ish
  region with a heading (`h3.pc-title`); `role="button"` discards both. 120
  consecutive tab stops with no list or grid semantics.
- **Smallest fix:** keep the `article`, move the interactive affordance to a
  real `<button>` (or an `onkeydown`-correct `a`), and give the card an explicit
  `aria-label` that states name, retailer, price, and the signal's evidence
  grade.

---

## Issues filed

1. `[pilot-01] Deals card renders no observation count, span, or confidence — a 4-sample "All-time low" is indistinguishable from an 8-sample one` — Finding 1
2. `[pilot-01] Default "Best deals" view never shows an advertised-only deal: limit caps the concatenation, so 5,661 of 11,645 signals (48.6%) are unreachable without a filter click` — Finding 2
3. `[pilot-01] Freshness is a constant green dot with a nbsp as its only text, and the banner states coverage ("4/4 stores with data") with no date or age` — Finding 3
