# Quick-scan: 2026-09-27 NZDT transition readiness + delta docs check
Child A of automation run 2026-09-23-1010 attempt 2. Read-only sweep; report written to artifacts/reports/ (the only write). Note: HEAD moved to `1b91fc3` (2026-09-23T14:51:42+12:00, fix(server) Host header) mid-scan; analysis targets `b582200` state for docs and current worktree for scripts. Dirty files (retailers/_lib/*, test/retailers/*) untouched and not stamping-related.

## Findings (ranked strength x leverage)

### F1 - LOW (docs-vs-reality, introduced by b582200): 2026-09-23 02:01 mislabeled "NZDT"
- docs/agent/automation-receipts.md:59 (added by b582200): "the 1010 tag firing at 02:01 NZDT on 2026-09-23". On 2026-09-23 Auckland is NZST (UTC+12); NZDT starts 2026-09-27 (scripts/lib/nz-time-offset.js:6 "DST 2026: starts 2026-09-27"; b582200 author date offset +1200 corroborates).
- Impact: none on code; but this doc defines run-identity conventions and the wrong zone label is exactly the confusion class this packet guards against. Also mirrors the run-context line calling 2026-09-23 05:00 "NZDT" (it is NZST until 09-27).
- Fix: change "NZDT" -> "NZST" on that line.

### F2 - INFO (duplication, DST-safe): breadth-report.js derives NZ dates via its own Intl call, not the helper
- scripts/breadth-report.js:214-221 `nzDate` formats with `Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland", ...})` directly; used for generatedDate (breadth-report.js:260) and report filename (breadth-report.js:368). Also formatDate at :207-211.
- It IS instant-based (Intl formats the passed instant), so it is correct across the 09-27 jump and violates no part of the 09-18 lesson (AGENTS.md:96-101). It is, however, a second copy of NZ-date semantics outside scripts/lib/nz-time-offset.js that can drift stylistically. Display/filename-only.

### F3 - VERIFIED CLEAN: no remaining hardcoded-offset stamping
- `\+12|\+13` across scripts/ src/ retailers/ test/ (*.js): only scripts/lib/nz-time-offset.js:3 (comment) and test/analytics.test.js:460-463 (tests that +12:00 ISO strings parse to absolute instants - parser test, not offset derivation).
- `\b(720|780)\b` and `getTimezoneOffset`: zero hits in code.
- `Pacific/Auckland`: only the helper (scripts/lib/nz-time-offset.js:11) and breadth-report.js:208,216 (F2).
- All shell stamps are pure UTC `date -u`: scripts/breadth-pilot-nightly.sh:53 (LOG_STAMP), :108; scripts/archive-daily-local.sh:72,79,91; scripts/breadth-passes.sh:62. No offset arithmetic in any .sh.
- tools/ and public/: clean on all patterns.

### F4 - VERIFIED: helper + consumers (task 2)
- scripts/lib/nz-time-offset.js:7-26: offset derived per CALL from the passed instant (default `at = new Date()` evaluated at call time, never at module load); accepts Date / epoch ms / ISO string via `new Date(at)` (line 9); wall parts via Intl en-NZ Pacific/Auckland (lines 10-19) -> Date.UTC (line 24) -> round((asUtc - instant)/3.6e6) (line 25). Correct across the 09-26T14:00Z jump. Env overrides preserved at the consumers, not in the helper: NZ_TZ_OFFSET_H (scripts/retailers-nightly.js:253), BREADTH_TZ_OFFSET_H (scripts/breadth-pilot-gate.js:32-36).
- Importers of the helper: scripts/retailers-nightly.js:73; scripts/breadth-pilot-gate.js:24; test/nz-time-offset.test.js:3.
- Date-stamping sites and routing:
  - retailers-nightly.js:253 `runIdFor` - via helper (default arg calls nzOffsetHours(now) per call).
  - retailers-nightly.js:297-299 - now/stamp/runId fixed once at run start via runIdFor(now) - via helper.
  - retailers-nightly.js:600 (dry-run) - runIdFor(new Date()) - via helper.
  - retailers-nightly.js:364,456,481,484,513 per-line `at` - pure UTC ISO, no offset math - n/a.
  - breadth-pilot-gate.js:32-36 `nzOffsetFor` - helper + env override; :94-101 `nzDate` - per-stamp, and the NaN check (line 95-96) now precedes offset derivation (line 99) - the invalid-input RangeError flagged in the 09-19 review is fixed and pinned (test/breadth-pilot-gate.test.js:119-127).
  - No consumer computes the offset itself anymore; only F2's Intl duplication remains (not offset DERIVATION by hardcode).

### F5 - VERIFIED: 09-27 boundary behavior (task 3)
- Jump instant 2026-09-26T14:00:00Z (02:00 NZST -> 03:00 NZDT Sun 09-27). Scheduled starts: breadth 03:30 local (ops/nz.grocery-prices.breadth.agent.plist.template:19-25), retailers 05:00 local (ops/nz.grocery-prices.retailers.agent.plist.template:19-25). Both fire after the jump on transition night (14:30Z / 16:00Z), so no scheduled run straddles it.
- Run starting pre-jump, stamping post-jump: cannot mis-stamp. runId/stamp are computed once at run start from the start instant (retailers-nightly.js:297-299) and reused by every health line; per-attempt `at` is UTC ISO; there is no mid-run offset recompute to drift. Breadth LOG_STAMP is fixed UTC (breadth-pilot-nightly.sh:53).
- Gate "lastNight" after 09-27: runs grouped by stamp string (breadth-pilot-gate.js:82-91); nzDate converts each UTC stamp with that instant's offset (94-101, 107-119): a 14:30Z stamp on 09-26 maps to NZ date 09-27 (+13). streakFromNights sorts ISO date strings lexicographically (line 139) - calendar-safe; pre-jump night -> 09-26, post-jump night -> 09-27, no gap or double-count in the consecutive-dates streak.
- Live corroboration: data/logs/nz-grocery-retailers.log last starts show runId=2026-09-23-0500 at stamp 2026-09-22T17:00:00.336Z (= 05:00 NZST, +12 - correct); health summary attempted=250 ok=250 healthy=true streak=5.

### F6 - VERIFIED: b582200 docs vs files (task 4)
- b582200 is docs-only per --stat (receipt + 3 dispatch logs + automation-receipts.md +24 + command-map.md 1 line), authored 2026-09-23T02:17:04+12:00.
- Glob example: command-map.md:21 `node --test 'test/sqlite/*.test.js'` matches verification.md:26-27 (`src/sqlite/` row uses the same glob) and the bare-dir ban it cites (verification.md:20-24). test/sqlite/ exists with 7 *.test.js files. Consistent.
- Receipts rule vs disk: new rule (automation-receipts.md:81-87) claims 2026-09-21 and 2026-09-22 have "no receipts and no commits" - TRUE: artifacts/automation-receipts/ date dirs run ...09-19, 09-20, 09-23 (no 09-21/09-22 dirs); git log: 8e18446 at 2026-09-20T10:25:28+12:00, next commit b582200 at 2026-09-23T02:17:04+12:00.
- The only docs-vs-reality contradiction introduced is F1.

## NZDT-readiness verdict
**READY.** The specific failure mode the 09-18 lesson targeted (offset captured at module load, or +12/+13 hardcoded, so a stamp after the 2026-09-26T14:00Z jump carries a stale offset) does not exist: both stamping paths derive the offset per instant through scripts/lib/nz-time-offset.js, shell stamps are UTC, the gate converts per stamp, and env overrides remain. Residual risks are non-functional: F1's "NZDT" mislabel in the run-identity doc (textual; could propagate wrong zone labels into receipts written around 09-27) and F2's benign duplication.

## What I did not look at
- Did not execute any code (no gate/nightly run, no post-jump runtime simulation); Intl/ICU future-date correctness assumed per engines node >=20 (package.json:67-69).
- retailers/ adapters (501 dirs) beyond the targeted regex sweep; no adapter file read.
- The ~3.3k lines of b582200 dispatch logs; receipt body not cross-checked against them.
- Live tickets #129/#131-#133/#122 (outside the repo).
- Commit 1b91fc3 (landed mid-scan; server Host-header fix, not stamping-related).
- data/ archives, perf-notes/, top-level reports/, PLANS.md/HANDOFF.md/DECISIONLOG.md.
- Installed LaunchAgents under ~/Library/LaunchAgents (only ops/ templates read); whether the 1010 OpenCode-wave scheduler is local- or UTC-based.
