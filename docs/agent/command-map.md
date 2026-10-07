# Command Map — `nz-grocery-prices`

Canonical commands. Split into **targeted** (fast, one thing) and **full**
checks. Node 26.3.1+ is required for anything using `node:sqlite`; Node 20+
suffices for collectors.

## Prerequisites

- Node 26.3.1+ (for app server, build-db, matching, and SQLite/app/server tests)
- Node 20+ (collectors, CLI, and collector/adapter tests)
- No `npm install` needed — zero runtime dependencies.

## Targeted checks (run these first)

| Task | Command |
|---|---|
| Syntax-check all source | `npm run check` |
| Shell syntax of archive runner | `sh -n scripts/archive-daily-local.sh` |
| Breadth projection publish helper | `node --test test/publish-breadth-projection.test.js` |
| One test file | `node --test test/sqlite/rebuild.test.js` |
| One test by name | `node --test --test-name-pattern="extracts a normal" test/adapters/foodstuffs.test.js` |
| One test directory (glob form — bare dirs are banned, see verification.md) | `node --test 'test/sqlite/*.test.js'` |
| Publishable file set | `npm run pack:check` |

## Retailers campaign (500-retailer roster in `retailers/`)

| Task | Command | Notes |
|---|---|---|
| Roster + per-retailer status | `sed -n '1,60p' retailers/README.md` | manifest with platform + verification notes |
| Collect one retailer (page 1) | `node retailers/<slug>/collect.js --stdout --max-pages 1` | validates each record via `parseObservation` |
| Collect to JSONL | `node retailers/<slug>/collect.js --out /tmp/<slug>.jsonl` | refuses the live archive (`assertNotLiveArchive`) |
| Import campaign JSONL into a v2 archive | `node scripts/import-observations.js --file obs.jsonl --archive campaign.jsonl` | whole-observation lines are refused by `build-db` as legacy v1 (CORE-6); the importer appends through `JsonlObservationRepository` so records are v2-encoded, locked, and revision-deduped (re-import is a no-op). Refuses the live archive and `.db` paths; `--dry-run` counts without writing. |
| Campaign tests | `node --test "test/retailers/*.test.js"` | family transforms + 500-retailer registry gate |
| Cost-per-request adapters | `--page-size` / `--max-products` flags | pbtech, mitre-10, officemax, moore-wilsons (1 request per product) |

## Full checks

| Task | Command | Notes |
|---|---|---|
| Full test suite | `npm test` | Full suite; all self-contained (temp dirs, port 0). |
| Lint / typecheck | **none** | no ESLint, no TypeScript compiler. `npm run check` is the syntax gate. |

## Run / dev

| Task | Command | Port | Env |
|---|---|---|---|
| App server (canonical) | `npm start` | 3010 | `PORT`, `HOST`, `JSONL_PATH`, `PRICES_DB`, `APP_DB`, `TRUST_PROXY_HEADERS=1`, `ENABLE_HSTS=1`, `DEALS_CACHE_TTL_MS` (per-retailer /api/deals memoization TTL, default 300000, 0 disables) |
| Rebuild projection DB | `npm run build-db` | — | safe; does not touch `app.db`. Refuses app.db/APP_DB outputs (two-DB rule); refuses v1 archives with the migrator command. Fail-fast `<db>.lock`. |
| Run matching | `npm run matching -- --fuzzy` | — | writes to `app.db.product_match_pairs` |
| Repair archive | `npm run archive:repair -- --file <path>` | — | quarantines corrupt/torn lines, atomically rewrites. Takes the `<archive>.lock` while scanning/rewriting (fails fast if a writer holds it; reclaims it if the holder's pid is dead). Rejects `.db` paths (case-insensitive); accepts `--file <path>` or `--file=<path>`; requires `--force` for `data/prices.jsonl`. Keeps legacy v1 lines byte-for-byte (migration is not repair's job). |
| Migrate legacy v1 archive | `node scripts/migrate-v1-archive.js --file <path> [--dry-run] [--force]` | — | one-shot v1→v2 conversion (CORE-6). Dry run reports `{v1, v2, invalid, changes}` and writes nothing. Apply mode backs up the original bytes (`<file>.pre-v2-migration-<ts>`), quarantines undecodable lines, preserves mixed line order, rewrites atomically under the shared `<archive>.lock`. Refuses `.db` paths and the live `data/prices.jsonl` without `--force`; a clean no-v1 run is a true no-op, while invalid-only input is quarantined without rewriting. |

### Archive writer protocol

All archive mutations (`append`, `compact`, repair, migrate-v1-archive, the
collector publisher) take the same `<archive>.lock` mkdir-based lock and are
mutually exclusive. Appends are fsync'd before in-memory state updates;
compaction/repair/migration replace the file atomically via rename.
`fh.sync()` is fsync(2) — crash-atomic, not a power-loss guarantee on APFS
(see DECISIONLOG 2026-08-23).

