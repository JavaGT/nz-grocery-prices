# Grocery prices — implementation handoff

## Current objective

Run retailer price collection on this Mac and serve the completed archive to a hosted app. GitHub Actions collection has been intentionally removed.

## Current agent status — 2026-09-15

The 2026-09-15 05:00 non-grocery rotation was **healthy** (okFraction 0.88,
streak 1) — first run with #82's in-process Shopify pacing live: first-try ok
166/250 (was 99), 84 first-try failures all `shopify 429`, catch-up capped at
60 healed 54. The residual cross-process burst is what the same wave then
fixed: **#84** (`45ccf3e`) splits the nightly rotation into a Shopify lane
capped by `--shopify-concurrency` (default 2, staggered starts) and an
other-platforms lane at `--concurrency`; verify the 2026-09-16 05:00 health
line shows the first-try improvement. **#85 decided: port ikea to the shared
paced seam** (spec in the ticket; next wave can claim it). Quick-scan filed
**#86** (server.js `#finalizeResponse` serializes undefined `_requestId` —
latent ReferenceError on cookie-only responses), **#87** (matcher evidence
hashes depend on argument order — confirmed pairs churn when discovery order
flips), and **#88** (evaluate: `.text()` fallback bypasses the maxBytes cap).
Scan: `docs/agent/reports/quick-scan-20260915.md`; review:
`artifacts/reviews/2026-09-15-1010-hostile-review.md`. **#82/#83/#84 closed
(#84 landed this wave: `45ccf3e` + review fixes `ec73ade`, hostile review
reconciled — `artifacts/reviews/2026-09-15-1010-hostile-review.md`).**

The same run's **attempt 2** (10:11 firing) re-verified collection healthy
(0500 rotation okFraction 0.88 streak 1; 03:30 breadth lanes green), then
landed **#86** (`aaf3605` — finalizeResponse serializes `_requestId`, keeping
the documented underscore wire key) and **#88** (`a19f01b` — readBodyText
.text() fallback now rejects oversized non-stream bodies; doc claims scoped),
hostile-reviewed (**MINOR** / docs-only **FIX-FIRST**, fully reconciled in
`8ca3d71` — every shifted fetch-with-retry.js doc anchor re-pinned across
shared-transport/freshchoice/woolworths/platform-storefronts, cookie-only
test gets AbortSignal.timeout, multibyte + boundary cap fixtures), **#86/#88
CLOSED**. Review: `artifacts/reviews/2026-09-15-1010-attempt2-hostile-review.md`.
Follow-ups filed: **#90** (implement: finalizeResponse envelope omits
hardening headers/_freshness), **#91** (evaluate: parseJsonResponse
.json()-only path bypasses the cap — test-double-only).
config-review
session-mining remains deferred to follow-up **#53** (2026-09-17).

The same day's **1100 wave** (11:01 firing) re-verified collection healthy
(identical evidence, nothing newer had run), then claimed **#90**:
`be86387` unified every JSON response header set via a shared
`#jsonHeaders` (per-path duplication was the bug mechanism) so the
cookie-only finalize path now sends nosniff / frame-options /
referrer-policy / vary. Its hostile review returned **FIX-FIRST** and
falsified the original "no `_freshness`" rationale — `freshness()` is
invoked eagerly at ctx construction, so the `_meta` read was already paid,
and MUST-21a requires the envelope on every response — reconciled in
`871fd32`: the finalize body is exactly `{ _requestId, _freshness }` via a
shared `#freshnessEnvelope`, cookie-only test pins the exact key set, the
security probe now proves the finalize path. **#90 CLOSED**. **#91** was
evaluated natively and closed "not worth doing" (test-double-only branch,
unreachable from production responses, cap routing impossible at its
precondition, deliberately pinned by
test/adapters/fetch-with-retry.test.js:546). Review:
`artifacts/reviews/2026-09-15-1100-hostile-review-be86387.md`. quick-scan
not re-run (no commits between waves); config-review stays deferred to
**#53** (2026-09-17).

