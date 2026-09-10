# Config-review pass — 2026-09-11

Unattended scheduled run (job tag `nz-grocery-prices-1010` wave). Scope:
agent-facing config/docs only (`AGENTS.md`, `docs/agent/**`, `ops/`,
`package.json` scripts). No app code touched; nothing committed (coordinator
owns commits and tickets). Evidence checks against the 2026-09-10 follow-up
ticket [#53](https://github.com/JavaGT/nz-grocery-prices/issues/53) (due
2026-09-17, run early as part of this pass) and
[#51](https://github.com/JavaGT/nz-grocery-prices/issues/51).

## #53 evidence checks (all five items)

| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | #49 deal_signals docs stuck | **PASS** | `rg 'not populated\|Not pre-materialized'` on `verification.md` + `project-map.md` → zero matches. Both files correctly describe rebuild-populated `deal_signals` (verified against DECISIONLOG 2026-09-06 + 2026-09-09 completion note). |
| 2 | #51 owner decision | **STILL OPEN** | `pnpm lanes --help` → `[ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL] Command "lanes" not found` (pnpm 11.20.0, `/opt/homebrew/bin/pnpm`). Repo docs remain clean: only references to `pnpm lanes`/`gate:locked` are `HANDOFF.md:29` (ticket list) and the 2026-09-10 report — nothing on owned paths depends on the tooling. Recommended owner-level edit below. |
| 3 | Pain journal adoption | **PASS** | `~/.config/opencode/pain-journals/nz-grocery-prices.md` grew past the seed: 2026-09-11 scheduler-receipt line. Agents are journaling. |
| 4 | Model-route resilience | **PASS (no recurrence)** | Session scan: only one `nz-grocery-prices` session in the recent window (review of `6954576`, succeeded). One failure across all projects (`cline-pass/glm-5.3-flash`, different repo). The 2026-09-10 0-token openrouter class has not recurred here; fallback-retry policy stays evaluate-only per #53. |
| 5 | Docs counts drift | **PASS (<10%), refreshed anyway** | `npm test` this pass: **1048 pass / 0 fail, 3.55s**. Docs said ~1,040/~3.5s (0.8% drift — under the 10% refresh threshold). Counts updated to ~1,048 with a dated recount since the edit is free. |

## Friction found → edit applied

### 1. Automation receipt convention undocumented — recurring, FIXED (3 edits)

**Friction.** The 2026-09-11 pain-journal line: *"automation scheduler receipt
schema demands exact run_id/attempt but injects neither; had to derive from
job tag nz-grocery-prices-1010 + clock (drift risk across schedulers)"*. The
receipt itself (`artifacts/automation-receipts/2026-09-11/…-1010-attempt-1-….md`,
committed in `d78a6c8`) repeats it: "the scheduler injected no explicit
run_id/attempt, so the scheduled local time … and attempt 1 … are recorded".
Repo-wide rg for `automation-receipt|artifacts/` in agent docs: **zero
matches** — every scheduled wave must re-derive path, schema, and derivation
from one prior example (classic "questions asked twice").

**Edits applied.**
- **`docs/agent/automation-receipts.md` (new)** — path template, JSON
  schema_version-1 field table, the run_id/attempt derivation rule (scheduler
  injects nothing; derive from job tag or scheduled NZ time; prefer injected
  values if that ever changes), and rules (no secrets, evidence must exist,
  receipts link but never replace tickets, append-only).
- **`AGENTS.md`** — Default workflow item 7: unattended runs write a receipt
  per that doc before finishing.
- **`docs/agent/project-map.md`** — key-directories tree now lists
  `artifacts/` (committed receipts) with a pointer; the tree previously
  predated the receipts directory entirely.

**Verify friction stopped.** Next scheduled run's receipt should need no
schema guessing; if the pain journal grows another receipt-schema line after
this date, the doc failed its job.

### 2. coverageReasons (#54) missing from agent-facing breadth docs — FIXED

**Friction.** `#54` landed `coverageReasons` diagnostics in `6954576` and
`docs/apis/woolworths.md` was synced in `d78a6c8`, but the agent-facing
`command-map.md` breadth:nightly row still ended at "mark `incompleteCoverage`"
— the next agent debugging an unhealthy woolworths night would not know
reasons are now recorded or where to read them (the 1010 receipt's own
next_action depends on exactly this).

**Edit applied.** `command-map.md` breadth row: incompleteCoverage now
"with `coverageReasons` naming the failing department/page — read them in the
forensics summary in `nz-grocery-breadth.log` (#54)".

**Verify.** Next unhealthy woolworths night: agent reads `coverageReasons`
from the forensics section without re-discovering #54.

### 3. Test-count drift in verification/command-map — REFRESHED

`~1,040` → `~1,048`, recounted 2026-09-11 (see #53 item 5 table row). Files:
`docs/agent/verification.md`, `docs/agent/command-map.md`.

## Findings NOT applied (and why)

- **#51 owner-level edit (out of repo scope — record only).** Since the
  tooling does not exist and the owner has not picked doc-fix vs build,
  the recommended edit for `~/.zcode/AGENTS.md` (NOT applied here) is to
  qualify the lanes section: *"When `pnpm lanes` is unavailable in a repo
  (no such pnpm command / script), fall back to: declare per-agent path
  ownership up front in the dispatch, serialize same-area lanes, and commit
  early from the shared checkout; ad-hoc `git worktree add` stays banned."*
  Until then, repo docs are already clean — nothing on owned paths
  references the phantom tooling.
- **Breadth-pilot scheduling & deal_signals materialization docs** —
  verified current, no edit. `command-map.md` (LaunchAgent 3:30am, four
  parallel lanes, discovery TTL, install script) and
  `verification.md`/`project-map.md`/`AGENTS.md` (materialized
  `deal_signals`, `product_matches` removed) all match HANDOFF and
  DECISIONLOG 2026-09-06/2026-09-09.
- **`npm run check` behaviour** — exit 0, fast, matches its docs description
  ("syntax-checks every source file. Fast."). No friction.

## Verification run this pass

`npm run check` exit 0 · `npm test` 1048 pass / 0 fail (3.55s) ·
docs-only diff (AGENTS.md, docs/agent/{automation-receipts,command-map,
project-map,verification}.md, this report).

## Cross-links

- Report card: this file. Tickets: #51 (owner decision, still open),
  #53 (five re-check items — 4 PASS, item 2 open), #54 (coverageReasons,
  landed, docs now synced in agent docs too).
- Prior pass: `docs/agent/reports/config-review-20260910.md`.
