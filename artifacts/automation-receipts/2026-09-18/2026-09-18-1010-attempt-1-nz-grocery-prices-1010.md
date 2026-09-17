# Automation receipt — 2026-09-18 run 1010 attempt 1 (nz-grocery-prices)

started_at: 2026-09-17T22:11:11Z (local 2026-09-18 10:11 NZST)
finished_at: 2026-09-17T22:48:00Z (local 2026-09-18 10:48 NZST; 37 min wall, under the 50 min box)

{"schema_version":1,"run_id":"2026-09-18-1010","attempt":1,"status":"meaningful-progression","failure_class":"provider-failure","time_box":"completed-within-budget","started_at":"2026-09-17T22:11:11Z","finished_at":"2026-09-17T22:48:00Z","next_action":"Next wave (1010, 2026-09-19): run the hostile review round over ddff13b and 51c71f9 (deepseek-direct seat first — it failed 'Insufficient Balance' today; the authorized OpenRouter seat for the same model failed with a transport error; if still dead, defer again, never substitute the model), reconcile, then close #101 and #113 on APPROVED. Claim-or-defer #94's third /%zz site (src/app/server.js:171 static-fallback, dispositioned on the ticket as belonging in #94). #92 decision is ripe: candidate 2 (requeue 429-failed slugs) recommended, needs owner call or a live-A/B plan; a 4th consecutive 429 night makes the cluster chronic. #122 (hook to hard-block bare-dir node --test) awaits owner evaluation. Check whether the foreign #60/#61 lane (6 dirty retailers/_lib files; its WIP test is the suite's only failure) landed green.","evidence":[{"path":"data/logs/nz-grocery-retailers.health.jsonl","kind":"check"},{"path":"data/logs/nz-grocery-breadth.health.jsonl","kind":"check"},{"path":"artifacts/automation-receipts/2026-09-18/2026-09-18-1010-attempt-1-nz-grocery-prices-1010.md","kind":"artifact"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/92","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/101","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/113","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/94","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/122","kind":"ticket"}]}

## Checkpoints

- 10:11 wave start; playbook admission: collection-health first, then bounded improvement pass (delta quick-scan + ticket-queue implementation per prior wave handoff); config-review deferred unless friction surfaces.

## Checkpoint 10:25 — collection health: UNHEALTHY night, one correlated incident

- Nightly 2026-09-18-0500: healthy:false, 184/250 ok (0.736 vs 0.8 floor), 63 hard failures, importFailed:0, +7,511 observations. All 126 failed collect lines = identical Shopify 429 signature; 123 distinct slugs; 63 never-healed are consecutive c–g; catch-up retry healed 60/123 (first direct measurement). Breadth: all lanes healthy; 3 empties = normal variance.
- Verdict: #92 cluster escalated (13→3→63 hard fails over 3 nights). No independent failure tickets — one incident, existing ticket. Escalation comment posted: issues/92#issuecomment-5721949937, with candidate ranking (2 → 1 → 3) and the live-A/B gate restated. Implementation stays gated (ticket's own rule).

## Checkpoint 10:46 — improvement pass: #101 implemented and committed

- #101 → ddff13b (src/server/server.js + test/server/server-cached-response.test.js only): evict-oldest loop replaces clear-all; constant comment corrected; eviction policy pinned by a hit-vs-miss test (handler invocation counts). Claimed before commit (issues/101#issuecomment-5721980026).
- Focused checks: npm run check rc=0; test/server glob 195/195 pass. Full npm test: 1138/1139 — the 1 failure is the foreign #60/#61 lane's WIP test (test/retailers/jsonld-superliquor.test.js:98, dirty worktree file, not committed state). Walked into the documented node --test bare-dir ban once (3rd strike; pain-journaled).
- Review: deepseek-direct seat failed provider-side (Insufficient Balance) → one transparent remap to the same model's configured OpenRouter seat, in flight.
- Dispositions posted per #98: #94 (/%zz static-fallback belongs in #94, deferred to next wave claim-or-defer, issues/94#issuecomment-5722000568); #113 (claimed-ready next wave, shared Intl offset helper plan, issues/113#issuecomment-5722000759).
- Foreign lane #60/#61: NOT landed — same 6 dirty files, its WIP test still fails. Untouched.

## Final — wave outcome

### Collection health: UNHEALTHY (one correlated incident, escalated)

- Nightly 2026-09-18-0500: healthy:false, 184/250 ok (0.736 vs 0.8 floor, streak 0), 63 hard failures, importFailed:0, +7,511 observations. All 126 failed collect lines share the identical signature `shopify /products.json page 1 failed: 429`; 123 distinct slugs hit the window (60 healed on the +300s catch-up retry — first direct measurement of the retry's ~49% heal rate); the 63 never-healed slugs are alphabetically consecutive (`coffee-collective` → `goodfor`, all c–g). Breadth: all lanes healthy; 3 empties = normal variance.
- This is #92's cluster escalated (13 → 3 → 63 hard fails over 3 nights) — ONE incident, no independent failure tickets. Escalation comment with candidate ranking (2 → 1 → 3) posted: issues/92#issuecomment-5721949937. Implementation stays gated per #92's own live-A/B rule.

### Playbooks

- Collection-health: **complete** (unhealthy night triaged, #92 escalated).
- quick-scan: **no-finding** (delta scope — zero commits after 08c758a since yesterday's full 2-child scan; yesterday's 18 findings #100–#117 remain the open queue; nothing re-litigated).
- config-review: **partial** — one material finding ticketed: #122 (docs-only ban failed a 3rd strike today; hook = the candidate, owner evaluates). Broader session/config mining deferred to next wave.
- Improvement pass: **complete** — two ticketed fixes implemented below.

### Implemented (claim → fix → focused check → commit)

1. **#101 → ddff13b** (src/server/server.js, test/server/server-cached-response.test.js): #bodyCache evicts the OLDEST entry past the cap instead of clear-all (token rotation no longer collapses the cache to one slot); stale constant comment corrected (it described the retired policy); eviction policy pinned by a hit-vs-miss test (handler invocation counts in the body). Checks: npm run check rc=0; `node --test "test/server/*.test.js"` 195/195. Claim: issues/101#issuecomment-5721980026; landed note: issues/101#issuecomment-5722012872.
2. **#113 → 51c71f9** (scripts/lib/nz-time-offset.js + nightly/breadth call sites + test/nz-time-offset.test.js): NZ offset derived from ICU per-INSTANT (12 NZST / 13 NZDT) instead of hardcoded +12 at module load; both env overrides preserved; helper accepts Date/epoch/ISO-string. Deadline-bounded (NZDT starts 2026-09-27). Checks: npm run check rc=0; focused set 67/67; full `npm test` 1142/1143 — the 1 failure is the foreign #60/#61 WIP test (test/retailers/jsonld-superliquor.test.js:98), pre-existing, not committed state. Notes: issues/113#issuecomment-5722062384.

### Reviews

- ZERO completed rounds. Dispatch 1: deepseek-direct seat → `Insufficient Balance` (provider-failure). Dispatch 2 (one transparent remap to the same model's authorized OpenRouter seat — no model substitution): transport error (provider-failure). Per route policy: classified, deferred, no retry loop. Hostile rounds for ddff13b + 51c71f9 = next wave's first action; #101/#113 stay OPEN until reconciled.

### Dispositions (per #98)

- #94: /%zz static-fallback boundary belongs IN #94 (third site of the same defect); deferred to next wave claim-or-defer — issues/94#issuecomment-5722000568.
- #113: claimed-ready plan posted, then pulled into this wave when budget allowed — issues/113#issuecomment-5722000759 (superseded by the in-wave comment).

### Foreign work observed (untouched)

6 dirty files from lane #60/#61 (retailers/_lib/* + test/retailers/*) remain uncommitted; its WIP test is the full suite's only failure. NOT landed. Never touched by this wave.

### Blockers / incomplete

- Blocker (one): no working review seat — provider-failure ×2 (Insufficient Balance / transport). Everything else proceeded.
- Incomplete: hostile reviews of ddff13b + 51c71f9 (next wave, exact action in next_action); #94 third site; #92 owner decision; #122 owner evaluation; config-review's broader session-mining.
- Hygiene: walked into the documented bare-dir `node --test` ban once (3rd strike) — pain-journaled and ticketed as #122. AGENTS.md lesson bullet added for the per-stamp-offset rule. No docs/agent/* changes needed (TZ env vars were never documented there; script headers carry them).

## Addendum — interactive follow-up (owner present, ~11:00–11:15 NZST): #92 implemented

- Owner ruled out other Shopify traffic on this IP and authorized implementing a fix + instrumentation, with rotate-out if it underperforms. Comments: issues/92#issuecomment-5722316787.
- **8b0771b** (scripts/retailers-nightly.js, test/retailers-nightly.test.js): 429 failures get up to `--catchup-429-max` (default 2) extra waves with doubling cooldowns (300s→600s→1200s); non-429 failures keep the single flat retry; `--catchup-429-max 0` restores prior behavior. Instrumentation: `at` (true wall clock) + `attempt` on every health line; new `phase:"429-window"` summary line (slugsHit, firstAt/lastAt, healedByAttempt, still429). Fixed a latent parseArgs camel-case digit bug the new flag exposed (`-429-` fell through to a dead `catchup-429Max` key).
- Focused checks: npm run check rc=0; test/retailers-nightly.test.js 17/17; full suite 1144/1146 — 1 foreign (#60/#61 WIP) + 1 NEW flake confirmed pre-existing and isolated: test/server/query-observations.test.js:97 (fixture ms-straddle; passes 3/3 alone) → ticketed **#123**.
- Review: third dispatch attempt for today also failed (`Insufficient Balance`). Deferred reviews now: ddff13b, 51c71f9, 8b0771b — next wave reconciles all three, then closes #101/#113 (+ #92 implementation stays live-gated on tomorrow's real night, not on review alone).
- Next wave adds: read the 2026-09-19-0500 `429-window` line; apply the rotate criteria posted on #92.
