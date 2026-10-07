{"schema_version":1,"run_id":"2026-10-07-1010","attempt":1,"status":"meaningful-progression","failure_class":"none","time_box":"checkpointed-at-cutoff","started_at":"2026-10-06T11:19:45Z","finished_at":"pending","next_action":"in progress — playbooks dispatching","evidence":[{"path":"data/logs/nz-grocery-breadth.health.jsonl","kind":"check"},{"path":"data/logs/nz-grocery-breadth.log","kind":"check"}]}

# Run 2026-10-07-1010 — attempt 1 (nz-grocery-prices-1010)

Run identity: derived per `docs/agent/automation-receipts.md` — job tag
`nz-grocery-prices-1010` → run_id `2026-10-07-1010`; no scheduler-injected
ids in env. Fired out-of-slot at 2026-10-07 00:19 NZDT (2026-10-06T11:19:45Z);
named slot retained. Attempt 1 (no prior attempt sections for this date).

## Collection health (first duty)

**HEALTHY.** Night-of 2026-10-06 NZ (stamps `2026-10-05T14:30:00Z` in
`data/logs/nz-grocery-breadth.health.jsonl`):

- All five lanes `exit=0`, `healthy:true`, no `incompleteCoverage`, no
  `budgetExhausted`: paknsave, freshchoice, warehouse, woolworths, newworld.
- Projection line (no `exit=`, correct form): `published:true`,
  `builtSignals:17217`, `servingSignals:15720`, `missingLanes:[]`, `ok:true`.
- Run log: `breadth-pilot done overall=0`; `streak=2/3 lastNight=2026-10-06`.
- Watch item (not a failure, gate says healthy): paknsave recorded 4 unique
  products / 3 pages (seededDiscovery 3, skippedDiscovery 794) vs 122 unique /
  11 pages the prior night. Prior night's paknsave 500-abort was recovered by
  the 300s catch-up retry (streak line confirms night 2026-10-04 was the
  unhealthy one).

## Playbooks

- quick-scan — dispatched (3 read-only packets: UI/app-server, retailer
  adapters, scripts+docs drift).
- config-review — dispatched (receipts/config friction mining).

## Tickets

(none yet)

## Commits

(none yet)

## Reviews

(none yet)
