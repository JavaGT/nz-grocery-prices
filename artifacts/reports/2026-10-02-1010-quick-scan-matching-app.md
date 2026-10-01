# Quick scan — src/matching + src/app (2026-10-02 10:10)

Settled decisions honored: findSourceIdMatches deadness (#-ticketed), product_matches deletion, two-DB rule, fuzzy-never-confirmed — not re-litigated. No overlap with #167–#207 tickets except where noted.

## Findings (ranked strength × leverage)

**1. GTIN — the only live auto-confirm path — has no check-digit validation and no zero-padding normalization.** `src/matching/normalize.js:6-12` accepts any 8–14-digit string; `src/matching/matcher.js:63-84` then emits `confidence: 1.0, reviewState: 'confirmed'` pairs from it, and confirmed rows are immutable to every later pass (`src/matching/orchestrator.js:76-79`). One corrupted digit in one retailer feed permanently confirms a wrong pair; conversely `0123456789012` vs `123456789012` (same UPC, padded) never group. Fix: validate the GS1 mod-10 check digit in `normalizeGTIN` (invalid → null → falls to fuzzy candidate) and compare GTINs on a right-aligned canonical form.

**2. A human 'rejected' verdict is silently overwritten by later auto passes once evidence changes, leaving stale reviewer metadata.** The rejected-row guard (`src/matching/orchestrator.js:87-92`) holds only while hash AND algorithm_version are unchanged — and `MATCHING_ALGORITHM_VERSION` is global, not per-method, so a GTIN appearing on a previously fuzzy-rejected pair (same '1.0.0') falls through to `updateMatchPair` and flips `rejected → confirmed` with `provenance: 'system'`, while `reviewer`/`reviewed_at` from the human pass are never cleared (`src/sqlite/app-db.js:232-238`). Fix: make rejected sticky to `provenance: 'user'` (re-surface as a new candidate row instead) or clear reviewer fields when provenance flips back to system.

**3. `_normalizedBrand` is dead precomputation; the comment claiming otherwise is false, and a test enshrines the dead field.** `src/matching/matcher.js:130-139` precomputes it "so pair scoring never redoes it", but `computeFuzzyScore` re-runs `normalizeBrand` on every pair (`src/matching/fuzz.js:40-44`); the only consumer of `_normalizedBrand` is the test asserting it exists (`test/matching/fuzzy-preparation.test.js:35-36`). Fix: read `_normalizedBrand ?? normalizeBrand(brand)` in `computeFuzzyScore`, or delete the field and correct comment + test.

**4. Batch-transaction error semantics are asserted only against a passthrough mock, and the prod fallback branch exists solely to serve that mock.** `test/matching/orchestrator-batching.test.js:63-80` claims "inside a transaction" but its double's `runInTransaction` is just `fn()`, so the claim that a statement failure "aborts only its own statement" inside real `BEGIN IMMEDIATE` (`src/sqlite/app-db.js:30-35`, repeated at `src/matching/orchestrator.js:47-50`) is tested nowhere — a rollback-eats-counted-inserts bug is exactly where it would hide. The `typeof runInTransaction === 'function'` duck-type at `orchestrator.js:51` is unreachable in production. Fix: one real-AppDatabase test injecting a mid-batch constraint violation (assert later pairs commit + error entry), then require the method in the constructor and delete the fallback.

**5. `main()` dies as an unhandled rejection on a startup listen failure.** `src/app/server.js:364-366` has `.then` with no `.catch`, so EADDRINUSE (or any start error) surfaces as an unhandled-rejection crash with a misleading stack instead of one clean line; the shutdown handler also `process.exit(0)` even if `stop()` rejects (`server.js:368-375`). Adjacent to, but distinct from, ticketed #174 (createAppServer coverage). Fix: `.catch(err => { console.error(...); process.exit(1); })`.

**6. Fuzzy discovery has a silent global cutoff with no resumption.** `findFuzzyCandidates` stops scanning entirely once `batchCap` (1000) is hit (`src/matching/matcher.js:168-169`), iterating brand groups in first-seen corpus order, and whole brands above `FUZZY_BRAND_GROUP_MAX_SIZE` are skipped (`matcher.js:163`) — so `matching-cli --fuzzy` over the 38k-product corpus scores only an arbitrary first slice, with no cursor to continue. The evidence-hash work (3764f4d) stabilized existing pairs but discovery coverage is still corpus-order-dependent. Fix: make the cap per-brand-group or per-batch with an explicit resume offset the CLI exposes.

**7. `parseQuantity` never cross-normalizes unit families, so the quantity bonus misses obvious equivalents.** `src/matching/fuzz.js:19-28`: `500g` vs `0.5kg`, `500ml` vs `0.5l`, and `ea` vs `each` all compare unequal, deflating scores for genuinely identical products; also the empty-tokens early return in `jaccardSimilarity` (`fuzz.js:8-9`) is redundant with the `unionSize === 0` guard. Fix: normalize to a base unit (g/ml/each) before comparing.

**8. `SPNA_FALLBACK_ROUTES` typo, and the SPA route vocabulary is server-side hardcoded with no shared owner.** `src/app/server.js:34` — a new client route hard-refreshes to 404 unless this list is hand-edited. Fix: rename to `SPA_FALLBACK_ROUTES` and derive from (or document alongside) the client router manifest.

## Verified non-issues (checked, deliberately not filed)

- **Auth username case asymmetry is backstopped**: register preserves case but `idx_users_username_norm ON users(LOWER(username))` (`migrations/app/001_app_auth.sql`) plus `getUserByUsername` LOWER matching (`app-db.js:54-57`) make login-case-insensitivity and case-collision rejection both correct; the `'UNIQUE'` message match catches both indexes.
- **Startup rebuild cannot build breadth from the stale July jsonl**: `resolveProjectionPath` returns breadth only when it `existsSync` (`server.js:237-242`), so the rebuild branch can only ever write `prices.db` — the pairing the docs describe. Two-DB boundary intact (app.db opened only by `AppDatabase`).
- **ProjectionReader** fail-closed/retry semantics match the #178 rule; `#reopen` opens-before-close so no handle window; `cacheIdentity` composition is sound.
- `_normalizedBrand`'s sibling `_tokens` IS genuinely used (fuzz.js:33-34). `evidenceHashForGtin`'s `?? String(gtin)` fallback (`matcher.js:42`) is unreachable given grouping precondition — cosmetic dead branch, folded into finding 3's cleanup.

## What I did not look at

- `src/server/handlers/*`, `public/`, `scripts/` (beyond matching-cli as caller), `src/analytics.js`, `src/sqlite/*` beyond the seams named above — covered by the 09-30/10-01 waves.
- `test/app/auth.test.js`, `feed.test.js`, `projection-reader.test.js` bodies (only confirmed which seams they exercise via grep).
- Live DB state (row counts taken from AGENTS.md, not re-measured); runtime behavior of `node:sqlite` transaction resolution (finding 4 recommends the test that would settle it).
- Anything in `retailers/`, `ops/`, `tools/`, `docs/` beyond project-map.
