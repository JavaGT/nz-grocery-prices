# Automation receipts — `nz-grocery-prices`

Scheduled/unattended runs (nightly collection-health checks, playbook waves)
record one receipt per run under `artifacts/automation-receipts/`. Receipts
are committed: they are how coordinators and later runs verify what happened
without reading session transcripts.

## Path

```
artifacts/automation-receipts/<NZ-date>/<NZ-date>-<HHMM>-attempt-<n>-<job-tag>.md
```

Example:
`artifacts/automation-receipts/2026-09-11/2026-09-11-1010-attempt-1-nz-grocery-prices-1010.md`.

A scheduled job whose own contract names a fixed path (e.g.
`<repo>-<HHMM>.md`) writes that path instead; the `-attempt-<n>` suffix form
is for recovery attempts of the same run.

## Shape

The receipt starts with one JSON status line (`schema_version` 1), then a
short markdown body (verdict, evidence, tickets, commits, next action).
Receipts dated before 2026-09-11 may use the historical fenced/partial shape;
they are archival examples only. Every new receipt must use the un-fenced
one-line JSON shape and all fields in the table below.

Before committing, parse the first line as JSON and check that `status`,
`failure_class`, and `time_box` use their scheduler-schema enums exactly (see
the table). The enums come from the scheduler's receipt schema (v1, activated
2026-09-10T15:24:13Z), not from free choice — receipts in the wild have used
`success`, `meaningful-progression`, and `honest-stop`, never `partial` or
`failed`.

Interactive/ad-hoc waves owe the identical first-line contract — un-fenced,
exact enums (`failure_class:"none"`, never null), UTC ISO timestamps. When a
scheduler-mandated prompt requires a fenced block in the final message, the
receipt FILE still carries the un-fenced line as its first line.

A checkpointed receipt (`time_box:"checkpointed-at-cutoff"`) may leave
`finished_at:"pending"` while the wave is still running, but the same run
must finalize its own file before it ends: real `finished_at`, final
`status`, and a `next_action` naming ticket numbers or dated checkpoints —
never a bare status line (found 2026-10-08: the 2026-10-07 receipt was left
`finished_at:"pending"` with next_action "in progress — playbooks
dispatching" while its wave filed #274–#281 twenty minutes later, so its
own ticket-naming rule was structurally unreachable). Timestamps are ISO
instants; `Z` and an explicit `+13:00` offset are both acceptable — pick
one form per receipt.

JSON fields:

| Field | Meaning |
|---|---|
| `schema_version` | `1` |
| `run_id` | `<NZ-date>-<HHMM>` of the scheduled slot |
| `attempt` | `1`, or `n` on a recovery re-run |
| `status` | `success` / `meaningful-progression` / `honest-stop` — the convergence labels ARE the schema values |
| `failure_class` | `none` / `dispatch-failure` / `provider-failure` / `timeout` / `cancelled` / `incomplete-after-recovery` |
| `time_box` | `completed-within-budget` / `checkpointed-at-cutoff` / `overrun-with-reason` |
| `started_at` / `finished_at` | ISO-8601 instants (`Z` or explicit offset; one form per receipt) |
| `next_action` | concrete follow-up, naming ticket numbers/dates |
| `evidence` | array of `{path, kind}` — paths must exist on disk (kind: `check` or `artifact`) |

## Deriving run_id / attempt (the scheduler does not inject them)

The scheduled prompt carries only the job tag (e.g.
`nz-grocery-prices-1010`); no `run_id`/`attempt` is injected. Derive them:

- `run_id` — the time component of the job tag, else the scheduled local NZ
  time (`YYYY-MM-DD-HHMM`).
- `attempt` — `1` unless this run is a recovery/retry of an earlier attempt.
- Out-of-slot firing (the wall clock disagrees with the tag's HHMM, e.g. the
  1010 tag firing at 02:01 NZST on 2026-09-23 — NZDT only starts 2026-09-27):
  keep the NAMED slot in the
  run_id and record the actual firing time in the body — wall-clock ids would
  break the daily date-dir sequence the silent-skip check below relies on.
- A slot that fires more than once on its date (e.g. 2026-09-23: an 02:01
  early fire plus the on-time 10:10 fire) is ONE run_id with attempt-N:
  every firing after the first appends a new attempt section to the same
  date dir — never a second run_id, never a rewrite of a prior attempt's
  section. Dispatcher-side evidence for the pattern: #135.

Record the derivation in the body ("Run identity:" line) so drift between
schedulers is visible. If a future scheduler starts injecting these fields,
prefer the injected values and note that in the receipt.

## Rules

- Never put secrets in a receipt (`collector.env` / `WOOLWORTHS_COOKIE`).
- Cite only evidence that exists on disk (commits, `data/logs/…`, test files).
- Receipts link tickets; they never replace them — follow-ups belong in
  GitHub issues, referenced by number.
