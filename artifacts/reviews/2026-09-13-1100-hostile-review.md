# Hostile review — 2026-09-13 11:00 (unattended, read-only)

Scope: commit 27a837d (primary), 95a1575 (secondary). Time-box 15 min.
Method: `git show` both commits; read requeue loop, `withRetryRounds`, `#request`,
`runWave`, `fetchPage`, manifest writer; greps for every `nonRetryable` producer
and `withRetryRounds` caller; ran the three touched test files.

**Receipt file not written** (artifacts/automation-receipts/) — the dispatch
instruction limited writes to this report only.

## Commit 27a837d — walker-level fail-fast for deterministic 4xx

**Verdict: APPROVED** (minor follow-ups below; no blocker).

### Verified correct

1. **nonRetryable scoping.** `src/adapters/foodstuffs-mobile.js:229-231` marks
   only `status < 500 && status !== 429`. Exhausted 5xx/429: on the final
   attempt the retryable branch (`:206-209`) falls through to `!response.ok`
   (`:219`) and the error is left **unmarked** — so the walker still requeues
   it. Adapter test proves the full budget burn: `attempts === 3`
   (1 + RETRYABLE_ATTEMPTS=2, `foodstuffs-mobile.js:23,190`) and
   `caught.nonRetryable === undefined`
   (`test/adapters/foodstuffs-mobile.test.js:322-344`).
2. **Flag propagation is real, not test-mocked end-to-end.** `#request` throws
   the flagged error → `fetchPage` is a pass-through
   (`scripts/foodstuffs-mobile-breadth.js:370-376`) → `runWave` pushes the raw
   rejection reason (`:408`: `failed.push({ thunk, error: result.reason })`)
   → walker branch `:646-658`. No error wrapping anywhere on the path.
3. **BREADTH-17 catch-up rounds intact for 5xx/network.** Only
   `error?.nonRetryable` diverts to incomplete (`breadth:646-658`); everything
   else still hits the requeue logic (`:659-678`). Pre-existing 5xx-requeue
   test asserts real sleeps (`test/foodstuffs-mobile-breadth.test.js:275-286`),
   and the tree-rounds test uses a `"500"` error so the new
   `withRetryRounds` fail-fast cannot shorten it (`:315-334`, treeCalls === 2).
4. **`withRetryRounds` fail-fast correct.** `scripts/lib/crawler.js:142`
   rethrows before the round increment and before `sleep`; new test asserts
   `calls === 1` and `sleeps === []` (`test/crawler.test.js:412-427`). Only
   producer of the flag is the mobile client (grep: 3 sites), so other
   collectors (freshchoice `withRetryRounds` callers) are unaffected.
5. **incompleteNodes manifest shape.** New entries
   (`breadth:651-656`) carry the identical field set as the existing
   `page-failed` entries (`:672-677`): `path`/`depth` (`length-1`)/`reason`/
   `error`. Manifest writer passes them through verbatim (`:1002-1004`); the
   health gate reads only the `incompleteCoverage` boolean (`:962-980`), so
   the new `page-failed-deterministic` reason string is additive and safe.
6. **Walker test is not vacuous.** `DEFAULT_PAGE_RETRY_ROUNDS = 2`
   (`breadth:63`), so without the new branch the page would be requeued twice
   (pageCalls 3); the test asserts `pageCalls === 1`
   (`test/foodstuffs-mobile-breadth.test.js:289-313`), and the scripted error
   is thrown from the client-stub boundary, so it flows through the real
   `fetchPage`/`runWave`/walker chain.
7. **Budget stop / circuit breaker interactions unchanged.** Budget stop
   breaks at `breadth:625-628`, *before* the failed loop — the nonRetryable
   branch cannot fire on a budget-stopped wave. Circuit breaker still counts
   4xx failures (`:409`, threshold 5 at `:413`/`:58`) exactly as before this
   commit (the client already failed fast on 4xx pre-commit), and the
   circuitOpen break (`:630-638`) discards `wave.failed`, so no
   double-processing.

### Findings

- **MINOR — 408/425 are transient but scoped "deterministic".**
  `foodstuffs-mobile.js:229` marks any 4xx except 429; 408 Request Timeout
  (and 425 Too Early) are transient, yet one 408 now spends zero walker
  rounds (`breadth:646`) and fail-fasts a 408 tree fetch (`crawler.js:142`).
  Worst case is a visible unhealthy store (`breadth:962-980`), not silent
  loss; rare for this API. Consider a small transient-4xx exclusion list.
- **MINOR — 401 semantics: "deterministic" is defensible but the root cause
  is unhandled.** `#authenticate` caches by `expiresAt` only and never
  invalidates on 401 (`foodstuffs-mobile.js:165-167,182`), so a
  revoked-but-unexpired token 401s every request; requeueing wouldn't help
  (same cached token) until the breaker opens at 5 consecutive failures
  (`breadth:409,413`). Pre-existing; this commit hardens the symptom, not
  the cause. A token-invalidate-on-401 would make 401 retryable honestly.
- **INFO — pre-existing:** a budget-stop wave drops `wave.failed` without
  recording incomplete paths (`breadth:625-628`). Untouched here.
- **INFO — test gap:** no direct `nonRetryable === true` assertion for a 404
  through the client; `attempts === 1`
  (`test/adapters/foodstuffs-mobile.test.js:305-322`) proves it indirectly
  (an unmarked 404 would burn 3 attempts). No single raw-404→incompleteNodes
  end-to-end test; layer-wise coverage is adequate.

## Commit 95a1575 — docs agent config edits

**Verdict: MINOR** — real contradiction, already repaired by 1179182.

- **Docs contradicting docs:** 95a1575 added to AGENTS.md and
  `docs/agent/automation-receipts.md` the claim that receipt `status` must be
  `success`/`partial`/`failed`, while the same file's pre-existing table
  (`docs/agent/automation-receipts.md:43`) defines
  `success`/`meaningful-progression`/`honest-stop` — "the convergence labels
  ARE the schema values". Follow-up commit 1179182 ("align receipt JSON enums
  with the scheduler schema (v1) — fix wrong status/failure_class/time_box
  vocab from 95a1575") landed during this review and fixed AGENTS.md:31-33
  and the automation-receipts paragraph (now :29-33). Tree is consistent.
- **verification.md row checked, no contradiction:** docs-only row runs
  `git diff --check && npm run check && npm test`
  (`docs/agent/verification.md:22`); `npm run check` exists
  (`package.json:46`).
- The bundled report artifact
  (`artifacts/reviews/2026-09-13-1100-config-review.md`) is an artifact, not
  code — no contradiction check applicable.

## Verification run

`node --test test/crawler.test.js test/adapters/foodstuffs-mobile.test.js
test/foodstuffs-mobile-breadth.test.js` → **90 pass / 0 fail** (160 ms).