STALE SNAPSHOT (2026-09-15): the ticket list and statuses below are
historical; the authoritative open set is
`gh -R JavaGT/nz-grocery-prices issue list --state open` plus the newest
`artifacts/automation-receipts/` receipt (AGENTS.md has caught this file
listing closed tickets as open before, e.g. #53).

Open decision/follow-up tickets currently relevant to agent work: **#50,
#51, #52, #53, #54, #55, #57, #58, #60, #61, #68, #69, #70, #73, #74, #75,
#85, #87, #89**. Tickets **#33, #59, #62–#67, #82, #83, #84,
#86, #88, #90, #91** are
closed. Use `gh -R JavaGT/nz-grocery-prices issue list
--state open` before filing a new finding; the list above is a handoff
snapshot, not a replacement for the tracker.

## Scheduled round 2026-09-10 (collection health + improvement pass)

Sep 10 03:30 nightly: **all five lanes healthy** (paknsave 11,079;
newworld 13,843 full discovery walk as predicted; woolworths 17,179;
freshchoice 3,149 long walk; warehouse 1,022). Gate streak 1/3 — Sep 9
newworld transient-500 loss (closed as #31, watch #33) reset it; needs two
more healthy nights.

Improvement pass ran two playbook lanes + a 5-seat review round; reports in
`reports/quick-scan-20260910.md` and `docs/agent/reports/config-review-20260910.md`.

- **#47 fixed** (`4b4c7b5`): LIKE wildcard escaping was a no-op (no `ESCAPE`
  clause) — searches with `%`/`_` returned wrong results. Shared
  `likeEscape()` + `ESCAPE '\'` on all 3 LIKE sites in
  `src/server/handlers/public.js`.
- **#48 fixed** (`2476ba2`): public handlers source time from the
  factory-injected clock, not `ctx.clock()`.
- **Pin tests** (`69a3790`): backslash-in-query, bare-ctx health, factory-
  clock deals TTL — closes the gaps the test-honesty review named.
- **#49 fixed** (`2abe03f`, config lane): verification.md/project-map.md now
  describe `deal_signals` as materialized; `.gitignore` `reports/` anchored
  (`265345f` — it was silently ignoring `docs/agent/reports/`).
- **Open tickets:** #50 (evaluate deals tiering in SQL), #51 (pnpm lanes
  tooling documented in ~/.zcode/AGENTS.md doesn't exist — build vs
  un-document), #52 (implement: private.js `rateLimitCheck` still reads
  `ctx.clock()`), #53 (config friction follow-up 2026-09-17).
- Full suite 1044/0; reviews: Luna + Muse + DeepSeek + native all
  APPROVED/MINOR-then-closed (test-honesty gaps closed same round).

## Perf trial 2026-09-09T100601 (latest change)

Second perf trial of the day, merged from four lanes (`spa`, `ingest`,
`analytics`, `endurance`): single-scan filtered search, session statement
reuse, two SPA dialog leaks fixed + bounded SPA GET cache, canonical
fingerprint memo + streamed compaction + `cloneJson` on the append path, and
analytics epoch/allocation work (~30–65 ms per nightly rebuild). Server
steady state proven at 1.16 M requests (no server memory changes needed).
Full report with owner-decision tickets: `perf-reports/perf-trial-2026-09-09T100601.html`
(untracked); lane evidence in `perf-notes/REPORT-{spa,ingest,analytics,endurance}.md`.

## Implemented local collection path

