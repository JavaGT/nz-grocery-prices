# Lane 02 — behaviour-contract audit: `format.js` + `detail-dialog.js`

**Read-only lane.** No source file modified. Evidence is live (`PORT=8793`) plus a
synthetic-DOM probe that runs the real component module against the real server shape.

**Verdict: the record/history surface does not render at all, and the freshness banner
cannot state age.** The product's stated differentiator — "a deal checked against
observations" — is not reachable in the shipped UI. The test suite passes because the
only history test **invents its own API shape** and never renders the chart.

A desktop browser was not connected to this session, so DOM evidence comes from the
repo's own `test/frontend/fake-dom.js` harness driving `public/components/detail-dialog.js`
— stronger than a screenshot for a shape mismatch, and it uses the real module.

---

## Ranked findings

### F1 — CRITICAL. The history view is dead for 100% of products: `data.points` never exists

**`public/components/detail-dialog.js:135`, `:144`, `:150-153` vs `src/server/handlers/public.js:361`**

The dialog reads a flat `{ points: [{ at, cents }] }` payload. The server returns
`{ product, history: [{ observedAt, cents: { regular, promo, member }, … }] }`.
There is no mapping layer between them — `public/api.js:148` returns the body verbatim.

```
$ curl -s localhost:8793/api/products/foodstuffs:5045821-ea-000/history   # 8-observation product
has .points? false        history rows: 8
```

`!data.points?.length` is therefore **always true**, so line 137 fires and
`renderSparkline` (line 144) is **never reached**. Probe against the real module with
the real server shape:

```
history dialog text: "✕Price HistoryNot enough price history available yet."
contains "Not enough price history": true
contains an <svg>: false
contains a <table>: false
```

This is 8 observations on a product the archive says is real, and the app says
"Not enough price history available yet."

**Why the tests missed it.** `test/frontend/detail-dialog-dom.test.js:19-25` stubs
`api.productHistory` with `{ points: [{ at, cents }] }` — the shape the *component*
wants, not the shape the *server* produces. All four tests pass; none asserts that an
`<svg>` or `<table>` was produced. The test suite is the mechanism that let this ship
green: the contract was asserted against a fixture, never against the API.

**Contract violated.** Product identity: *"**The record** — not the product, not the
retailer, not the discount badge — is the hero"* and *"**The price's own record, checked
against the retailer's own claim.** A deal checked against 18 days of observations is
the product."* The entire Watchtower/Ledger evidence layer is unreachable.

**Smallest correct fix.** In `loadHistory`, map the server shape:
`const points = (data.history ?? []).map(h => ({ at: h.observedAt, cents: h.cents.regular ?? h.cents.promo ?? h.cents.member }))`.
Add a test that asserts an `<svg>`/`<table>` renders from a **server-shaped** fixture.

---

### F2 — CRITICAL. `archiveFreshness.latestCollection` is never supplied, so the banner is permanently "stale" and never states an age

**`src/server/handlers/public.js:549` → `public/components/card.js:130-143`**

```js
// public.js:549
archiveFreshness: { totalStores: storeCounts?.total || 0, storesWithData: storesWithOffers?.c || 0 },
// card.js:131
const isStale = !latestCollection || (Date.now() - new Date(latestCollection).getTime()) > 86400000;
```

`latestCollection` is `undefined` **always**, so `isStale` is hardcoded `true` and the
banner gets the `.stale` class unconditionally. Line 138's `if (latestCollection)` never
fires, so "Prices collected X" is dead code. Line 132's pending branch is also
unreachable whenever `totalStores > 0`.

Live:
```
$ curl -s localhost:8793/api/deals
archiveFreshness: {"totalStores":4,"storesWithData":4}
```

So the only thing that ever renders is `· 4/4 stores with data` — a **coverage** number
in a banner whose job is **age**. The fresh 2026-09-26 breadth archive and the 72-day-stale
July `data/prices.db` produce a byte-identical banner, both styled as stale.

