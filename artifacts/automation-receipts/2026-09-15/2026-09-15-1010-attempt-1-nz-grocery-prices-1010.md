# Automation receipt — 2026-09-15-1010 (attempt 1) — nz-grocery-prices

Run identity: run_id `2026-09-15-1010`, attempt 1 — derived per
docs/agent/automation-receipts.md (job tag `nz-grocery-prices-1010`, NZ date
2026-09-15); the scheduler does not inject these fields.

{"schema_version":1,"run_id":"2026-09-15-1010","attempt":1,"status":"success","failure_class":"none","time_box":"overrun-with-reason","started_at":"2026-09-15T08:28:26+12:00","finished_at":"2026-09-15T09:35:00+12:00","next_action":"next wave claims #85 (port ikea to the shared paced seam, spec in ticket), #86/#87 (verified Strong fixes), #89 (evaluate uncapped Hydrogen Shopify stores); #88 decided — implement readBodyText fallback cap; check the 2026-09-16 05:00 health line for the #84 first-try improvement; config-review session-mining follow-up #53 stands for 2026-09-17","evidence":[{"path":"data/logs/nz-grocery-retailers.health.jsonl","kind":"check"},{"path":"artifacts/reviews/2026-09-15-1010-hostile-review.md","kind":"check"},{"path":"docs/agent/reports/quick-scan-20260915.md","kind":"artifact"},{"path":"artifacts/automation-receipts/2026-09-15/2026-09-15-1010-attempt-1-nz-grocery-prices-1010.md","kind":"artifact"}]}

## Collection health (checked first): HEALTHY — #82 pacing fix recovered first-attempt success

Nightly `2026-09-15-0500` (stamp 2026-09-14T17:00Z): 250 attempted, **166 ok
first try** (yesterday: 99), 84 first-try failures — all the systemic
`shopify /products.json page 1 failed: 429` class, i.e. exactly ticket **#84**
(cross-process per-IP burst; no new ticket warranted). Catch-up capped at
catchupMax=60 retried 60, healed 54, 30 final failed → okFraction **0.88 ≥
0.8**, healthy:true, streak 1. importFailed 0, 68,790 observations, 5,258
appended.

## Playbooks (admission under 3-child budget)

- quick-scan: **complete** — delta scan of yesterday's not-looked-at areas
  (matching, server internals, breadth crawler/retry) by a luna child;
  report at docs/agent/reports/quick-scan-20260915.md with 3 evidence-backed
  findings (2 Strong verified by the coordinator, 1 worth-exploring).
- config-review: **skipped/deferred to next wave** — child budget spent on
  #84 implementation + the required hostile review; session-mining follow-up
  #53 already scheduled 2026-09-17 (concrete checkpoint).

## Tickets

- #84 claimed (evaluation comment first: 84 first-try 429s justify the cap;
  catchupMax stays 60), **implemented, committed `45ccf3e`**, hostile review
  FIX-FIRST verdict fully reconciled (fixes in `ec73ade`), then **CLOSED**.
- #89 created after the review's classification MINOR (evaluate-first):
  Shopify-platform stores without the `_lib/shopify` chain (moore-wilsons,
  unity-books) run uncapped.
- #85 decided: **port ikea to the shared paced seam** — decision + port spec
  posted as a comment; stays open for the next wave to claim (its stated
  todo was "decide first"; implementation explicitly NOT this wave's todo).
- #86 created (Strong, verified): server.js `#finalizeResponse` serializes
  undefined `_requestId` — latent ReferenceError on the documented
  cookie-only no-body handler shape (src/server/server.js:297-301, :489).
- #87 created (Strong, verified): matcher evidence hashes hash product A
  before B in argument order while pair IDs are canonicalized — confirmed
  pairs churn when discovery order flips (src/matching/matcher.js:13-47).
- #88 created (evaluate-first): `.text()` fallback in readBodyText bypasses
  the documented maxBytes cap (src/adapters/fetch-with-retry.js:51).

## Commits

- `45ccf3e` fix(collection): cap concurrent Shopify children in the nightly
  rotation (#84) — scripts/retailers-nightly.js + focused tests.
- `ec73ade` fix(collection): review follow-ups for #84 — non-vacuous lane-
  cap test, numeric flag fallback.
- docs commits: 4462b3a + 213adb3 (progress + checkpoint) and the final
  reconciliation commit (command-map nightly row #84 landed, HANDOFF
  2026-09-15 status, quick-scan report, this receipt, review report).

## Reviews

- 1 hostile review child (deepseek-v4.1-flash direct route, `opencode2 run
  --auto`), read-only, scoped to `45ccf3e`. Report:
  artifacts/reviews/2026-09-15-1010-hostile-review.md. **Verdict FIX-FIRST,
  fully reconciled:**
  - Test honesty FIX-FIRST: the lane test used
    concurrency===shopifyConcurrency===2, so a cap-ignoring mutant passed
    vacuously → fixed in `ec73ade` with deliberately different limits (3 vs
    2) and peak-exactly assertions on both lanes.
  - MINOR silent-drop hole: non-numeric `--shopify-concurrency` became NaN
    → zero workers, slugs attempted but never collected → fixed in
    `ec73ade`: parseArgs falls back to the default for any non-finite
    numeric flag (root fix across all numeric flags).
  - MINOR classification: verified roster-accurate (454/497 true, 0 false
    positives); 2 uncapped Hydrogen stores → ticketed as #89.
  - MINOR behavior: ~2× Shopify-window wall time + 4→6 children accepted
    (no wall-clock budget; measured against tomorrow's nightly).
  - Doc drift APPROVED.
- #84 CLOSED with the reconciliation comment. #88 decided: worth doing,
  stays open as the implement-todo (readBodyText fallback cap + scoped doc
  claim).
- Quick-scan child (luna) findings became tickets #86/#87/#88 rather than
  review verdicts; coordinator verified the two Strong findings against
  source before filing.
- Quick-scan child (luna) findings became tickets #86/#87/#88 rather than
  review verdicts; coordinator verified the two Strong findings against
  source before filing.

## Verification

- `npm run check` rc=0. Focused: node --test test/retailers-nightly.test.js
  13/13 (3 new: slugUsesShopify classification incl. indirect import +
  missing dir; two-lane cap + stagger behavior; --shopify-concurrency
  default/flag). Full `npm test` not run this wave (foreign lane still holds
  in-flight dirty files in retailers/_lib + test/retailers: estar-category,
  jsonld-pdp, magento-graphql; untouched, read-only triage only).

## Blockers / incomplete / next action

- failure_class: none (one quick-scan dispatch died pre-launch on a missing
  artifacts/reports/ redirect dir; re-dispatched clean — friction journaled).
- time_box: overrun-with-reason — checkpointed at the 50-min mark (receipt
  committed 213adb3), then the admitted hostile review child landed and its
  FIX-FIRST verdicts were reconciled + closed before ending the wave
  (finished ~09:35 NZST).
- Incomplete: nothing admitted. Deferred by admission: config-review → #53
  (2026-09-17); #85 port, #86/#87 fixes, #88 implementation, #89 evaluation
  are open tickets with exact scope for the next wave.
- Next action: next wave claims #85/#86/#87; check the 2026-09-16 05:00
  health line for the #84 first-try improvement.
