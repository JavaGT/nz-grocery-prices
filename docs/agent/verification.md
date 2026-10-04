# Verification — `nz-grocery-prices`

How to confirm a change works. Pair with `command-map.md`.

## Required checks before handoff

1. **`npm run check`** — syntax-checks every source file. Fast. Always run.
2. **`npm test`** — full suite. All self-contained:
   - temp dirs in `os.tmpdir()` for JSONL/DB fixtures
   - in-process HTTP server on port `0` for app/API tests
   - (The legacy dashboard child-process test was deleted with the dashboard
     in CORE-6.)
3. **`npm run pack:check`** — if you changed `package.json` `files`, `exports`,
   or `bin`.

No ESLint or TypeScript compiler exists. `npm run check` is the type gate.

## Targeted verification by layer

Never pass a bare directory to `node --test` on this machine's Node build —
the runner executes the directory itself as a failing test
(MODULE_NOT_FOUND). Spell the glob or files exactly as the table shows
(struck three times in the pain journal, 2026-09-15, 09-16, 09-18). Since
2026-09-20 a ZCode bash-guard rule (`~/.zcode/hooks/bash-guard.mjs`, #122)
hard-blocks bare-dir spellings at tool-call time — a bare-dir strike now
fails fast with the rejection message instead of a red-herring test run.

| Touched layer | Run |
|---|---|
| Agent docs/config only (`AGENTS.md`, `HANDOFF.md`, `docs/agent/`) | `git diff --check && npm run check && npm test` (no source-layer targeted test applies) |
| `src/adapters/` | `node --test 'test/adapters/*.test.js'` |
| `src/sqlite/` | `node --test 'test/sqlite/*.test.js'` |
| `src/server/`, `src/app/` | `node --test 'test/server/*.test.js' 'test/app/*.test.js'` |
| `src/matching/` | `node --test 'test/matching/*.test.js'` |
| `public/` (frontend) | `node --test 'test/frontend/*.test.js'` |
| `scripts/archive-daily-local.sh` | `sh -n scripts/archive-daily-local.sh && node --test test/local-archive-runner.test.js` |
| `scripts/woolworths-breadth.js`, breadth gate | `node --test test/woolworths-breadth.test.js test/breadth-pilot-gate.test.js` |
| `scripts/warehouse-breadth.js` + adapter, `scripts/lib/crawler.js` | `node --test test/warehouse-breadth.test.js test/crawler.test.js` |
| `scripts/foodstuffs-mobile-breadth.js`, `scripts/freshchoice-breadth.js` | `node --test test/foodstuffs-mobile-breadth.test.js test/freshchoice-breadth.test.js` |
| `scripts/lib/breadth-helpers.js` (shared breadth helpers, discovery TTL) | `node --test test/breadth-helpers.test.js` |
| `scripts/retailers-nightly.js` (non-grocery rotation orchestrator) | `node --test test/retailers-nightly.test.js` |
| `scripts/breadth-pilot-nightly.sh`, `scripts/lib/publish-breadth-projection.js` | `sh -n scripts/breadth-pilot-nightly.sh && node --test test/publish-breadth-projection.test.js test/breadth-pilot-nightly.test.js` |
| `scripts/breadth-report.js` | `node --test test/breadth-report.test.js` |
| `retailers/_lib/http.js` (per-origin pacing), `retailers/_lib/curl-transport.js` | `node --test test/retailers/http-pacing.test.js` |
| `src/archive.js`, `src/analytics.js` | `node --test test/archive.test.js test/analytics.test.js` |
| `src/index.js` + `.d.ts` public surface | `node --test test/types-surface.test.js`; `npm run pack:check` after any package.json change |
| `src/repository.js` writer/load/repair | `node --test test/repository-writer.test.js test/repository-load.test.js test/repository-repair.test.js` |
| `src/archive-index.js` | `node --test test/archive-index.test.js test/repository-writer.test.js test/repository-load.test.js` |
| `scripts/migrate-v1-archive.js`, v1 refusal paths | `node --test test/migrate-v1.test.js test/repository-load.test.js test/sqlite/rebuild.test.js` |

## Test seams (where a new test plugs in)

- **App server / API test** → `createTestServer({ records, appDbInit, skipProjDb })`
  from `test/server/server-helpers.js`. Builds fixture JSONL, projection DB,
  app DB, wires real `Auth`/`Server`, starts on port 0. Use `productRec` /
  `storeRec` / `offerRec` to build records.
- **Adapter logic test** → import the pure `to*Observation` / `parse*Products`
  function and pass hand-crafted fixture objects (see `test/adapters/*.test.js`).
- **Retailers campaign test** → family tests in `test/retailers/` pass fixture
  HTML/JSON through the `retailers/_lib/*` families and validate the result
  with `parseObservation`; `retailer-registry.test.js` imports every
  `retailers/<slug>/index.js` and asserts the RETAILER/createClient contract
  (no network).
- **Adapter network test** → construct the client with `{ fetch: stubFn,
  transport: "fetch" }` and `clock` for retry timing.
- **SQLite / projection test** → temp dir + `new ProjectionRepository(tmpJsonl,
  tmpDb)` + `rebuild({ force: true })` (see `test/sqlite/projection-repository.test.js`).
- **Archive-runner test** → fake-npm pattern in
  `test/local-archive-runner.test.js` (no network, no real archive).
- **v1 migration test** → temp-dir CLI pattern in `test/migrate-v1.test.js`:
  run `scripts/migrate-v1-archive.js` via `execFile` against temp copies only;
  never the live archive.
- **Frontend DOM test** → `installFakeDom()` + `await import(...)` of the real
  module (see `test/frontend/*.test.js`, proven by `ledger-row.test.js`). SEAM
  GAP, named 2026-10-05 (review of e7f6cd4): the fake DOM has NO layout engine
  (`getComputedStyle`, `getBoundingClientRect`, `offsetWidth` all absent), so
  CSS regressions — an unscoped `flex-basis` collapsing a sibling to 0px —
  pass green. A change that puts layout-bearing rules on shared classes must
  be checked in a real browser or scoped so only one context can match.

## Known footguns in verification

- **`npm run archive:local` and `npm run <retailer>` are NOT tests.** They hit
  live retailer APIs and mutate `data/prices.jsonl`. Never run them to "verify"
  a change.
- **`data/prices.jsonl` is live data.** Tests use temp dirs; never point a test
  at the real archive. Verify migrator behavior on live data by COPYING it to
  a temp path and dry-running the copy.
- **v1 fixtures are refused, not imported.** Post-CORE-6, a legacy v1 line in
  any fixture makes the loader/rebuild throw with the migrator command — that
  refusal is the expected behavior to assert, not a bug.
- **Node version.** SQLite/app/server tests fail on Node 20 with an
  `ERR_MODULE_NOT_FOUND` for `node:sqlite`. Use Node 26.3.1+.
- **Foreign WIP in the worktree changes what the suite runs.** `npm test` and
  targeted globs compile whatever is on disk, including another agent's
  uncommitted files. Check `git status --porcelain` first; while the
  `retailers/_lib` + `test/retailers` WIP lane is dirty (uncommitted since
  2026-09-17), a full `npm test` executes that lane's uncommitted tests —
  run `npm run check` + the targeted globs for YOUR files and note the
  full-suite skip instead, and treat a failing `test/retailers/*` WIP test
  in a glob run as the lane's, not yours (09-17 and 09-19 runs hit it; the
  09-20 → 09-24 waves skipped the full suite for exactly this reason).
  Update 2026-10-05: the jsonld-superliquor half landed (6f2ecb1) and the
  full suite ran green (1239/0 on 2026-10-04); only the estar/magento pair
  plus their two test files remain uncommitted-but-green — run `npm test`
  again and route around only those four paths; trim this bullet fully
  when they land.
- **Dead tables vs materialized tables.** `deal_signals` is NOT dead: the
  rebuild populates it via `src/sqlite/deal-materialization.js` (owner-approved
  2026-09-06, see DECISIONLOG), `/api/deals` serves those rows, and its parity
  with `src/analytics.js` is pinned by `test/sqlite/deal-materialization.test.js`
  — assert against it freely on rebuild/deals tests. `product_matches`, by
  contrast, is removed from the projection schema entirely (dead artifact);
  match truth is `app.db.product_match_pairs`. Don't write tests that assert
  against `product_matches`.