- One receipt per attempt; append-only. Never rewrite a prior day's receipt.
- **next_action disposition (no silent starvation):** each wave must claim
  every ticket named in the prior receipt's `next_action` or re-defer it
  with a one-line reason carried into the new `next_action`. New playbook
  findings do not outrank carried items by default. A silently dropped
  `next_action` item is a receipt defect (found 2026-09-16, #98: #85 was
  deferred across three receipts without a reason while fresh findings
  were taken instead). Derive each new `next_action` by walking the prior
  receipt's `next_action` item-by-item and emitting one numbered
  disposition per item (DONE with evidence, or DEFERRED with reason); a
  'Deferred with checkpoint' summary that omits a prior numbered item is
  itself a receipt defect (2026-09-29 item (4) #181 vanished on
  2026-09-30, unexplained in every receipt since).
- **Silent scheduler skips get ticketed, not just noted:** a wave's first
  checkpoint lists the `artifacts/automation-receipts/` date dirs and
  diff-checks them against the expected daily sequence; a missing prior
  slot becomes a scheduler ticket (or an explicit owner flag in
  `next_action` if no cause can be named) and is carried until explained
  (found 2026-09-23: the 2026-09-21 and 2026-09-22 1010 slots have no
  receipts and no commits — two silent days surfaced only as a prose
  anomaly note).
- **Every run that files a ticket writes a receipt naming it** — scheduled
  waves and ad-hoc/account-2 verification runs alike (found 2026-09-23:
  #129 was filed 2026-09-19T23:15Z by an ad-hoc run that left no receipt;
  the #98 claim-or-defer loop could not see it, and it surfaced only three
  days later).
- **End-of-wave worktree hygiene:** a wave commits its owned-path work
  before finishing; if it must stop early, its receipt (or a recovery
  receipt) names every path left dirty, with checkpoint and exact next
  action. An unreceipted dirty worktree is a wave defect: the next wave
  must route around foreign WIP it is forbidden to touch, and the WIP's
  status becomes recoverable only by accident (found 2026-09-30: the
  2026-09-29 quickscan-fixes session left `retailers/_lib/{estar-category,
  jsonld-pdp,magento-graphql}.js` plus three test files modified — with a
  failing `npm test` at `test/retailers/jsonld-superliquor.test.js:98`,
  caught only because a review dispatch log happened to run the suite —
  and wrote no receipt).
- **Review-seat dispatch health:** at most one probe dispatch per
  provider-dead seat per wave — never a retry loop. After two consecutive
  provider-failure waves a seat is on probation: stop spending dispatches
  and `next_action` lines on it until the owner re-enables or routes around
  it (found 2026-09-23: deepseek-direct dead six consecutive waves,
  09-16→09-23; the owner routed the hostile seat to openrouter the same
  day, which is the model — routing decisions are owner-side). Owner
  decision 2026-09-29: DeepSeek review/consultant routes move OFF OpenRouter
  to the OpenCode Go profile as primary; the card
  `~/.config/opencode/model-routing/deepseek-v4.1-flash.md` owns the exact
  `--agent`/`--model` pair and the `opencode run --auto` dispatch shape
  (`opencode`, not legacy `opencode2` — re-confirmed 2026-10-08: `opencode2`
  does not exist on this host; `opencode` is `/opt/homebrew/bin/opencode`).
  A stale inline/scheduler dispatch table or a dead legacy binary never
  justifies deferring reviews outright — read this card + the standing
  substitute authorization below and dispatch through `opencode run --auto`;
  classify dead-route discovery as `dispatch-failure` without spending a
  dispatch on it. OpenRouter seats remain
  credit-probationed; first OpenCode Go dispatches were the three hostile
  rounds of 2026-09-29. Standing owner authorization 2026-10-04 (recorded
  in the 2026-10-04 interactive-ticket-wave receipt, verified in use the
  same day): when `deepseek/deepseek-flash` is down, the authorized
  substitutes are `opencode-go/space-bunny-free` (verify the served model
  via `opencode session export`) and ZCode-native GLM 5.3 Flash children
  (identity UNCONFIRMED-by-export, noted in the receipt) — no per-wave
  owner re-ask needed.
- **A review dispatch without an explicit VERDICT line is incomplete:**
  every review prompt must demand one final
  `VERDICT: BLOCK|FIX-FIRST|MINOR|APPROVED` line; a review that ran checks
  but emitted no verdict is re-dispatched verdict-only, never treated as
  done (found 2026-09-30: the b79633d round ran full verification, emitted
  no verdict, and cost a second dispatch round on 2026-10-01 before #149
  could close).
- Friction encountered during the run goes in
  `~/.config/opencode/pain-journals/nz-grocery-prices.md` (one dated line).
