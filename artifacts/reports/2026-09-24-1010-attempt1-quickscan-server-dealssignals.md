# Quick-scan report: deal-signals / analytics / public-handler chain
Repo: /Users/server/Development/nz-grocery-prices — 2026-09-24, attempt 1 (read-only packet; coordinator-persisted from the child's returned report).

Ranked by strength x leverage. Settled decisions (pre-materialization APPROVED, product_matches deleted, match truth in app.db) treated as context, not findings.

## 1. MEDIUM — "Pinned" deal params are not actually pinned; a silent param change rewrites every deal_signals row with no test failure → **#139**
- `src/sqlite/deal-materialization.js:9-10` says DEAL_SIGNAL_PARAMS are "pinned by the parity test"; DECISIONLOG.md:72 repeats it.
- Reality: the test imports and USES DEAL_SIGNAL_PARAMS on the expected side (test/sqlite/deal-materialization.test.js:17,39,43-45,59) — editing any value moves both sides together and parity still passes. DEAL_SIGNALS_CALC_VERSION is a hand-maintained '1' (deal-materialization.js:11), not derived from the params. Only value constraints: two hardcoded fixture assertions (test:101-114). Inverse is safe: analytics defaults (src/analytics.js:107-112) cannot break parity (materializer passes every param explicitly, deal-materialization.js:92-99,115-118).
- Smallest change: one deepEqual assertion pinning DEAL_SIGNAL_PARAMS, with a comment that changes require bumping DEAL_SIGNALS_CALC_VERSION. Owner: test layer.

## 2. MEDIUM — Two observation feeds feed the same analytics with divergent isOnSpecial/lastSeenAt semantics → **#140** (evaluate)
- Materialization re-derives isOnSpecial from prices (isAdvertisedDeal || isMemberDeal, src/sqlite/deal-materialization.js:45-47,70) and sets lastSeenAt = observedAt (:69).
- Established feeds use specials-listing semantics: JSONL mapper (src/archive-index.js:485-497) and ProjectionRepository.query via special_snapshots (src/sqlite/projection-repository.js:601-604,645-650; snapshots at :116).
- Both feed the same analytics: PriceArchive.agentFeed on listing semantics (src/archive.js:52-62) vs materialization on price semantics (deal-materialization.js:92,115); calculateOngoingSales gates on isOnSpecial === false and freshness on lastSeenAt ?? observedAt (src/analytics.js:227-236). Two public deal surfaces can disagree for identical data. Contract fork, not a storage constraint (special_snapshots exists).

## 3. MEDIUM — Parity test is self-referential; header describes a path that no longer exists → **#141**
- Header "mirrors src/server/handlers/public.js listDeals exactly" (test:1-5) — false since e58303b (listDeals reads materialized rows, src/server/handlers/public.js:480-518,592-610, no analytics).
- Expected side is a hand-mirrored copy of the materializer (test:39-70 vs deal-materialization.js:90-132, incl. reference_cents fallback duplicated at test:52 / materializer:108). Verifies round-trip + fixture anchors — weaker than its name implies; mirror needs hand-syncing.
- Smallest change: honest header + extract the shaping loop into one exported helper (or delete the mirror). Owner: test layer.

## 4. LOW — Stale comments describe the pre-materialization cost model → **#142 item 1**
- src/server/handlers/public.js:459-463 ("~100ms analytics per request") false since e58303b (cache justification stale; TTL/dbSignature still right). src/sqlite/migrations/projection/001_initial.sql:148-150 ("runtime parameter set") — params live in DEAL_SIGNAL_PARAMS.

## 5. LOW — Three JSON parse-error policies on the same blob columns → **#142 item 2**
- deal-materialization.js:66,72 unguarded (corrupt blob aborts rebuild, bare SyntaxError); projection-repository.js:609-611 guarded-ignore while :613-614 unguarded. Smallest change: one fail-fast policy with offer_key/column context.

## 6. LOW — ORDER BY or2.observed_at has no tiebreaker → **#142 item 3**
- deal-materialization.js:39; analytics relies on input order for ties (src/analytics.js:71-74,129-134); UNIQUE(offer_key, observed_at, rev_hash) (001_initial.sql:93) permits same-ms revisions → materialized cents can be environment-dependent. Smallest change: secondary sort key (e.g. or2.id).

## 7. LOW — materializeDealSignals(db, { now }) unguarded; parity test ms-scale clock skew → **#142 item 4**
- NaN now → NaN fromMs (deal-materialization.js:79-81) → bind error or silently empty signal set; test expected-side now computed after the rebuild's captured now (test:20,99 vs projection-repository.js:351) — bites at the 90-day window edge.

## Clean areas (one-liners)
- /api/deals request path: public.js imports no analytics (public.js:1); production wiring injects no queryDealSignals (src/app/server.js:272-275; public.js:59-71,481-483).
- Advertised/history dedupe key: price_contexts UNIQUE(retailer_id, store_id) (001_initial.sql:38) makes the (product.id, storeId) key collision-free (public.js:522-532).
- Deals cache eviction + single-flight post-#57: clean (public.js:555-568, 585-588).
- getProduct isOnSpecial probe: context-scoped, SQL shape pinned (public.js:296-303; test/server/handler-sql-audit.test.js:93-141).
- src/matching/ not imported by this chain (deal-materialization.js:1; public.js:1).
- Since 2026-09-10 only public.js commits touched the chain (741c40a, 9ea2688, 3afeb5a, 4853c18, 5b802c6); deal-materialization.js and analytics.js untouched.

## What I did not look at
src/server/server.js host-header logic and src/app/server.js static fallback (closed #131/#94); src/matching/* internals; adapters/collectors; the dirty WIP files retailers/_lib/{estar-category,jsonld-pdp,magento-graphql}.js + their tests; private handlers/auth; public/ SPA; special_snapshots writer internals beyond the reader path; scripts/ beyond call-site checks; full test/server/public-api.test.js and test/sqlite/schema.test.js bodies; performance measurement (no benchmarks run).
