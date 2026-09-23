# Agent Instructions — `nz-grocery-prices`

NZ grocery price archive + SQLite-backed price·minder app. ESM Node, zero
dependencies, `node:test`. **Node 26.3.1+** for the app server / SQLite; Node
20+ for collectors and collector-focused tests. The legacy dashboard is deleted.

## Start here

1. Read this file.
2. Read `docs/agent/project-map.md` — structure and ownership boundaries.
3. Read `docs/agent/command-map.md` — install/build/test/run commands.
4. Read `docs/agent/verification.md` — required checks and test seams.
5. Skim `HANDOFF.md` for gotchas. Its status snapshot is dated — for actual
   current state read the newest `artifacts/automation-receipts/<date>/`
   receipt and `gh -R JavaGT/nz-grocery-prices issue list --state open`
   (HANDOFF has listed closed tickets as open before, e.g. #53 on 09-15).
6. For architecture decisions, read `DECISIONLOG.md`.

## Default workflow

1. **Inspect** relevant files and their adjacent tests before editing.
2. **Reuse** existing canonical helpers, fixtures, adapters, and patterns.
3. **Smallest coherent change** in the layer that owns the concept (see
   `project-map.md` ownership table). Don't patch the wrong layer.
4. **Add or update focused tests** for meaningful behavior, failure modes, and
   data transforms. Use the seams in `verification.md`.
5. **Verify**: run `npm run check` first, then the targeted test for the layer,
   then `npm test` before handoff.
6. **Maintain**: if you changed commands, structure, ownership, env vars, or
   verification paths, update the relevant `docs/agent/*` file in the same
   change (see `docs/agent/maintenance.md`).
7. **Unattended runs write receipts**: if this is a scheduled/automation run,
   record one receipt per `docs/agent/automation-receipts.md` before
   finishing (path, JSON status line, run_id/attempt derivation). The JSON
   enums come from the scheduler schema, not free choice: `status` is
   `success`, `meaningful-progression`, or `honest-stop`.

## Hard rules (load-bearing — violating these is a bug)

- **Two-DB separation.** `data/prices.db` (projection, rebuildable, no user
  data) and `data/app.db` (persistent user data, never rebuilt) are separate.
  A rebuild script that opens `app.db` is a critical bug.
- **Never confirm fuzzy matches.** Fuzzy candidates are `review_state:
  'candidate'`, returned separately. Only `auto_gtin`, `auto_source_id`, and
  `human_reviewed` are confirmed. Don't relax this.
- **Async scrypt only.** Password hashing uses `crypto.scrypt` (async), never
  `scryptSync` — the sync variant blocks the event loop on request paths.
- **`collector.env` is gitignored and may contain `WOOLWORTHS_COOKIE` (a
  secret).** Never commit it. Never put secrets in the plist or logs.
- **`npm run archive:local` and `npm run <retailer>` are NOT tests.** They hit
  live retailer APIs and mutate `data/prices.jsonl`. Never run them to verify a
  change.
- **No FTS5.** Search uses `LIKE` + `COLLATE NOCASE` on `products.name`. Don't
  assume FTS5 exists.
- **Deal signals pre-materialization is APPROVED and FULLY LANDED** (owner
  override, 2026-09-06 — see DECISIONLOG). The rebuild populates
  `deal_signals` via `src/sqlite/deal-materialization.js`, which MUST keep
  reusing `src/analytics.js` with the pinned parameter set (parity test:
  `test/sqlite/deal-materialization.test.js`). The `/api/deals` handler
  reads the materialized rows (`defaultQueryDealSignals` in
  `src/server/handlers/public.js`; landed `e58303b`) — no runtime analytics
  on the request path. `product_matches` stays deleted —
  match truth = `app.db.product_match_pairs`.
- **Warehouse adapter uses `curl` via `execFile`** (anti-bot TLS fingerprint),
  never shell strings. Don't switch to shell-string execution.

## Design rules

- Keep orchestration (`src/app/server.js`) separate from business rules
  (`src/analytics.js`, `src/matching/`).
- Keep side effects behind seams (injectable `fetch`, `clock`, `getDb` closure).
- Optional fields must be genuinely optional.
- Dependencies are passed by closure/parameter, not globals.
- Split files that become hard to scan; filenames act as context pointers.

## Handoff requirements

End every task with:
- changed files
- behavior changed
- verification run (`npm run check` + `npm test`), with output summary
- risks or assumptions
- `docs/agent/*` updated, or why none were needed

## Lessons learned

(Capture codebase-specific lessons here as dated atomic bullets. Global
behavior lessons go in `~/.config/opencode/rules/lessons.md`.)

- 2026-08-24 — Projection insert/lookup pairs must derive identity from the
  SAME source. `price_contexts` was keyed on display payloads (`data.id`,
  `data.retailer`) at insert but on envelope `storeId` at lookup, so valid
  archives with unprefixed store IDs silently dropped (later: refused)
  offers. Rule: envelope IDs are identity; payload fields are display only.
- 2026-08-24 — "Count as imported" must mean "verifiably projected." Any
  insert path that can no-op or early-return while the caller still
  increments a counter will eventually hide data loss; make callees return a
  reason and let one place decide success.
- 2026-09-18 — NZ-local stamps (run ids, gate dates) must derive the UTC
  offset from the INSTANT being stamped, not at module load: both
  `scripts/retailers-nightly.js` and `scripts/breadth-pilot-gate.js`
  hardcoded +12 and would silently mis-stamp across the 2026-09-27 NZDT
  jump. Shared helper: `scripts/lib/nz-time-offset.js` (accepts Date, epoch
  ms, or ISO string; env overrides preserved).
- 2026-09-14 — Campaign-client pacing is load-bearing and easy to silently
  disable: campaign clients materialize the default fetch
  (`options.fetch ?? globalThis.fetch`), and `shouldPace` must treat that as
  the real network (#82 — an unpaced nightly sweep 429'd 151/250 retailers
  on Shopify's shared edge). New adapters: don't bypass `getJson`/`getText`
  pacing; test seams inject a fixture fetch, which is what skips it.
- 2026-09-24 — A health streak counted from log lines is only as honest as
  its date contiguity: a run that dies before writing its summary leaves a
  HOLE, not an unhealthy line, and a line-counting walk silently bridges it
  (#137: the 09-24 rotation died mid-import with no summary line; #138: fix
  anchors streakFromSummaries to the current run's NZ date — a delta other
  than exactly 1 night breaks the chain). Any new streak/gate counted from
  appended lines must anchor the same way, and "no summary line for a run"
  is a failure signal, never absence of evidence.
