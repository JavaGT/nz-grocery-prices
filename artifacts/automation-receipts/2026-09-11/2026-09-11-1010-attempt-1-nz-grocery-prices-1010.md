# Automation receipt — nz-grocery-prices-1010

{"schema_version":1,"run_id":"2026-09-11-1010","attempt":1,"status":"success","failure_class":"none","time_box":"completed-within-budget","started_at":"2026-09-10T22:10:36Z","finished_at":"2026-09-10T22:56:30Z","next_action":"verify at next nightly run that an unhealthy woolworths lane names its failing department/page via coverageReasons; verify 2026-09-17 config-review follow-up (#53)","evidence":[{"path":"data/logs/nz-grocery-breadth.health.jsonl","kind":"check"},{"path":"data/logs/nz-grocery-breadth.log","kind":"check"},{"path":"scripts/woolworths-breadth.js","kind":"artifact"},{"path":"test/woolworths-breadth.test.js","kind":"check"},{"path":"docs/apis/woolworths.md","kind":"artifact"},{"path":"artifacts/automation-receipts/2026-09-11/2026-09-11-1010-attempt-1-nz-grocery-prices-1010.md","kind":"artifact"}]}

Run identity: scheduler job tag `nz-grocery-prices-1010`; the scheduler injected no
explicit run_id/attempt, so the scheduled local time (2026-09-11 10:10 NZST, UTC+12)
and attempt 1 (first run, no recovery) are recorded. Friction journaled:
`~/.config/opencode/pain-journals/nz-grocery-prices.md` (2026-09-11 line).

## Status: SUCCESS (within 50-min budget, admission cutoff respected)

## Collection health — verified, mixed night, verdict delivered

Night 2026-09-10T15:30:00Z (= 2026-09-11 03:30 NZST), overall exit=1:

- warehouse: healthy (1,031 products, 34 obs).
- paknsave / freshchoice: exit=0 tiny/skip crawls — BY DESIGN (streak-gated
  Foodstuffs cadence; full crawl happened the prior night, 11,079 / 3,149 products).
- newworld: exit=1 — Foodstuffs mobile API 500 on category bootstrap, 5/5 retries
  failed, 0 products. EXTERNAL recurrence; ticketed as #33 (BREADTH-17); updated
  #33 with occurrence 4-of-6-nights (comment 5626189514). Not retried
  (deterministic-failure ban).
- woolworths: exit=1, `incompleteCoverage=true` (15,319 products vs 17,099–17,277
  on the 7 prior nights; 140 pages vs 154–167; budget 141/400 unused; no error/warning).
  Root observability gap: the four `incompleteCoverage` trip sites recorded no
  reason, making the failure undiagnosable without a banned live re-crawl.

## Playbooks

- quick-scan: COMPLETE — deep walk of the fortnight's live hotspot (collector +
  nightly driver + health journal) produced 1 new finding (#54); other hotspots
  (public.js 469-line churn, rate-limit clock) already carry open ticketed findings
  (#50, #52, PERF2/3, IA series) — not re-litigated. No further findings within
  the bounded window.
- config-review: COMPLETE — pain journal mined (1 prior line, already ticketed #51);
  1 new scheduler-receipt friction journaled; #53 follow-up (2026-09-17) stands as
  the verify-friction-stopped checkpoint.

## Tickets

- #54 CREATED + CLAIMED + FIXED: woolworths-breadth incompleteCoverage records no
  reason → `coverageReasons` diagnostics (comment 5626209472 records impl + review).
- #33 UPDATED: occurrence 4 of the transient-500 pattern (evaluate-only ticket, unchanged scope).
- No tickets closed; no findings left report-only.

## Commits

- 6954576 fix(collectors): coverageReasons when woolworths breadth flags incompleteCoverage (#54)
- (pending at write time) docs commit: woolworths.md summary-shape sync, test spacing tidy, this receipt.

## Reviews dispatched

- 1 reviewer (opencode2 run --auto, read-only, build/mimo-v2.5-free) on 6954576:
  verdict **APPROVED**, 1 MINOR (empty-page + page-cap reasons can co-fire for one
  page — factually true, accepted for v1, noted on #54). Reconciled: no BLOCK/FIX-FIRST.

## Focused checks

- `node --test test/woolworths-breadth.test.js` — 6/6 pass (4 trip sites + healthy-shape).
- `npm run check` — pass.
- Summary consumers verified tolerant: nightly driver extracts named fields only;
  forensics dump prints full summary (where coverageReasons surfaces); breadth-report reads named fields.

## Failure class / blockers / incomplete work

- failure_class: none. Blocker: none.
- Incomplete / deferred: the actual cause of last night's woolworths shortfall stays
  unknown until the next unhealthy night (the new diagnostics exist precisely for
  that); #33's catch-up-retry evaluation remains open as an evaluate-only ticket.
- Not looked at (quick-scan honesty): src/server/handlers/public.js internals,
  deal-materialization parity, matching/ — all covered by existing open tickets.

## Handoff

No in-flight children. Next action: watch the next nightly health line; if woolworths
is unhealthy again, read `coverageReasons` from `data/logs/nz-grocery-breadth.log`
forensics section and classify external vs our-side before touching code.
