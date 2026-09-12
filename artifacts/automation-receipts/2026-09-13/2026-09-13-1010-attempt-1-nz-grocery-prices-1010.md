# Automation receipt — nz-grocery-prices-1010

{"schema_version":1,"run_id":"2026-09-13-1010","attempt":1,"status":"success","failure_class":"none","time_box":"overrun-with-reason","started_at":"2026-09-13T10:10:48+12:00","finished_at":"2026-09-13T11:05:00+12:00","next_action":"Next wave claims #75 (walker-level 4xx fail-fast + comment/flag cleanup), evaluates #73, investigates #74; #53 follow-up due 2026-09-17.","evidence":[{"path":"artifacts/automation-receipts/2026-09-13/2026-09-13-1010-attempt-1-nz-grocery-prices-1010.md","kind":"artifact"},{"path":"data/logs/nz-grocery-breadth.log","kind":"check"},{"path":"data/logs/nz-grocery-breadth.health.jsonl","kind":"check"},{"path":"artifacts/reviews/2026-09-13-1010-quick-scan.md","kind":"artifact"},{"path":"artifacts/reviews/2026-09-13-1010-config-review.md","kind":"artifact"},{"path":"artifacts/reviews/2026-09-13-1010-hostile-review.md","kind":"artifact"}]}

- run_id: 2026-09-13-1010, attempt: 1
- started_at: 2026-09-13T10:10:48+12:00
- finished_at: 2026-09-13T11:05+12:00
- status: success (review reconciled; one review follow-up deferred to #75)
- class: standard, time box 50 min, cutoff 45 min; child budget max 3 total / 3 active

## Collection health — VERIFIED HEALTHY (no-change)

Night 2026-09-13 (run start 2026-09-12T15:30:04Z): all five retailers exit=0,
healthy=true, incompleteCoverage=false, error=null:

| retailer | uniqueProducts | notes |
|---|---|---|
| paknsave | 11070 | prior night's external 500 did not recur |
| warehouse | 1031 | |
| newworld | 13764 | clamp-drill warnings only (expected behavior) |
| woolworths | 17266 | no manifest by design (summary shape has no manifestPath) |
| freshchoice | 3142 | |

Gate: `data/logs/nz-grocery-breadth.log` ends `streak=1/3 lastNight=2026-09-13`,
`healthy nights (newest first): 2026-09-13`, `overall=0`.
Evidence: `data/logs/nz-grocery-breadth.health.jsonl` lines at 2026-09-12T15:30:04Z,
`data/logs/nz-grocery-breadth.log`. Night 2026-09-12 failure (paknsave 500) was
independent and pre-dates landed fix #33 — not retried (deterministic-failure rule).

## Playbook admission (finite profile)

- quick-scan — ADMITTED (child 1, background, luna route, read-only report)
- config-review — ADMITTED (child 2, background, luna route, direct doc edits)
- hostile review round — RESERVED (child 3, glm route, on wave's scoped commits)

## Progress log

- 10:10 wave started; collection verified healthy (evidence above).
- 10:12 dispatched child 1 (quick-scan, exec_1a756df2) + child 2 (config-review, exec_ce8a38bb), both background luna routes.
- 10:14 baseline `npm run check` rc=0; tracker reachable, open issues #51–#70.

## Findings → tickets

- #71 (Strong, implement): foodstuffs-mobile `#request` retried deterministic
  4xx — VERIFIED in code (src/adapters/foodstuffs-mobile.js:217-231).
- #72 (Strong, implement): auto_gtin evidenceHash hashed raw GTINs while
  matching normalizes — VERIFIED (src/matching/matcher.js:13-19,45-52;
  churn via orchestrator.js:58-77). findSourceIdMatches groups raw + hashes
  raw (consistent) — out of scope by design.
- #73 (Worth exploring, evaluate): pacing duplication across breadth clients
  (foodstuffs-mobile.js:84-91 vs freshchoice-breadth.js:94-106) — deferred,
  evaluate-framed.
- quick-scan finding 3 (private.js rateLimit clock) = existing open #52; no
  new ticket (cross-linked in quick-scan report).
- #74 (review, investigate): full-suite flake — private-api.test.js:160
  'wrong password' got 200 once under load; isolation + rerun green. Cause
  unknown; investigate-framed ticket with evidence.
- #75 (from hostile review, implement): breadth walker still requeues
  deterministic 4xx pages (foodstuffs-mobile-breadth.js:640-649); false
  "ONE owner" comment (foodstuffs-mobile.js:183); nonRetryable mislabeled on
  exhausted 5xx (foodstuffs-mobile.js:225). Deferred past cutoff with exact
  next action in the ticket.

## Commits

- adf98e7 fix(adapters): fail fast on deterministic 4xx; 5xx/429 retry (#71)
- 6132f03 fix(matching): evidenceHashForGtin hashes normalized GTINs (#72)
- e1c66cb docs: config-review — HANDOFF pointer fixes, README installer sync,
  quick-scan + config-review reports committed
- (final) docs(receipts): this receipt + HANDOFF snapshot + hostile-review
  report

## Reviews

- Child 3 hostile review (glm route, openrouter/z-ai/glm-5.3-flash) of
  adf98e7 + 6132f03: **adf98e7 APPROVED** (5 minors, none blocking),
  **6132f03 APPROVED** (migration safety verified end-to-end). Report:
  artifacts/reviews/2026-09-13-1010-hostile-review.md. Reconciled: #71/#72
  closed with verdict comments; minors → #75.

## Verification

- `npm run check` rc=0 (baseline + after each fix).
- Focused: test/adapters/foodstuffs-mobile.test.js 31/31; test/matching/
  matcher.test.js + orchestrator-batching.test.js 24/24.
- Full `npm test`: first run 1065 tests / 1 fail (#74 flake, ticketed);
  immediate rerun 1065/0 rc=0.

## Blockers / incomplete / next action

- Failure class: none (one transient full-suite test flake captured and
  ticketed as #74; suite green on rerun).
- Time-box note: overrun-with-reason — the hostile review child returned at
  the 10:55 cutoff boundary; reconciling its verdict (ticket closes, HANDOFF,
  this receipt) was required before ending and ran ~10 min past nominal.
- Incomplete: #75 implementation (walker-level 4xx fail-fast + comment/flag
  cleanup) — deferred at cutoff; exact scope in ticket. #73 evaluation and
  #74 investigation open for a future wave.
- Next action: next wave claims #75 (implement), then evaluates #73 and
  investigates #74; config-review follow-up #53 (verify friction stopped)
  remains scheduled for 2026-09-17.
