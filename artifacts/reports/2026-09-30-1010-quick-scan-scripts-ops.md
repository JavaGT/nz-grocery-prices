# quick-scan 2026-09-30 — scripts/ops packet (read-only child, coordinator-reconciled)

Scope: scripts/retailers-nightly.js, scripts/breadth-pilot-gate.js, scripts/lib/nz-time-offset.js, scripts/build-db.js, docs/agent/automation-receipts.md + tests.
Excluded from re-reporting: #181, #82 history, #158. Packet completed ~5 min after the 50-minute box; reconciled immediately (admitted before cutoff).

Strong (fix-framed):
1. Silent unknown flags in both nightly CLIs — fail-silent config on unattended jobs. retailers-nightly.js:141 (`if (!valueFlags.has(key)) continue;`) drops a typo'd flag and runs on defaults; breadth-pilot-gate.js:45-52 same, and a dropped/garbled `--target` yields NaN → probe prints `streak=N/NaN` and exits 1 forever (:209,:216); build-db.js:31-33 rejects unknown options — parsers drifted from each other. Tests pin numeric fallbacks (test/retailers-nightly.test.js:19-35) but never unknown-flag behavior. → **#192**
2. TZ env overrides crash raw: Number(process.env.NZ_TZ_OFFSET_H ?? …) (retailers-nightly.js:253) and BREADTH_TZ_OFFSET_H (breadth-pilot-gate.js:32-36) produce NaN on a non-numeric value → RangeError at :254-256 / :100, uncaught in gate main() (:201-222). nzDate validates the stamp but not the offset; no test covers a bad override. One Number.isFinite guard + test each. → **#193**
3. Gate header doc contradicts #149 behavior in the same file: breadth-pilot-gate.js:11-13 still describes the legacy "backward from the most recent run" chain-walk; the anchored walk (missing tail breaks, `missingSince`) is only in the streakFromNights jsdoc (:143-160). → **#194 (docs)**

Worth exploring (evaluate):
4. streakFromSummaries (retailers-nightly.js:270-305) and streakFromNights (breadth-pilot-gate.js:161-199) are duplicated contiguous-night walkers that already diverged once (73db745/76c4066 fixed the rotation side 09-24; the gate side stayed open until b79633d/#149). → **#195**
5. EXPECTED_RETAILERS is an undocumented lockstep coupling: breadth-pilot-gate.js:37-43 hard-codes 5 lanes; the real set lives in breadth-pilot-nightly.sh:152-168; a rename makes every later night permanently unhealthy and the diagnosis (:214) never names the mismatch; blocking test test/breadth-pilot-gate.test.js:214-218 shows it is deliberate but there is no keep-in-sync pointer. → **#196**

Speculative (evaluate):
6. catchupMax default 60 silently truncates 429 retry coverage — retailers-nightly.js:441 slices `unhealthy` to catchupMax; last night's 65-slug burst (run 2026-09-30-0500) means ~5 slugs were never retried, and the summary (:542-563) cannot distinguish "retried, still 429" from "never retried (budget)" — reconstructible only from the 429-window line (:483-494). Cap-vs-burst collided two nights running per the ticket body. → **#197**
7. build-db.js:16-37 arg loop sits outside its try — `--file`/`--output` with no value calls resolve(undefined) before the try at :39 → unhandled TypeError instead of usage(). Folded into **#192** (same arg-parsing hardening surface).
8. runId/stamp frozen at run start (:328-329) while 429 waves sleep 300+600+1200s (:448-453) — a late-evening run writes its summary under yesterday's runId with today's `at`. Harmless to the delta-1 walk today; worth a comment or summaryDay derived from `at` before anything keys on summary date. → **#198**

Did not look at: scripts/lib/crawler.js (578 lines, #82/#158 territory), breadth-pilot-nightly.sh in full, breadth-report.js, import-observations.js, breadth collectors, test/collection-health.test.js and test/breadth-helpers.test.js bodies, src/repository.js internals, health logs on disk, docs/agent/{verification,command-map}.md, DECISIONLOG.md.
