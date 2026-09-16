# Quick scan 2026-09-17 — collection scripts + docs (packet B)

Read-only discovery child over `scripts/retailers-nightly.js`,
`scripts/foodstuffs-mobile-breadth.js`, `scripts/breadth-pilot-nightly.sh`,
their tests, and docs drift (`docs/agent/command-map.md`,
`retailers/README.md`). Full per-finding evidence lives in the linked tickets.

## Clean verifications (no re-litigation)

- Every flag/env var named in command-map exists in code (`BREADTH_FS_DELAY_MS` sh:43 default 3000; `--min-ok-fraction`, `--shopify-concurrency`, `--catchup-*`, `--dry-run` nightly.js:101-131; `--force-discovery` mobile:793).
- `DEFAULT_REQUEST_GAP_MS = 500` matches docs; #82 pacing respected (orchestrator makes no HTTP; Shopify lane capped + staggered).
- #93 gate is real (`healthy = okFraction >= min && importFailed === 0`, nightly.js:420).
- Partial-write protection via JsonlObservationRepository (lock + fsync); timed-out snapshots deliberately excluded from import.
- Shell nightly honestly tested end-to-end with a fake node (4 tests).

## Findings → tickets

| # | Sev | Finding | Ticket |
|---|-----|---------|--------|
| M1 | Med | `createCrawlerBridge` production-dead (~130 lines); tested #69 surface is not what production uses | #109 |
| M2 | Med | `defaultImportSlug` duplicates validated parse loop, worse errors, zero tests on the #93-critical path | #110 |
| M3 | Med | parseArgs silently ignores typo'd flags; `--slugs ""` reports a healthy 0-slug night | #111 |
| M4 | Med | tautological test asserts an inline copy of the health predicate | #112 |
| L1 | Low (time-sensitive) | NZST +12 hardcoded twice; NZDT starts 2026-09-27 | #113 |
| L2 | Low | main() re-computes the planning block; `--dry-run` outputs differ | #114 |
| L3 | Low | unowned `"zero valid observations"` string contract (touches foreign-dirty runner.js — coordinate after #60/#61 lands) | #115 |
| L4 | Low | `--force-discovery` missing from printHelp; `pageRetryRounds` not production-tunable | #116 |
| L5 | Low | retailers/README.md "The 50" framing vs 497-folder nightly rotation | #117 |

## Not looked at

`src/` server code (packet A); `retailers/_lib/*` + `test/retailers/*` beyond single-line greps (foreign dirty lane #60/#61); freshchoice/warehouse/woolworths breadth bodies (flag existence only); breadth-report.js, purge-breadth-archive.js, breadth-passes.sh; HANDOFF.md, DECISIONLOG.md, ops plists; data/ logs; live collector behavior (banned).