- `scripts/archive-daily-local.sh` runs the five existing retailer archive commands.
- It copies the existing archive to a same-directory temporary file, directs every collector to it, validates its JSONL, then atomically replaces the live archive only after every command succeeds.
- It preserves the original archive and cleans up its temporary file on failure.
- It rejects overlapping runs with a mkdir-based lock.
- It supports `ARCHIVE_FILE`, `NPM_COMMAND`, `PAKNSAVE_STORE` (optional —
  unset = every PAK'nSAVE store via `--all-stores`), `PAKNSAVE_DELAY_MS`,
  `NEWWORLD_STORE`, and optional `COLLECTOR_ENV_FILE` environment variables.
- `package.json` provides `npm run archive:local`.
- `test/local-archive-runner.test.js` proves successful publication and failure preservation using a fake npm executable.
- `ops/nz.grocery-prices.archive.daemon.plist.template` is the correct headless macOS `LaunchDaemon` template. It runs as a specified local user at 4:00am and does not contain secrets.
- `README.md` documents local collection and daemon installation.

## Verification already completed

```sh
sh -n scripts/archive-daily-local.sh
node --test test/local-archive-runner.test.js
plutil -lint ops/nz.grocery-prices.archive.daemon.plist.template
git diff --check
```

All passed. Do **not** run `npm run archive:local` as a smoke test unless intentionally collecting live retailer data: it performs network collection and may change `data/prices.jsonl`.

## macOS account resolution (resolved 2026-07-17)

The Directory Services record for `server` / UID 501 was repaired (by the Mac
administrator). All previously-failing commands now succeed:

```text
id -P                 -> server:********:501:20::0:0:Server:/Users/server:/bin/zsh
dscacheutil -q user   -> resolves (uid 501, gid 20, shell /bin/zsh)
sudo -l               -> (ALL) NOPASSWD: ALL
launchctl managername -> Background
```

No `collector.env` exists on this host: the historical
`/Users/server/Code/prices` path is gone (see "Collection scheduling" below)
and none was recreated in this repo. If a cookie or origin override is ever
needed (`WOOLWORTHS_COOKIE`, `FRESHCHOICE_ORIGIN`, `FRESHCHOICE_STORE_NAME`),
create the file outside git and pass it via env — never commit it and never
put secret values in the plist or logs.

## Multi-store collection (2026-07-17)

Daily archive collects **every store** where the retailer exposes a public
store list:

| Retailer | Mode | Count (approx) | Override env |
|---|---|---|---|
| PAK'nSAVE | all stores | ~57 | `PAKNSAVE_STORE` |
| New World | all stores | ~148 | `NEWWORLD_STORE` |
| FreshChoice | all storefronts | ~76 | `FRESHCHOICE_ORIGIN` or `FRESHCHOICE_STORE` |
| Woolworths | single fulfilment | 1 | `WOOLWORTHS_COOKIE` |
| Warehouse | national online | 1 | — |

One failed store does not abort the rest of that retailer's loop; the CLI
exits 0 if any store succeeded. Delays: `PAKNSAVE_DELAY_MS`,
`NEWWORLD_DELAY_MS`, `FRESHCHOICE_DELAY_MS` (default 1000 each).

**Woolworths** has no public multi-store price API (session/cookie picks one
fulfilment store). **Warehouse** prices are national, not per-store.

Expect the 4am run to take much longer than before (Foodstuffs + FreshChoice
across ~280 storefronts).

## Collection scheduling

The historical `nz.grocery-prices.archive` LaunchDaemon described in earlier
versions of this handoff is not installed on the current machine, and its old
`/Users/server/Code/prices` path no longer exists. The current breadth pilot is
the intended collection path. It runs PAK'nSAVE, New World, FreshChoice,
Warehouse, and Woolworths into separate `data/breadth-pilot-*.jsonl` archives.

The runner is `scripts/breadth-pilot-nightly.sh`, exposed as
`npm run breadth:nightly`. Since the 2026-09-05 perf campaign it runs four
PARALLEL lanes (paknsave→newworld stay serial on the shared Foodstuffs host;
freshchoice/warehouse/woolworths overlap on their own hosts), and discovery
checkpoints per archive with a 3-day TTL (`--force-discovery` bypasses it;
TTL-expiry nights re-walk whole categories including pages ≥ 1, so prices
and new products are at most 3 days stale — the approved trade-off).
Wall clock follows that TTL cycle: roughly every third night freshchoice
runs a full ~1,050-request re-walk (budget 1200, ~60-70 min) while the
nights between are near-zero for it (~8-10 min overall, bounded by the
woolworths full walk). Shared breadth helpers live in
`scripts/lib/breadth-helpers.js`; the facet-driven `foodstuffs-breadth.js`
web collector was deleted (the mobile script is canonical; `breadth-passes.sh`
drove it one banner per invocation until its removal on 2026-10-05).
`scripts/purge-breadth-archive.js` (deleted 2026-10-05)
removed 311 stray newworld records from the paknsave archive on 2026-09-05
(backup: `data/breadth-pilot.jsonl.pre-newworld-purge`; the tool refuses a
re-run while that backup exists). Watch the BREADTH-14 trial (foodstuffs at
3000 ms pacing) in the health log for a week. Open follow-up: BREADTH-13
sidecar index snapshot (issue #7, design notes there).
Install `ops/install-breadth-agent.sh` when scheduling is wanted. It installs a
3:30am user LaunchAgent from
`ops/nz.grocery-prices.breadth.agent.plist.template` and deliberately does not
write the app's authoritative `data/prices.jsonl` archive. The nightly
non-grocery rotation is scheduled separately: `sh ops/install-retailers-agent.sh`
installs a 5:00am user LaunchAgent (see `docs/agent/command-map.md`).

Health rules (hardened 2026-09-05 after two silent/lost pilot nights; the
min-products floor is PER-LANE, #275): the Foodstuffs pair binds its
`--min-expected-products` floor only on discovery nights and judges other
nights per-node; FreshChoice waives the floor on a pure skip night
(`skippedDiscovery > 0 && seededDiscovery === 0`); woolworths and warehouse
enforce it unconditionally every night. Bootstrap fetches (store list /
category tree / sitemap) retry in
rounds before a lane aborts; the Warehouse walker re-crawls fresh every
run (its offset manifest stalled the lane at 0 products while reporting
healthy — `--resume` opts back in for crashed manual crawls). Gate state:
`node scripts/breadth-pilot-gate.js` (3 consecutive healthy nights). Since
2026-09-11 (BREADTH-17/#33) the runner retries a bootstrap-aborted
Foodstuffs banner once per run after a 300 s cool-down
(`BREADTH_FS_CATCHUP_DELAY_S`, disable with `BREADTH_FS_CATCHUP=0`), and
the gate judges each retailer by its LAST health line of the run — a
healed retry counts as a healthy night.

### 2026-09-07 incident check + hardening

The nightly check found both Foodstuffs lanes unhealthy on the Sep 7 run
(paknsave 183/11k products, newworld 89/13.7k; exit 1) and paknsave lost
outright to a tree-endpoint 500 stretch on Sep 5 (3×10s bootstrap rounds
were not enough). Root causes fixed the same morning:

- **Floor recalibration** (`scripts/foodstuffs-mobile-breadth.js`): nights
  that seed only a few stale straggler nodes inside an otherwise-fresh TTL
  window are judged per-node (any page failure, error, empty seed, budget
  or circuit stop fails the lane) instead of tripping the catalogue-wide
  floor. Discovery nights (≥ half of tree nodes seeded) keep the strict
  floor. Discriminator: `treeNodes` (total plan nodes) now in the summary.
- **Page-level retry**: failed page requests are re-queued by the walker
  (`DEFAULT_PAGE_RETRY_ROUNDS=2`), then mark `incompleteCoverage` with a
  named path instead of silently dropping the category for the night.
- **Bootstrap rounds raised**: `DEFAULT_BOOTSTRAP_ROUNDS` 3→5,
  `DEFAULT_BOOTSTRAP_GAP_MS` 10s→30s (~2.5 min of 500-stretch tolerance).
- **Durable diagnostics**: logs moved from volatile `/tmp` to
  `data/logs/` (`nz-grocery-breadth.{log,error.log,health.jsonl}`); the
  health line now carries error/warnings/discovery counts; an unhealthy
  lane's full summary JSON is appended to the run log. Existing /tmp
  health history was copied across.
- **Scheduling reconciled with reality (2026-09-07)**: the nightly is a
  user **LaunchAgent** (`~/Library/LaunchAgents/nz.grocery-prices.breadth-pilot.plist`),
  not a LaunchDaemon — it fires while the user is logged in. Its
  stdout/stderr now also land in `data/logs/` (agent.{out,err}.log; the
  old plist is backed up beside it as `*.pre-durable-logs.bak`).
  `ops/install-breadth-daemon.sh` + the daemon template (never used,
  second-schedule hazard) were replaced by `ops/install-breadth-agent.sh`
  + `ops/nz.grocery-prices.breadth.agent.plist.template`, which render
  byte-identically to the deployed agent and need no sudo. A spent
  one-shot `nz.grocery-prices.breadth-report-20260904` LaunchAgent
  (fired once, failed on a missing agent binary) was removed.

No material data hole: the Sep 6 full walks superseded the Sep 5 loss, and
the Sep 7 cheap night only missed a straggler refresh. Watch the first
post-fix nightly (2026-09-08 03:30 NZST) — an unhealthy lane now leaves a
full forensic summary in `data/logs/nz-grocery-breadth.log`.

### 2026-09-09 incident check — hardening verified, #31 closed

The Sep 8 03:30 post-fix nightly had both FS lanes healthy (paknsave
straggler refresh; newworld skip night, 780 nodes TTL-fresh). The Sep 9
nightly lost newworld to another transient tree-endpoint 500 stretch: all
5×30s bootstrap rounds exhausted, crawl aborted before seeding, other 4
lanes healthy, streak 0/3. The forensic branch worked as designed — full
summary JSON in `data/logs/nz-grocery-breadth.log` naming the cause. A
bounded probe at ~10:15 NZST returned 200/15 nodes for the same Albany
call, so transient, no fix warranted. BREADTH-16 (#31) closed on this
evidence; the recurring-stretch question is BREADTH-17 (#33). Sep 10 is
necessarily a newworld discovery night (all nodes past the 3d TTL since
the Sep 6 full walk) — expect a full walk in the next health line.

## Retailers campaign — 502 NZ retailer scrapers (2026-09-06)

`retailers/` holds a price·product scraper roster grown from 50 → 100 → 500
goals (one subfolder per retailer, all emitting canonical PriceObservation
records). Status: **500-GOAL MET — 502 adapters live-verified** (497 campaign
folders + 5 existing); manifest + per-retailer evidence: `retailers/README.md`.

- Pre-existing adapters (woolworths, paknsave, newworld, freshchoice,
  warehouse) count as 5; 497 campaign adapters live in `retailers/<slug>/`
  (index.js + collect.js + README.md).
- Shared families in `retailers/_lib/`: shopify (the dominant family — the
  bulk of the roster, including ~120+ stores mined from StoreCensus
  directory listings), magento-graphql (rebel/briscoes shared backend, `Store` header),
  html-grid (profile-driven SSR tile parser: hunting-fishing, animates,
  macpac, supercheap, paper-plus, harvey-norman, the-bottle-o, pet-direct,
  pbtech),
  sfcc-updategrid + curl-transport (noel-leeming; Node fetch 403s — TLS
  fingerprinting), next-data (bunnings __NEXT_DATA__/Coveo), algolia
  (super-liquor; paginationLimitedTo workaround = Id-sliced numericFilters
  walk), jsonld-pdp (officemax, commonsense, moore-wilsons; sitemap +
  per-PDP), estar-category (liquorland, baby-factory, whitcoulls, glassons, postie, number-one-shoes; spread
  -payload window.category parser).
- New families: constructor-io (Kmart NZ product discovery), next-data (Bunnings Coveo results), ikea letter-sweep search.
- Blocked this round: HyperDrive (client-rendered ERP), Oderings/Bin Inn (no online pricing), Trade Me (SPA), Lewis Road Creamery + misola ($0.00 products.json — POS/subscription pricing), thursday-plantation (zero priced variants on page 1).
- Runner contract: `collect.js --out F|--stdout [--max-pages] [--page-size]
  [--max-observations]`; validates every record with `parseObservation`;
  refuses the live archive. Cost-per-request adapters (mitre-10,
  moore-wilsons, officemax) map --max-pages×--page-size to a product budget.
- Blocked (evidence in manifest): Chemist Warehouse (FredHopper 500s to
  curl; in-browser fetch works), Kmart + Farmers (Akamai), Four Square +
  Gilmours (Foodstuffs NI mobile API now serves MNW only), Kings/Bin Inn/
  Oderings (no online pricing discoverable via curl). Roster swaps are
  recorded in the manifest.
- Gates: `npm run check` includes `retailers/*`; `test/retailers/`
  holds family + registry tests (registry asserts every folder's
  RETAILER/createClient contract and the ≥500-total gate).

## Broader product/app state

- Website first vertical slice: `/Users/server/Code/workbench/projects/grocery-prices` (**price•minder** redesign implemented).
- Public homepage: image-led "Best deals right now" from `/api/deals` (history-backed + advertised, explicit price context).
- Signed-in dashboard: deal ledger, watch list, preferred stores (Workbench session cookie).
- Visual source: `docs/designs/price-minder-refined-mockup.html`. Brief: workbench `projects/grocery-prices/IMPLEMENTATION-BRIEF.md`.
- It uses Workbench built-in username/password sessions and SQLite for private account data.
- Public product search/history reads the SQLite price projection; the JSONL archive remains the authoritative rebuild input.
- Price contexts are explicit: Foodstuffs physical store, Woolworths pickup/fulfilment, FreshChoice store-site, Warehouse national online.
- `DECISIONLOG.md` and `docs/wayfinding-mvp.md` contain the product decisions. `docs/sqlite-website-design.md` is a future scale/read-performance design, not the current archive implementation.

## Repository hygiene

This handoff predates the CORE-6 dashboard deletion on 2026-08-24. The
repository is now clean with respect to the legacy dashboard; local scheduling
work is confined to the runner, LaunchAgent template, focused runner test,
README, and this handoff.

CORE-5 (2026-08-24) shrank the package root to exactly 8 exports:
`PriceArchive`, `JsonlObservationRepository`, `MemoryObservationRepository`,
`parseObservation`, `calculateSales`, `calculateOngoingSales`,
`buildPriceSeries`, `toAgentFeed`. Retailer clients moved to subpath exports
only (`nz-grocery-prices/foodstuffs` etc.); ArchiveIndex, record codecs,
locking, and repair helpers are internal. `src/index.d.ts` and the adapter
`.d.ts` files are hand-maintained contracts, gated by
`test/types-surface.test.js` (no TS compiler exists). README's "Library API"
section documents the new surface.

## Deferred unknowns (resolved 2026-07-17)

### FTS5 full-text search

The projection schema does **not** use SQLite FTS5. Search uses `LIKE` with a
`COLLATE NOCASE` index on `products.name` (see `src/sqlite/migrations/projection/001_initial.sql`
and the `listProducts`/`searchSuggestions` handlers). The spec mentioned a future
`002_fts_product_search.sql` migration, but it was never needed — `LIKE` + NOCASE
index performs adequately for the current product count (~9,000). FTS5 remains an
option if search latency becomes a problem at scale.

### SPA auth endpoint alignment

The SPA and server are fully aligned: all 19 API paths the SPA calls
(`/api/deals`, `/api/products`, `/api/auth/*`, `/api/watch-list`, `/api/preferred-stores`,
`/api/saved-searches`) have matching server routes. The
historical Workbench paths (`/auth/me`, `/auth/login`, `/watch-list` without
`/api` prefix) were migrated during P4.4.

One conceptual gap: there is no `/api/auth/me` session-probe endpoint. The SPA
relies on 401-driven re-authentication — a 401 on any private endpoint dispatches
an `auth:required` event that routes the user to the settings view. If a
"restore session on page load" UX is wanted later, a `GET /api/auth/me` endpoint
would need to be added on both sides.

### Workbench user migration

The Workbench prototype at `/Users/server/Code/workbench/projects/grocery-prices/`
has a `User` table (Workbench schema, `password` column) but currently has
**zero users**. The prices app uses `crypto.scrypt` with a `saltHex:digestHex`
format that differs from Workbench's hash format. Since there are no users to
preserve, **re-registration** on the prices app is the expected path. If real
Workbench users existed, a one-shot migration script porting `User.username` and
`User.password` into the prices `app.db` `users` table would be required, but
the hash formats are incompatible without a compatibility shim.
