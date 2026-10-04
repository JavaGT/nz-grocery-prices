# 2026-10-05 1010 wave — quick-scan consolidated report (packets A/B/C) + config-review (D)

Four read-only Explore packets over the last ~2 weeks of hotspots. Full
finding bodies live in the tickets; this report is the reconciliation index.
Coordinator verified the headline evidence for every implemented finding.

## Packet A — server/API/data (session agent_d3722327)

| # | Strength×Leverage | Finding | Ticket |
|---|---|---|---|
| A1 | Strong×high | 6a7a1e4 landed byte-identical duplicate `health()` (public.js:339-356/:367-384) + dead `annotateListing` (:397-399) + orphaned comment | #247 — implemented 5416df1, APPROVED, closed |
| A2 | Strong×med | `productHistory()` unguarded JSON.parse (projection-repository.js:741) | evidence on owning #228 |
| A3 | Strong×med | malformed-JSON guard = 7 drifted hand-copies (:59-67, deal-materialization.js:120-128, :644/:648/:652/:716/:719/:741) | #252 |
| A4 | Worth×med | `freshness()` eager per-request `_meta` SELECT contradicts its own comment (server.js:281-286 vs :342) | #254 |
| A5 | Worth×med | `#checkCSRF` fails open on malformed Origin (server.js:259-274) | #253 |
| A6 | Worth×low | client disconnect mid-POST → "Unhandled error" + 500 at dead socket (server.js:595) | #255 |
| A7 | Worth×low | `#buildListingStates` unbounded snapshot scan per query() (projection-repository.js:696-726) | #256 |
| A8 | Speculative | legacy snapshot machinery alive in rebuild vs subtracted writes (#245/#246) | #257 (evaluate) |

Clean (A): projection-reader, app/server.js startup paths, analytics contract,
hard-rule sweep (no scryptSync / FTS5 / "Shelf" / fabricated was-prices;
/deals serves materialized rows; fuzzy never confirmed). Test seams exercise
real temp-file fixtures, not stubs.

## Packet B — scripts/collection (session agent_12c880b2)

Context anchor: `a090fa9` publish step landed 08:43, after the 02:30 nightly —
zero ` projection ` lines in the health log; first live publish 2026-10-06.
Coordinator ran the real publish path to /tmp: `published:true,
builtSignals:15720, first-build, ok:true` — path hand-verified once.

| # | Strength×Leverage | Finding | Ticket |
|---|---|---|---|
| B1 | Strong×high | publish path never ran live; only withhold branch tested with real build-db (publish-breadth-projection.js:139-206, test :294-311) | #260 (dry run done; automated real-build test owed) |
| B2 | Strong×med | `banner_healthy` requires `healthy` as FIRST JSON key; untested contract; reorder silently breaks catch-up healing (breadth-pilot-nightly.sh:74-92,185-191) | #261 |
| B3 | Worth×med | publish line has no per-lane freshness; FC `deal_signals` decay ~2026-10-10 under freshWithinDays:7 | #262 (evaluate) |
| B4 | Speculative | NZ-midnight-spanning run marks own night broken (gate.js:206-207 vs LOG_STAMP) — unreachable at 03:30 NZ schedule | #263 (evaluate) |
| B5 | Worth×low | breadth logs append forever, no rotation | #264 (evaluate) |

Clean (B): zero-signal guard matrix fully tested; union refuses
breadth-union.jsonl (test-pinned); WAL/-shm rename path closes cleanly
(tmpDb.close() before renameSync; reader re-opens on new inode); gate parsing
ignores `exit=`-less projection lines; catch-up→gate coherence proven in
production (last night's PAK heal); no hardcoded NZ offsets remain.

## Packet C — UI/test-honesty (session agent_d15d56ff)

| # | Strength×Leverage | Finding | Ticket |
|---|---|---|---|
| C1 | Strong×high | no UI path can add a watch; empty state invites it (api.js:154 zero callers; watchlist.js:39) | #248 |
| C2 | Strong×high | watchlist renders dead '+ Add' column promising basket behavior (ledger-table.js:85-94; watchlist.js:55-56 passes no onAdd) | #249 |
| C3 | Strong×med | test/frontend/format.test.js never imports the module; 30-day cliff untested | #250 |
| C4 | Worth×med | 30-day cliff live (format.js:29-30) + dialog fork divergent (detail-dialog.js:308-315) | evidence on owning #203 |
| C5 | Worth×med | dead legacy card branch re-derives was-price by subtraction; a test pins it (card.js:103-108; card-truth.test.js:78-83) — hard-rule adjacent | #251 |
| C6 | Worth×med | permanently empty retailer dropdown | deduped into existing #202 |
| C7 | Speculative | model-only trendArrow field with its own test (ledger.js:79,86,115,143; ledger-row.test.js:147) | #258 (evaluate) |
| C8 | Worth×med | deals cards label signal calc time as observation time (deals.js:22; public.js:830) | #259 |

Clean (C): honesty core landed and rendered-level tested (em-dash, "Lowest
observed" bounds, verbatim savePercent, glyph+word verdicts, audit badge,
unrankable unit prices pinned below sort); basket/watchlist state coverage
asserted; no orphaned CSS selectors from the dashboard deletion.

## Packet D — config-review (session agent_fcf43538)

Docs/config system healthy: command-map 16/16 matches package.json;
DECISIONLOG complete, no duplicate decisions; the exit=-token and lane rules
already self-corrected into AGENTS.md + command-map.md:95 on 2026-10-05.

Applied as 25c968e: D1 mechanical next_action walk (automation-receipts.md),
D3 standing substitute-seat authorization (same file), D2 foreign-WIP truth
update (verification.md — suite green since 2026-10-04), D5 HANDOFF.md
staleness banner. Checkpointed: D4 receipt-JSON-shape rule (wording in the
wave receipt). Skipped speculative: D6 opencode2 scheduler-table note.
Recurring-friction evidence: #181 starved from the 2026-09-29 next_action
since 2026-09-30 (D1's motivating case); review lane froze twice in 6 waves
on dead seats while a same-day owner authorization sat in an addendum (D3's).

## What the packets did not look at

retailers/** incl. the foreign WIP files; src/adapters/**; matching internals
(frozen); ops/*.plist internals; public/ deep-css read; any runtime/browser
verification or live collector execution (none permitted).
