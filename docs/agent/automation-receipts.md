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

JSON fields:

| Field | Meaning |
|---|---|
| `schema_version` | `1` |
| `run_id` | `<NZ-date>-<HHMM>` of the scheduled slot |
| `attempt` | `1`, or `n` on a recovery re-run |
| `status` | `success` / `meaningful-progression` / `honest-stop` — the convergence labels ARE the schema values |
| `failure_class` | `none` / `dispatch-failure` / `provider-failure` / `timeout` / `cancelled` / `incomplete-after-recovery` |
| `time_box` | `completed-within-budget` / `checkpointed-at-cutoff` / `overrun-with-reason` |
| `started_at` / `finished_at` | UTC ISO timestamps |
| `next_action` | concrete follow-up, naming ticket numbers/dates |
| `evidence` | array of `{path, kind}` — paths must exist on disk (kind: `check` or `artifact`) |

## Deriving run_id / attempt (the scheduler does not inject them)

The scheduled prompt carries only the job tag (e.g.
`nz-grocery-prices-1010`); no `run_id`/`attempt` is injected. Derive them:

- `run_id` — the time component of the job tag, else the scheduled local NZ
  time (`YYYY-MM-DD-HHMM`).
- `attempt` — `1` unless this run is a recovery/retry of an earlier attempt.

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
  were taken instead).
- Friction encountered during the run goes in
  `~/.config/opencode/pain-journals/nz-grocery-prices.md` (one dated line).