**Where the field should come from — it already exists, one object away.** The same
response carries `_freshness`, which is the only thing stating a date:
```
_freshness: { exists: true, builtAt: "2026-09-26T22:04:02.548Z", recordsImported: 144676 }
```
That comes from `_meta.built_at` via `src/server/server.js:186` (`#projMeta`). The
projection genuinely knows when it was built and when it was last observed.

**Smallest correct fix.** Add `latestCollection` to the `archiveFreshness` object in
`public.js:549`, sourced from the projection's newest `offer_revisions.observed_at`
(MAX) — the newest *observation*, not `built_at`, because a build can succeed over a
dead archive. `#projMeta()`'s `builtAt` is acceptable as a floor but is the wrong
semantic. `card.js` then needs no change at all: `isStale`, the "Prices collected" line,
and the pending branch all start working.

**Contract violated.** *"`Freshness is AGE, never coverage. '5/5 stores with data' is not
freshness. State the date and the age."* Also `docs/implementation-spec.md:455` prescribes
the response as `{ latestCollection, totalStores, storesWithData }` and `:653`
(MUST-21a) requires `_freshness: { archiveDate, latestCollection }` — **neither is met**;
`builtAt` is not `archiveDate`/`latestCollection`. MUST-01b ("MUST NOT omit freshness
data") is the violated row.

---

### F3 — HIGH. "Shelf price" label + `formatDropPercent` re-derivation discard `data.promotion`

**`public/components/detail-dialog.js:33` and `:42`; `public/components/card.js:6`, `:75`**

```js
const kindLabels = { regular: 'Shelf price', promo: 'Special', member: 'Member price' };  // :33
const drop = formatDropPercent(offer.currentCents, offer.regularCents);                    // :42
```

Two distinct breaches in four lines:

1. **`'Shelf price'` is a forbidden label.** AGENTS.md states twice (lines 104, 234) that
   `regularCents` must **never** be labelled "Shelf" because it moves within the window
   for 27.6% of grocery products. The label has survived untouched since the original
   commit `793b088`, and `docs/implementation-spec.md:596` still prescribes it — so the
   spec and the code are both wrong, and the spec is the thing that will keep
   resurrecting it. Not reachable from `#deals` (`dealToCard` sets no `priceKind`), but
   reachable from any feed that does.

2. **`formatDropPercent` re-derives the discount by subtraction** — exactly what the hard
   rule forbids: *"**Never discard `data.promotion`.** The typed promotion record … is
   the retailer's own claim … Re-deriving a discount by subtracting prices throws it away
   and gets member pricing wrong."* The card is handed a deal object that already carries
   the record verdict, and throws it away:

```
$ curl -s localhost:8793/api/deals   # first deal
signal.dropPercent: 58.9          <-- the RECORD's verdict, discarded
/…/history  promotion.savePercent: 51.92   <-- the RETAILER'S claim, never fetched
card badge renders:  −59%          <-- a third number, from subtraction
```

   Three different percentages for one price. The record's 58.9% is computed against a
   *history* reference (correct for a history verdict); the retailer's 51.92% is what the
   shelf tag says. The card shows a third number and quotes neither.

   **The member-pricing failure is live, not theoretical.** All 11,645 materialised
   signals carry `price_policy: 'public'` — a non-member's pay price — yet **749** of them
   have `current_cents` equal to `price_member_cents` and below `price_regular_cents`.
   `formatDropPercent(current, regular)` renders a "−X%" badge for a price, under a
   `public` policy, that a non-member cannot pay. Contract clause 1: *"A non-member pays
   `regularCents`."*

**Smallest correct fix.** The card/dialog badge should render `deal.signal.dropPercent`
(already on the payload) rather than re-deriving; `formatDropPercent` should be reserved
for surfaces that genuinely have only two scalars. `/api/deals` additionally needs to
carry `promotion` so the dialog can quote `type` and `savePercent` verbatim as clause 2
requires. Delete `'Shelf price'` → `'Regular price'` in both files, and fix
`implementation-spec.md:596` in the same change.

---

### F4 — MEDIUM. `formatRelativeTime` has a hard cliff at 30 days, throws on malformed input, and is shadowed by a local copy that disagrees

**`public/utils/format.js:20-31` vs `public/components/detail-dialog.js:218-225`**

The local function at `detail-dialog.js:218` shadows the canonical one at `format.js:20`.
Same name, same file tree, no import — the duplication is real and **they already
disagree**, in both directions:

| age | `format.js` (canonical) | `detail-dialog.js` (local) | agree? |
|---|---|---|---|
| 29d | `29d ago` | `29d ago` | yes |
| **30d** | `28 Aug 2026` | `30d ago` | **no** |
| **72d** | `17 Jul 2026` | `72d ago` | **no** |
| 200d | `11 Mar 2026` | `200d ago` | **no** |
| `"garbage"` | **throws `RangeError`** | `NaNd ago` | **no** |

**The cliff.** `format.js:29-30` returns `${days}d ago` only under 30 days, then falls
through to `formatDate(...)` — a bare date with no "ago". At 72 days of staleness the
banner gets a *worse* message exactly when it matters most. AGENTS.md already flags this
("Watch the 30-day formatter cliff"); the local copy is the *correct* behaviour and the
canonical helper is the broken one. So the drift is not hypothetical — the wrong version
is the exported one that `card.js:2` imports.

**The throw.** `format.js:30` does `new Date(epochMs).toISOString()` **before** the `!epochMs`
guard has any chance of catching a bad string (line 21 catches only `null`/`undefined`/`NaN`).
`toISOString()` on an Invalid Date throws `RangeError: Invalid time value` — a render-time
crash, not a degraded string. The local copy returns the honest-looking lie `NaNd ago`.

**Smallest correct fix.** Delete the local `formatRelativeTime` at
`detail-dialog.js:218-225` and import the canonical one. Then fix the canonical: extend
`${days}d ago` past 30 (or `${Math.floor(days/30)}mo ago` above 365), and guard the
`toISOString()` with an `isNaN` check returning `''`. Per the contract, surface
`freshnessLevel()`'s bucket alongside the age so the two can't disagree again.

---

### F5 — MEDIUM (latent). `renderSparkline` divides by zero on a single observation and emits invalid SVG

**`public/components/detail-dialog.js:182`**

`sx = t => pad.left + ((t - tMin) / (tMax - tMin)) * iw`. With one observation
`tMax - tMin === 0`. Replaying the function verbatim on a real single-observation
product (`freshchoice:6aa4d0cba40f527f7f00ef39`, 1 row, 2026-09-20):

```
tMax-tMin = 0
sx(tMin) = NaN
polygon/polyline points = "NaN,96"
```

**Not a crash and not a `NaN` exception — a silently wrong chart.** No throw occurs; the
string is simply built with `NaN`, producing `points="NaN,96"`, which is an invalid SVG
attribute value. The browser discards the geometry: the gridlines, the y-axis price
labels, and the date label still render, so the user sees a fully-formed chart frame with
gridlines and a "$X" axis and **no data line, no fill, and no dots**. That reads as "the
chart is broken", not "there is only one observation".

This is **currently masked by F1** — `renderSparkline` is never called. It is a landmine
that detonates the moment F1 is fixed, and 13,252 of 38,348 products (34.6%) have
exactly one observation, so it would fire on a third of all history views immediately.

**Smallest correct fix.** `const span = tMax - tMin; const sx = t => span > 0 ? pad.left + ((t - tMin) / span) * iw : pad.left + iw / 2;`
and, per the contract, render a single labelled dot with the words "1 observation — not a
trend" rather than a line.

---

### F6 — MEDIUM. The freshness dot is a colour-only signal

**`public/components/card.js:46-50`, consuming `format.js:38 freshnessLevel`**

```js
const freshnessDot = el('span', { className: 'pc-freshness-dot',
  style: `background:${freshnessColors[freshness]}`, title: freshnessLabels[freshness] }, '\u00a0');
```

The dot's content is a non-breaking space. The only word is in a `title` attribute —
invisible until hover, absent on touch, and not a rendered label. The retailer brandmark
is fine (`card.js:36-38` sets `--brand-color` *and* `retailerLabel` text, so it is not
colour-only); the freshness dot is.

**Contract violated.** *"Colour is never the only signal. Every state carries a glyph, a
word, and a position as well as a hue."* `freshnessLevel()` buckets correctly; its caller
throws the word away.

---

### F7 — LOW. `retailerLabel` returns a raw slug for any unmapped retailer

**`public/utils/format.js:58-67`** — `return map[retailer] || retailer;` renders
`countdown` where a label is promised. Not live today: the breadth projection has 4
retailers (`freshchoice`, `newworld`, `warehouse`, `woolworths`) and the map covers all
4; `paknsave` is in the map but **absent from the new projection** (present only in the
old `data/prices.db`), so that entry is now dead but harmless. The map is a hardcoded
grocery list; the contract says the 497-retailer tech feed must render through the same
component. `retailerColor`'s `#637168` fallback is indistinguishable from a real brand
colour, so a new retailer silently looks like "unknown is a brand".

---

## Q1 — every function in `format.js`

| function | verdict |
|---|---|
| `formatCents` (`:5`) | correct. Guards null. |
| `formatDate` (`:10`) | **misleading** — `dateFmt.format(new Date(iso))` **throws `RangeError`** on an unparseable string, and returns `'Invalid Date'` semantics are not handled. No guard. |
| `formatShortDate` (`:15`) | same unguarded `new Date(iso)` throw. |
| `formatRelativeTime` (`:20`) | **actively misleading** — 30-day cliff (F4), `RangeError` on malformed input (F4). |
| `formatDropPercent` (`:33`) | **contract-mismatched** — arithmetically fine, but its call sites use it to re-derive a discount the archive already states (F3). |
| `freshnessLevel` (`:38`) | correct. The one helper that does what it says. |
| `retailerColor` (`:47`) | correct for the 4 live retailers; fallback indistinguishable from a brand (F7). Not colour-only at its call site. |
| `retailerLabel` (`:58`) | **misleading** — returns a raw slug for unmapped retailers (F7). |

## Q-answers at a glance

- **Q2** `latestCollection` is the missing field; it belongs in `archiveFreshness`
  (`public.js:549`) sourced from `MAX(offer_revisions.observed_at)`; `_freshness.builtAt`
  is the nearest existing value. `card.js` needs no change.
- **Q3** Silent corruption, not a crash: `points="NaN,96"`, geometry discarded, chart frame
  with no data. Latent — masked by F1.
- **Q4** It is not the honest state — it is the **only** state, 100% of the time, including
  the 2 products with 8 observations. The wording offers no next step and no count.
- **Q5** `retailerColor` does **not** create a colour-only signal (brandmark carries the
  label too); the palette covers all 4 live retailers, with `paknsave` now dead. The
  colour-only offender is the freshness **dot** (F6). `formatDropPercent` is the
  non-compliant one (F3).
- **Q6** Yes, real duplication, and they **already disagree** at every age ≥30 days and on
  malformed input (table in F4). The exported/canonical version is the wrong one.

## Issues filed

1. `[pilot-02] History view is 100% dead — detail-dialog reads data.points, API returns data.history` (F1)
2. `[pilot-02] archiveFreshness omits latestCollection, so the freshness banner is permanently stale and never states an age` (F2)
3. `[pilot-02] "Shelf price" label + formatDropPercent re-derivation discard data.promotion; 749 member-only pay prices shown under public policy` (F3)
