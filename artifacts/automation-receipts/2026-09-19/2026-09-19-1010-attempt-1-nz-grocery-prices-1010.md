# Automation receipt — 2026-09-19 run 1010 attempt 1 (nz-grocery-prices)

started_at: 2026-09-18T22:10:57Z (local 2026-09-19 10:11 NZST)
finished_at: 2026-09-18T22:58:40Z (local 2026-09-19 10:58 NZST; 47 min wall, within the 50 min box)

{"schema_version":1,"run_id":"2026-09-19-1010","attempt":1,"status":"meaningful-progression","failure_class":"none","time_box":"completed-within-budget","started_at":"2026-09-18T22:10:57Z","finished_at":"2026-09-18T22:58:40Z","next_action":"Next wave (1010, 2026-09-20): (1) read the 2026-09-20-0500 rotation: baby-factory/whitcoulls/glassons are the first live test of the estar UA override (dac33da) — if empties return, reopen #126; if clean, the 2026-09-18 estar incident is fully closed. (2) Retry the hostile seat (deepseek-direct, deepseek/deepseek-flash) once over dac33da — it failed Insufficient Balance again today (4th wave running); if dead, defer again, never substitute. (3) Add the two review-pinned test cases: malformed-stamp -> nzDate returns null (test/breadth-pilot-gate.test.js), and catchup:0 still emits the 429-window line (test/retailers-nightly.test.js, parametrize run429Fixture catchup). (4) #94 third /%zz site (src/app/server.js static fallback) — standing claim marker posted; claim or re-defer. (5) config-review broader session-mining remains deferred (#122 owner-gated).","evidence":[{"path":"artifacts/automation-receipts/2026-09-19/2026-09-19-1010-attempt-1-nz-grocery-prices-1010.md","kind":"artifact"},{"path":"data/logs/nz-grocery-retailers.health.jsonl","kind":"check"},{"path":"data/logs/nz-grocery-breadth.health.jsonl","kind":"check"},{"path":"artifacts/reviews/2026-09-19-1010-ordinary-review-ddff13b-51c71f9-8b0771b.md","kind":"artifact"},{"path":"artifacts/reviews/2026-09-19-1010-test-honesty-review-ddff13b-51c71f9-8b0771b.md","kind":"artifact"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/126","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/127","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/101","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/113","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/92","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/94","kind":"ticket"}]}

## Checkpoints

- 10:11 wave start. Playbooks admitted: collection-health first, hostile-review reconciliation (deferred ×3), #94 claim-or-defer, bounded config-review, delta quick-scan. Foreign #60/#61 lane (6 dirty files) untouched, checked read-only (its WIP test jsonld-superliquor.test.js:98 still fails, unchanged — lane NOT landed).

## Checkpoint 10:15 — collection health: HEALTHY on both rotations

- Breadth 2026-09-19 03:30 NZST: all 5 lanes healthy; paknsave first crawl aborted on a tree-endpoint 500 and the #33 catch-up retry healed it (gate judges last line). Gate streak 7/3 (7 consecutive healthy nights).
- Non-grocery 2026-09-19-0500: healthy:true, okFraction 0.988 (247/250 ok, 0 failed, 0 timeout, 3 empty), importFailed:0, +10,478 observations, streak 1. Zero 429s, zero retries, no 429-window line — #92's escalation (8b0771b) was not needed: the incident did not recur (63 hard fails → 0).

## Checkpoint 10:30 — new incident diagnosed: estar platform blocks browser UAs (#126)

- The 3 empties (liquorland, postie, number-one-shoes) are all eStar/Black Pepper platform clients, all failing with HTTP 406 on every category page 1 — new since the 2026-09-17 rotation (all three ok with 110/292/83 obs then). Deterministic; no retries per wave rules.
- Probe matrix (curl, bounded): 406 for Chrome 139/145/150, Firefox 143, Safari 18.4 UAs — with and without full client-hint headers; 200 for empty UA and curl UA, returning the real window.category payload (postie /mens 1,066,620 bytes). => the edge challenges any browser-claiming UA; not TLS-bound (curl TLS + browser UA still 406s).
- Ticket #126 filed; number-one-shoes rebrand observation ticketed as #127 then corrected and closed (origin already pointed at numberoneshoesandhannahs.co.nz since creation 9d686e7 — the failure was the same UA rule on the new domain).

## Checkpoint 10:47 — #126 implemented, verified, committed

- dac33da: `retailers/_lib/estar-ua.js` (empty-string ESTAR_USER_AGENT + probe evidence) + the 6 family index.js pass `userAgent: ESTAR_USER_AGENT` before the `...options` spread (caller override preserved). Global BROWSER_UA untouched (244 healthy slugs).
- Live verification through the real Node collector path: postie 298, liquorland 110, number-one-shoes 86 observations — historical healthy ranges (liquorland skips two 404 categories, matching its Sep 17 shape).
- Checks: npm run check rc=0; `node --test "test/retailers/*.test.js"` 85/86 — the 1 failure is the foreign #60/#61 WIP test (pre-existing, documented).

## Checkpoint 10:55 — reviews reconciled (first successful review round in 4 waves); #101/#113/#92 closed

- Dispatches: hostile seat deepseek-direct → `Insufficient Balance` (provider-failure, 4th consecutive wave; classified, deferred, no retry loop, no substitution). Ordinary-review seat luna → SUCCESS. Test-honesty seat openrouter-deepseek-v4-flash → SUCCESS.
- Verdicts — luna: ddff13b APPROVED; 51c71f9 FIX-FIRST (gate nzDate default-arg throws RangeError on malformed stamps before the NaN guard — confirmed by code read); 8b0771b FIX-FIRST (429-window line trapped inside `if (opts.catchup ...)` contradicting the documented contract — confirmed; stale "healed 49%" comment conflates coverage with efficacy — confirmed; command-map drift — confirmed). test-honesty: all three APPROVED, one MINOR (cached-response test:223 asserts reserved.headers where it means arr.headers — confirmed by code read).
- 11088ca: all five findings fixed (gate validates before deriving offset — proven nzDate("not-a-date") → null, valid → 2026-09-19; window line emitted regardless of catchup; comment corrected; command-map documents waves + window line; assertion reads arr.headers). Checks: npm run check rc=0; the three touched test files 40/40.
- Closures with evidence comments: #101 (double-APPROVED, MINOR fixed), #113 (FIX-FIRST fixed + proven), #92 (implemented + live-verified 0-429 night + FIX-FIRST items fixed; rotate criteria not triggered). #94: defer disposition posted (standing claim marker).

## Final — wave outcome

### Playbooks
- collection-health: **complete** — healthy night verified on both rotations; one new correlated incident (#126) diagnosed and fixed end-to-end same wave.
- quick-scan: **complete (delta scope)** — 3 commits since the last scan, all double-lens reviewed with all findings reconciled; no additional findings surfaced.
- config-review: **partial** — docs-drift fix landed (command-map nightly row); broader session-mining deferred again (#122 owner-gated; next-wave checkpoint in next_action).
- Improvement pass: **complete** — two commits, three ticket closures, one corrected closure.

### Tickets
- Created: #126 (estar UA block — implemented, open for one watch night), #127 (shoes rebrand — corrected, closed not-planned).
- Closed: #101, #113, #92, #127. Updated: #94 (defer disposition), #126 (landed comment).

### Commits
- dac33da — fix(retailers): estar family sends empty UA (#126).
- 11088ca — fix(scripts): review reconciliation for 51c71f9 + 8b0771b lenses.

### Reviews
- deepseek-direct hostile seat: FAILED (provider-failure, Insufficient Balance ×4 waves) — deferred.
- luna ordinary review: SUCCESS — APPROVED / FIX-FIRST / FIX-FIRST (all reconciled).
- openrouter-deepseek-v4-flash test-honesty: SUCCESS — APPROVED ×3, one MINOR (fixed).

### Blockers / incomplete
- Blocker (one): the hostile-review seat remains provider-dead (Insufficient Balance, 4th wave) — owner-side billing; deferred per route policy.
- Incomplete (all checkpointed in next_action): hostile round over dac33da; two review-pinned test cases (malformed-stamp; catchup-0 window line); #94 third site; config-review session-mining; estar watch on tonight's rotation (baby-factory/whitcoulls/glassons first live test of the UA override).
- Foreign #60/#61 lane: untouched, still not landed (WIP test still fails). docs/agent/*: command-map.md updated in 11088ca; no other agent-doc changes needed.
