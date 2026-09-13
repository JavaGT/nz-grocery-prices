# Automation receipt — nz-grocery-prices-1413

{"schema_version":1,"run_id":"2026-09-13-1413","attempt":1,"status":"success","failure_class":"none","time_box":"completed-within-budget","started_at":"2026-09-13T13:30:00+12:00","finished_at":"2026-09-13T14:15:00+12:00","next_action":"First scheduled retailers rotation fires tomorrow 5:00am; watch nz-grocery-retailers.health.jsonl streak reach 3. Projection build over data/non-grocery.jsonl is not yet wired into the lane (owner-visible observation).","evidence":[{"path":"artifacts/automation-receipts/2026-09-13/2026-09-13-1413-attempt-1-nz-grocery-prices-1413.md","kind":"artifact"},{"path":"data/logs/nz-grocery-retailers.health.jsonl","kind":"check"},{"path":"data/logs/nz-grocery-breadth.health.jsonl","kind":"check"}]}

## Goal

"Get collections for all retailers happening nightly."

## State found

- Grocery breadth (5 retailers, full depth): LaunchAgent installed and
  loaded, nightly 3:30am, healthy.
- Non-grocery rotation (497 campaign retailers): lane code + installer
  landed by the 12:15 parallel wave (3ecf7d1 + 833e1cb); the lane had
  already collected the roster through the day (batches + catch-up),
  but the **LaunchAgent was not installed** — nothing would fire nightly.

## Actions

1. Diagnosed the last run's 22 failures: fast HTTP failures (410s,
   shopify page-1 errors, one connect timeout) — transient, not
   systematic. Failure count had been falling across runs
   (167 → 98 → 22).
2. Explicit retry pass over the 23 remaining failed slugs
   (`retailers-nightly.js --slugs ...`, no cursor move): **23/23 ok,
   7,995 observations, 16,013 records appended, healthy=true, 170s**.
3. Roster coverage from the health log: **497/497 slugs' latest collect
   is ok; 0 failed** (498th dir entry is README.md).
4. Installed the agent: `sh ops/install-retailers-agent.sh` (plutil lint
   OK, bootout+bootstrap, launchctl print OK). Node path verified:
   /opt/homebrew/bin/node is v26.7.0.
5. Verified both agents loaded: `nz.grocery-prices.breadth-pilot`
   (3:30am) and `nz.grocery-prices.retailers` (5:00am).

## Nightly coverage now

- 3:30am — grocery breadth (paknsave, newworld, freshchoice, warehouse,
  woolworths) into data/breadth-pilot-*.jsonl.
- 5:00am — retailers rotation: 60-slug batch/night (full 497 roster
  every ~8 nights) into data/non-grocery/<slug>.jsonl, imported into
  data/non-grocery.jsonl (v2 archive). Health: phase-tagged JSONL in
  data/logs/nz-grocery-retailers.health.jsonl; a run is healthy at ≥80%
  ok slugs; failed slugs retry once after a 300s cooldown.

## Observation (not actioned)

Nothing yet projects data/non-grocery.jsonl into a SQLite projection —
collection and archive land nightly, but deals/search over the
non-grocery data need a `build-db --file` step (or a lane extension).
Left to the active #80 lane to avoid duplicate direction.
