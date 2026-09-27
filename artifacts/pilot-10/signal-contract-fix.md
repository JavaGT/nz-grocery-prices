# Pilot-10 P0 — the record-low contract: rename, span gate, derived version, live reader (#178)

**Status:** complete.
**Commit:** `db38721`.
**Issue:** #178.
**Scope:** the deal-signal low verdict was `all_time_low`, a claim the archive
cannot earn at any gate; its evidence was computed then thrown away; its
calculation version was a hand-bumped literal; and a running server served
stale rows forever after a nightly rebuild. All four are settled here.

## What changed

### Q1 — `all_time_low` → `observed_record_low`, with its own evidence

The persisted kind is now record-scoped. `src/analytics.js` computes
`isRecordLow` (strictly below every earlier observed price for the same offer
inside the evaluated window) and attaches `recordLow = { sampleCount,
firstObservedAt, lastObservedAt }` — the ACTUAL observed bounds, not the
configured `minSamples` floor.

- **Migration** `src/sqlite/migrations/projection/003_observed_record_low.sql`:
  rebuilds `deal_signals` to rename the kind (SQLite cannot `ALTER` a CHECK),
  adds `observed_samples` / `observed_from` / `observed_to`, and recreates
  `idx_ds_product`. 001/002 are untouched — the migration trail is preserved.
- `src/sqlite/deal-materialization.js` writes the evidence columns and the new
  kind.
- `src/server/handlers/public.js` serves `signal.observed = { sampleCount,
  from, to }`; the record-low `savingsText` is `Lowest observed`.
- `public/views/deals.js` renders `Lowest observed · <from>–<to>` from that
  evidence. The string `All-time low` appears nowhere in `public/`.

### Q2 — a 14-day span gate beside the sample gate

`RECORD_LOW_MIN_SPAN_DAYS = 14` is a named export in `src/analytics.js`, NOT a
`DEAL_SIGNAL_PARAMS` key (that object stays pinned). The record-low verdict now
requires ≥3 prior observations **and** ≥14 days from the earliest qualifying
prior to the current. A row that fails the span gate keeps its drop verdict and
may still qualify as `history_drop`; it only loses the low label. No median or
mean comparison was introduced.

### Q4 — the calc version is derived, and the reader follows the file

`deriveDealSignalsCalcVersion(db)` SHA-256s a manifest of every
`DEAL_SIGNAL_PARAMS` key/value, the explicit `includeAllTimeLows` argument, the
semantics revision (`DEAL_SIGNAL_SEMANTICS_REVISION = '3'`), the bytes of
`src/analytics.js` and `src/sqlite/deal-materialization.js`, and the ordered
`schema_migrations` `(name, sql_hash)` pairs. Keys are sorted with the
locale-pinned comparator in `src/archive-records.js` (DECISIONLOG 2026-08-23
CORE-2 M1). The value is persisted in every signal row and in `_meta`, and is
part of the `/api/deals` cache identity (with the opened-DB identity and
generation — not a path mtime).

`src/app/projection-reader.js` stats the path on every access and re-opens the
read-only handle when the inode changes, so a running server picks up a rebuild
without a restart. It fails closed only when the identity is genuinely unknown
(stat fails) or the re-open fails, and names the cause; the failure is never
cached, so a transient rename race heals on the next request.

## Verification

### 1. `npm run check` — clean

`node --check` over all `src/`, `scripts/`, `retailers/` files: no output
(clean).

### 2. Focused suite — 478 pass, 0 fail

```
node --test "test/sqlite/*.test.js" "test/app/*.test.js" "test/server/*.test.js" \
  "test/frontend/*.test.js" "test/analytics.test.js"
ℹ tests 478
ℹ pass 478
ℹ fail 0
```