### Legacy v1 policy (CORE-6)

v1 whole-observation records are refused everywhere in the hot path:

- `JsonlObservationRepository` load/compact → error naming file:line + the
  migrator command.
- Projection rebuild → refusal before publishing (mixed or v1-only).
- The only converter is `scripts/migrate-v1-archive.js`.

## Archive query CLI

`npm run prices` (`scripts/grocery-prices.js`) keeps `history <product-id>`
and `product <product-id>`. Both read `data/prices.jsonl` unless `--file`
selects another archive. The in-memory deal-feed subcommands `feed`,
`ongoing`, and `stats` are retired (#245) — the app serves deal signals from
the projection, not this CLI. Do not reintroduce an all-time-low claim here.

Manual collector `archive` commands (`paknsave`, `newworld`, `freshchoice`,
`woolworths`, `warehouse`) record offer revisions only. They no longer pass
`snapshotScope: "specials"`. Decode, insert, and query support for existing
listing snapshots stays in `src/repository.js`, `src/archive-index.js`, and
`src/sqlite/projection-repository.js` until `data/prices.jsonl` is confirmed
snapshot-free.

## Collectors (live network — do not run casually)

| Task | Command | Footgun |
|---|---|---|
| One PAK'nSAVE store | `npm run paknsave -- archive "Royal Oak"` | hits live retailer API |
| Every PAK'nSAVE store | `npm run paknsave -- archive --all-stores` | ~57 stores, ~1s delay each |
| Every New World store | `npm run newworld -- archive --all-stores` | ~148 stores |
| Every FreshChoice store | `npm run freshchoice -- archive --all-stores` | ~76 storefronts |
| All retailers, atomic | `npm run archive:local` | **mutates `data/prices.jsonl`**. PAK'nSAVE / New World / FreshChoice default to all stores. Woolworths + Warehouse stay single-context. Never use as a smoke test. |
| Nightly breadth pilot | `npm run breadth:nightly` | **live network collection** into separate `data/breadth-pilot-*.jsonl` archives. Runs four parallel lanes: paknsave→newworld serial (shared Foodstuffs mobile host, `BREADTH_FS_DELAY_MS` paces both, 3000 on trial since 2026-09-05), plus freshchoice, warehouse, and woolworths overlapped on their own hosts. Page-0 discovery checkpoints in each `<archive>.breadth-manifest.json` and ages out after 3 days (`--force-discovery` re-crawls immediately). The `--min-expected-products` floor is PER-LANE (#275): the Foodstuffs pair binds it only on discovery nights (seeded ≥ half the tree) — non-discovery nights are judged per-node (any page failure, error, or a seeded night with zero unique products fails the lane; failed pages are walker-retried, then mark `incompleteCoverage` with `coverageReasons` naming the failing department/page — read them in the forensics summary in `nz-grocery-breadth.log` on post-#54 unhealthy nights (the Sep 11 log predates the `6954576` fix), #54); FreshChoice waives the floor only on a pure skip night (`skippedDiscovery > 0 && seededDiscovery === 0`); woolworths and warehouse apply the floor unconditionally every night. Bootstrap fetches (store list / category tree) retry in rounds before a lane aborts. Logs live in `data/logs/` (`nz-grocery-breadth.{log,error.log,health.jsonl}`; the health log is the gate/report input). An unhealthy lane's full summary JSON is appended to the run log. Since BREADTH-17 (#33) a Foodstuffs banner whose crawl aborted unhealthy is retried ONCE per run after a cool-down (`BREADTH_FS_CATCHUP_DELAY_S`, default 300s; disable with `BREADTH_FS_CATCHUP=0`), and the gate judges each retailer by its LAST health line of the run, so a healed retry counts as a healthy night. After that gate the script unions the five live lane files (`data/breadth-pilot.jsonl` is PAK'nSAVE only, plus `breadth-pilot-{nw,fc,tw,ww}.jsonl` — not `data/breadth-union.jsonl`) and publishes `data/prices-breadth.db` via `node scripts/lib/publish-breadth-projection.js --repo-root <root> --output data/prices-breadth.db`. The helper builds to a staging file, then withholds the rename when the new build has 0 `deal_signals` and the current serving DB has >0 (a missing serving DB still publishes). Publish outcome is its own run-log line and a health-log line with no `exit=` token, so the collection gate ignores it. A failed or withheld publish does not change the collection exit. No new env flag. |
| Breadth report | `npm run breadth:report` | Read-only report from the latest breadth health log and pilot archives; writes `reports/breadth-report-<NZ-date>.md`, never calls retailer APIs. |
| Install breadth schedule | `sh ops/install-breadth-agent.sh` | Installs/refreshes the 3:30am user LaunchAgent (`~/Library/LaunchAgents/nz.grocery-prices.breadth-pilot.plist`). No sudo; the job fires while the user is logged in. Logs land in `data/logs/`. |
| Nightly non-grocery retailers rotation | `npm run retailers:nightly` | **live network collection** over the `retailers/` campaign roster. Rotates batches of 250 slugs per run through a cursor in `data/state/` (wrap-around, full roster every ~2 nights; `--batch N` overrides), collecting a page-1 snapshot per retailer into `data/non-grocery/<slug>.jsonl` (truncated per run) and importing into the combined v2 archive `data/non-grocery.jsonl` (append + evidence-hash dedupe). Per-child timeout 180s; hosts are paced per-origin in `retailers/_lib/http.js` (500ms gap — shared-edge platforms like Shopify 429 an unpaced sweep across their stores), and since 2d7c2db (#82) all Shopify requests in one process share a single platform-wide pace chain (`platform:shopify`), because per-origin pacing cannot see Shopify's per-client-IP cross-store edge; since 45ccf3e (#84) the nightly also splits the batch into two lanes — Shopify slugs (text-scanned for the `_lib/shopify` chain, never imported) capped by `--shopify-concurrency` (default 2, sibling child starts staggered by the shared 500ms gap), every other platform at `--concurrency` — because each child's pace chain dies with its process. Failed/timed-out slugs get one catch-up retry after a 300s cool-down (`--catchup 0` disables, `--catchup-delay-s`, `--catchup-max`, default 60 ≈ the same share of a 250-slug batch as the original 20-of-60); since 8b0771b (#92) 429 failures additionally ride up to `--catchup-429-max` (default 2) extra waves with doubling cool-downs (300s→600s→1200s), and any 429 occurrence emits a `phase:"429-window"` health line (slugsHit, healedByAttempt, still429) even when catch-up is disabled; a run is healthy when >= 80% of slugs collect (`--min-ok-fraction`) and every attempted snapshot import succeeded (`importFailed === 0` — #93, since b0d55d1 a collect-green night that drops snapshots on import fails the gate and exits 1). Health JSONL (`phase: collect|import|summary`) in `data/logs/nz-grocery-retailers.health.jsonl`; the streak counts consecutive healthy summaries. `--slugs a,b,c` runs an explicit set without moving the cursor; `--dry-run` prints the planned window. |
| Install retailers rotation schedule | `sh ops/install-retailers-agent.sh` | Installs/refreshes the 5:00am user LaunchAgent (`~/Library/LaunchAgents/nz.grocery-prices.retailers.plist`) for the nightly non-grocery rotation, after the 3:30am grocery night. No sudo; logs land in `data/logs/nz-grocery-retailers.*`. |

## Asset build (optional, perf campaign 2026-09-06)

| Task | Command | What it does |
|---|---|---|
| Build hashed assets | `npm run build:assets` | Content-hashes `public/` into `public-dist/` (rewrites index.html + ES-module import specifiers) and emits precompressed `.br`/`.gz` sidecars per file; the dist static server ships sidecars directly and only falls back to lazy compression when one is missing. The app server prefers `public-dist/` when present and serves assets `immutable`; delete `public-dist/` (or skip building) for dev mode on plain `public/`. Restart the server after building. |

## Benchmarks (perf campaign 2026-09-06)

| Task | Command | Measures | Needs |
|---|---|---|---|
| Server endpoint latency | `npm run bench` | cold boot, per-endpoint p50/p95 + chronological `first` sample, wire/raw bytes + negotiated encoding (browser-like `gzip, deflate, br` by default; `--accept-encoding identity` to compare), `app.js`, and suggestions + deals 8×5 bursts; static URLs resolve via `public-dist/manifest.json` in dist mode. Flags: `--port`, `--reps`, `--quiet`, `--json` (tools/bench-server.js) | a built projection DB (`data/prices.db` — build with `npm run build-db`; override with `JSONL_PATH`/`PRICES_DB` env) |
| Archive load / RAM | `npm run bench:archive` | JsonlObservationRepository load time + RSS, full calculateSales pass (tools/bench-archive.js) | `data/prices.jsonl` (override with `--jsonl <path>`) |

Both are read-only against the archive and safe to run anytime; they never
call retailer APIs. Re-run after each nightly archive growth to watch trends.

## Known slow / side-effecting checks

- `test/local-archive-runner.test.js` — runs the real shell script with a fake npm (no network, no real archive).
- `npm run archive:local` and any `npm run <retailer>` — **live network collection, mutates data**. Not tests.

## Verify after a change

1. `npm run check` (syntax)
2. `npm test` (full suite) — or the targeted test files for the layer you
   touched (never a bare directory — see `verification.md`)
3. `npm run pack:check` if you changed `package.json` `files` or exports

## Filing tickets (gh)

`gh issue create` aborts entirely when a `--label` value does not exist
(recurring friction; struck 2026-09-16). This repo's labels are the 9 GitHub
defaults plus `collection` — nothing else. The `[area]` prefix in ticket
titles (`[collection]`, `[quick-scan]`, `[config-review]`, `[server]`, …) is
a title convention, NOT a label: pass only a label from that list (or none).
