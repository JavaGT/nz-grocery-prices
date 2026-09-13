# Automation receipt — 2026-09-14-1010 (attempt 1) — nz-grocery-prices

{"schema_version":1,"run_id":"2026-09-14-1010","attempt":1,"status":"meaningful-progression","failure_class":"none","time_box":"completed-within-budget","started_at":"2026-09-14T10:10:42+12:00","finished_at":"2026-09-14T10:49:30+12:00","next_action":"next wave implements #84 (runner-level Shopify child cap) and evaluates #85; verify tonight's 5am run shows first-attempt okFraction recovery; config-review follow-up #53 stands for 2026-09-17","evidence":[{"path":"data/logs/nz-grocery-retailers.health.jsonl","kind":"check"},{"path":"artifacts/reviews/2026-09-14-1010-hostile-review.md","kind":"check"},{"path":"docs/agent/reports/quick-scan-20260914.md","kind":"artifact"},{"path":"artifacts/automation-receipts/2026-09-14/2026-09-14-1010-attempt-1-nz-grocery-prices-1010.md","kind":"artifact"}]}

## Collection health (checked first): UNHEALTHY, root-caused, fixes landed

Nightly `2026-09-14-0500`: 250 attempted, 99 ok first try, **151 failed
first try — 100% Shopify stores**, uniform `shopify /products.json page 1
failed`; 60/60 healed on the slow serial catch-up; 91 never retried →
okFraction 0.636 < 0.8, healthy:false, streak 1. Failures were systemic
(Shopify shared-edge per-IP throttling during an unpaced burst), not
independent, so the wave root-caused instead of ticket-blitzing.
`shouldPace` treated the materialized `globalThis.fetch` as an injected
test seam, so no campaign crawl ever paced despite http.js documenting it.

## Playbooks

- quick-scan: **complete** — report at docs/agent/reports/quick-scan-20260914.md
  (4 ranked findings, "what I did not look at" section included).
- config-review: **partial (admitted micro-scope)** — created the missing
  `collection` GH label (every wave's `--label collection` failed silently),
  added the AGENTS.md lesson "campaign pacing is load-bearing", updated the
  command-map nightly row. Session-mining for further friction NOT done;
  #53 follow-up remains scheduled 2026-09-17.

## Tickets

- #82 created, claimed, **closed**: unpaced Shopify sweep (evidence +
  root cause in body).
- #83 created, claimed, **closed**: nightly health detail truncation hid
  status codes.
- #84 created (evaluate-first): runner-level cross-process Shopify
  throttle — checkpointed at cutoff with exact next-wave scope.
- #85 created (evaluate-first): ikea bypasses the paced shared seam.

## Commits

- `2d7c2db` fix(retailers): pace the real transport + platform-shared
  Shopify pace chain (#82)
- `d5b9a20` fix(collection): nightly health detail keeps the error tail (#83)
- `929e174` docs(agent): pacing lesson, command-map sync, quick-scan report
- `bda5904` fix(retailers): review follow-ups — mitre-10 400ms detail
  budget (keeps the paced sweep inside the 180s child timeout), key-pinning
  test, fallback-branch test, doc cleanup

## Reviews

- 1 hostile review child (deepseek-v4.1-flash route, `opencode2 run
  --auto`), both scoped commits, read-only: #82 core correct with one
  operational risk (mitre-10 +500ms pacing would breach the 180s child
  timeout — FIXED in bda5904), #83 correct, minors (untested branches,
  flaky margins, doc dup) — all addressed in bda5904. Report:
  artifacts/reviews/2026-09-14-1010-hostile-review.md. All verdicts
  reconciled before closing #82/#83.

## Verification

- `npm run check` rc=0 (baseline and after each fix commit).
- Focused: http-pacing + shopify + retailers-nightly 26/26 (×3 stable),
  then 33/33 incl. mitre-10 after review fixes.
- Full `npm test` not run this wave (foreign lane has in-flight dirty
  files in test/retailers: estar-category, jsonld-superliquor, magento-
  graphql — their #60 failure is that lane's in-flight work, diff does not
  touch pacing seams; read-only triage only, no foreign file touched).

## Blockers / incomplete / next action

- failure_class: none. time_box: completed-within-budget (finished
  10:49 NZST, cutoff 10:55).
- Incomplete: config-review session-mining (partial, above); #84
  implementation (deferred at cutoff — candidate design + test seam named
  in the ticket).
- Next action: next wave implements #84, evaluates #85, and checks
  tonight's 5am nightly health line for first-attempt recovery.