470 before this change; +8 new focused tests. The known flake
`test/server/query-observations.test.js` (1 ms timestamp race, #123) passed in
this run; it was not touched.

Full `npm test`: 1177/1178. The single failure is
`test/retailers/jsonld-superliquor.test.js` — one of the six uncommitted
FOREIGN files this task forbids touching (it imports only
`retailers/_lib/jsonld-pdp.js`, also foreign-modified). Not caused by this
change; out of scope.

### 3. Derived-version proof

**(a) Two consecutive builds, unchanged inputs → identical version.**
Rebuilt `data/prices-breadth.db` twice from `data/breadth-union.jsonl`:

```
build1: b0806188322b1e78c351fa60adf9daa25032d4711caa52772cc46af7f769ccd5
build2: b0806188322b1e78c351fa60adf9daa25032d4711caa52772cc46af7f769ccd5
identical: true
```

**(b) Changing an input changes the version.** The focused test
`the derived calc version is sensitive to every manifest input` asserts a
different digest for each of: a `DEAL_SIGNAL_PARAMS` value, the semantics
revision, `analytics.js` bytes, `deal-materialization.js` bytes, the
`includeAllTimeLows` argument, and a projection migration hash. It also asserts
the real manifest actually carries the real inputs (so a default cannot
silently diverge).

**(c) Parity is derived, not literal.** The published `_meta` value equals
`deriveDealSignalsCalcVersion(db)` (64-char hex) and every signal row carries
the same value — asserted in
`rebuild-materialized deal_signals round-trip the materializer shaping`. There
is no literal version constant left to forget to bump.

### 4. Span-gate proof

Before → after rebuild of `data/prices-breadth.db`:

| kind | before | after |
|---|---|---|
| advertised_only | 5,661 | 5,661 |
| history_drop | 4,516 | 4,516 |
| low kind | 1,468 `all_time_low` | **1,468 `observed_record_low`** |

The gate removes ZERO rows, as measured. Span distribution across all 1,468
low rows (earliest prior → current, 90-day window):

```
lowRows: 1468, shortSpanUnder14: 0, minSpanDays: 14
```

`minSpanDays` is exactly 14, so the boundary case is present and passes
(`>= 14`). No corpus product fails the gate, so the demotion path is proven by
the focused test
`keeps history_drop and drops the low label when the span gate fails`: the same
strictly-lower current price with three priors spanning 12 days yields
`isRecordLow: false`, `dropPercent: 10`, and `recordLow.sampleCount: 3`.

### 5. Stale-inode proof (the acceptance test)

Started the server on the full breadth projection, then replaced the file
exactly as the rebuild does (atomic rename over the path), with no restart:

```
before replace: total 7517  kind observed_record_low  retailer freshchoice
after  replace: total 1815  kind observed_record_low  retailer newworld
```

The live server served the new inode immediately. Restoring the full projection
(another rename) returned `total 7517` with no restart. Server log shows three
200s and a clean shutdown; no errors. The focused test
`ProjectionReader re-opens the handle when the projection file is replaced`
also proves the bug directly: the OLD handle still returns the deleted inode's
rows, then `reader.getDb()` re-opens to the new data and the cache identity
changes.

### 6. UI proof

`public/` contains no `All-time low`. The API serves a real record low with its
actual bounds:

```
observed_record_low | freshchoice | Cadbury Bar Caramilk 45g
  observed 2026-09-05 to 2026-09-20 | 59% below baseline
```

The focused view test `deals view record-low label (#178)` renders the real
`renderDeals` view through the shared fake DOM with an API-shaped deal and
asserts the card label is `Lowest observed · <from>–<to>` (and not `All-time
low`), plus the `history_drop` → `Price drop` and `advertised_only` →
`On special` fallbacks.

## Risks and assumptions

- **The reader stats the path per access.** One `statSync` per request is
  negligible next to the existing per-request work, and the `_meta` calc-version
  read is cached per generation.
- **Advertised rows carry null record evidence** — they have no history verdict;
  the API sends `signal.observed = null` and the UI does not use it.
- **`RECORD_LOW_MIN_SPAN_DAYS` is not in `DEAL_SIGNAL_PARAMS`**; its sensitivity
  is covered by the `analytics.js` bytes in the manifest (and named explicitly).
- **The foreign worktree files were not touched**; the one full-suite failure is
  theirs.
