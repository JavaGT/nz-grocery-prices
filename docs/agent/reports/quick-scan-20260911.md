# Quick scan — 2026-09-11

Native GLM-5.3-Flash worker, ~20-minute time-boxed pass. Scope: commits since
2026-08-28 (perf trials 0609/100601, Sep-10 round #47/#48/#49, woolworths
coverageReasons #54). Depth on 4 hotspots: `src/server/handlers/public.js`,
`src/repository.js`, `src/analytics.js` + `src/sqlite/deal-materialization.js`,
`src/matching/orchestrator.js`. Settled decisions (deal_signals
pre-materialization, LIKE+ESCAPE fix, factory-clock sourcing) not re-litigated.

Findings ranked by strength × leverage. Coordinator owns ticketing.

---

## 1. `historyUrl` emitted by `getProduct` carries a dead `?context=` parameter — Worth-exploring

**Evidence.** `src/server/handlers/public.js:308` hands every offer a
self-describing link:
`historyUrl: /api/products/${productId}/history?context=${o.context_id}`.
But the handler it points at, `getProductHistory`
(`src/server/handlers/public.js:315-349`), never reads `ctx.query` — its SQL
(`...WHERE product_id = ? ... LIMIT 200`, lines 330-337) filters by product
only. The Server *does* parse query strings into `ctx.query`
(`src/server/server.js:235,277`), so the parameter arrives and is silently
dropped. A client following the API's own link expects per-store history and
gets the latest 200 revisions across **all** contexts of the product. The SPA
doesn't notice (`public/api.js:146` calls productHistory without any params),
which is why this survives.

**Direction.** Either honor the contract — accept `ctx.query.context`, add
`AND context_id = ?` — or drop `?context=` from the emitted `historyUrl`.
Honoring it is the better fix: the endpoint already selects `context_id`, and
 getProductHistory's doc promise ("history for this product") matches the
link only after the filter exists. Add a pin for the context-filtered shape.

## 2. `getProduct` offers hardcode `isOnSpecial: false` though the row carries the truth — Worth-exploring

**Evidence.** `src/server/handlers/public.js:306` maps every offer with
`isOnSpecial: false`, constant. The same SELECT (lines 240-254) already
returns `price_regular_cents` and `price_promo_cents`, and the codebase's own
definition of "on special" is exactly `promo < regular`
(`src/sqlite/deal-materialization.js:45-47`, the predicate deal signals were
built on). So the public product API asserts no offer is ever on special,
while `/api/deals` (same file) sells the opposite for the same rows. The
response shape is pinned (`test/server/handler-sql-audit.test.js:85`
includes `isOnSpecial`), so nothing fails today — the field is just wrong.

**Direction.** Compute it: `isOnSpecial: o.price_promo_cents != null &&
o.price_promo_cents < o.price_regular_cents`, mirroring
`deal-materialization.js:45`. Update the audit pin in the same change. (Or
delete the field — but computing is one line and matches the deal semantics.)

## 3. Deals-cache eviction is silently single-slot — Speculative

**Evidence.** `src/server/handlers/public.js:520-521`:
`dealsCache.clear(); dealsCache.set(key, entry)` — every computed universe
evicts all others, so `*`, `paknsave`, `newworld`, … thrash one slot when
requests mix retailers. The comment block above (lines 439-450) documents
TTL, single-flight, and signature invalidation but never mentions eviction;
commit bdaa618 quantified "8MB live heap with 6 cached universes", implying
multi-universe retention was once real. Post-materialization the compute is a
cheap SQL read, so the practical cost is small — this is mostly an
undocumented behavior + comment-drift finding.

**Direction.** One-line comment declaring single-slot intentional (memory
bound), or keep N most-recent universes if cross-retailer dashboard traffic
shows recompute churn. Either is fine; undocumented is not.

## 4. Duplicated matches/candidates mapping in `getProduct` — Speculative

**Evidence.** `src/server/handlers/public.js:265-287`: two identical
`.filter(p => p.review_state === X).map(p => ({...}))` blocks differing only
in the state string and the array they fill. Seven fields duplicated; a new
pair field must be added twice.

**Direction.** Map once, partition by `review_state`
(`allPairs.reduce` or two filters over one mapped array).

## 5. `stale: false` is a dead response field — Speculative

**Evidence.** `src/server/handlers/public.js:603` always returns
`stale: false`; nothing in the file can set it true. Same class as #2: a
contract field consumers can't trust because it carries no information.
Post-materialization staleness is really "projection rebuilt before/after
signal freshness" — computable from `calculated_at` vs the injected clock if
wanted.

**Direction.** Compute from signal age or delete (with pin updates in
`test/server/deals-cache.test.js` / `handler-sql-audit.test.js` if shape
changes).

---

## Clean areas (checked, no findings)

- **Woolworths coverageReasons (#54, 6954576)** — clean: all four
  incompleteCoverage trip sites reason-tagged, healthy nights omit the field,
  tests assert both and use real temp-file archives.
- **`src/repository.js` append/compact durability** — clean: chunked stream
  compaction keeps byte parity, `fh.sync()` + atomic rename + parent-dir
  fsync discipline intact, failure path resets state and rethrows.
- **`src/matching/orchestrator.js`** — clean: batched transaction keeps
  per-pair error accounting; user-provenance and confirmed/rejected skip
  logic preserves the never-confirm-fuzzy rule.
- **`src/sqlite/deal-materialization.js`** — clean: reuses `analytics.js`
  with the pinned param set (parity-tested), never touches app.db.
- **`src/analytics.js` perf rewrite** — clean: pre-epoch sorts, single-pass
  baseline documented as bit-identical, unparseable timestamps dropped
  defensively at the one place load-time leniency can leak garbage in.
- **Known-and-ticketed, not re-reported:** `private.js:17` `ctx.clock()` is
  open as #52.

## What I did not look at

`scripts/breadth-pilot-nightly.sh` and `breadth-report.js` churn;
`retailers/_lib` family hardening commits (a380da8, 2132560, bffec0e);
`src/app/server.js` startup ordering; `projection-repository.js`/schema;
`src/adapters/*` hardening commits; the 497-retailer campaign folders; SPA
`public/` logic beyond the two greps above; perf-notes/HTML trial reports;
`scripts/foodstuffs-mobile-bread.js` floor logic (hardened Sep 7, verified
Sep 9).
