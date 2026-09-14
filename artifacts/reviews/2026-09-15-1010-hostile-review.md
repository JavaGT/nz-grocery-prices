# Hostile review — commit `45ccf3e` (#84, Shopify lane cap)

- Repo: `JavaGT/nz-grocery-prices`, working tree at `/Users/server/Development/nz-grocery-prices`
- Commit under review: `45ccf3e` "fix(collection): cap concurrent Shopify children in the nightly rotation (#84)"
- Files in scope: `scripts/retailers-nightly.js`, `test/retailers-nightly.test.js` (the commit's only two files; the docs (`HANDOFF.md`, `docs/agent/command-map.md`) were updated in a later docs commit `4462b3a`).
- Mode: read-only. No repo file was modified except this report. Foreign-lane dirty files (`retailers/_lib/estar-category.js`, `retailers/_lib/jsonld-pdp.js`, `retailers/_lib/magento-graphql.js` and their tests) were **ignored** and are not reviewed.
- Tests run: `node --test test/retailers-nightly.test.js` → 13/13 pass (`duration_ms 85.8`). No live collector, no `npm test`, no `git` mutation.

## Verdicts

| Area | Verdict | One-line evidence |
| --- | --- | --- |
| Concurrency correctness | **MINOR** | No shared-cursor race (`idx` read+write has no `await` between, `scripts/retailers-nightly.js:332-334`), cap works; but `NaN`/`undefined` limit silently drops a whole lane (`:327`). |
| Classification | **MINOR** | Accurate on today's roster (454/497 true, 0 false positives, 0 real misses); non-recursive scan and path↔edge coupling are the soft spots. |
| Behavior changes | **MINOR** | Import/catch-up/cursor/health contracts preserved; total children 4→6, and a ~228-Shopify window now runs 2-wide (≈2× wall time), unmeasured. |
| Test honesty | **FIX-FIRST** | Lane test sets `concurrency === shopifyConcurrency === 2`, so it passes even if the Shopify lane ignores `--shopify-concurrency` — proven with a mutant run. |
| Doc drift | **APPROVED** | File docstring, usage, and exported JSDoc match behavior; `runQueue` is the only undocumented helper. |

**Overall: FIX-FIRST** — the mechanism is correct and safe, but the commit's central claim (the Shopify lane actually honours `--shopify-concurrency`) is not covered by any test, and there is a silent-drop input hole. Both fixes are small.

---

## What the commit does

- Imports the shared gap constant for the stagger: `scripts/retailers-nightly.js:64`.
- Adds `shopifyConcurrency` default 2 and the `--shopify-concurrency` flag: `:81`, `:100`, `:131`.
- Adds `slugUsesShopify(dir, slug)` — a text scan of every `.js` file in the slug dir for the substring `_lib/shopify`: `:175-192`.
- Splits the rotation `window` once into `shopifyQueue` / `otherQueue` using `opts.isShopifySlug ?? slugUsesShopify(...)`: `:284-288`.
- Replaces the single worker pool with `runQueue(queue, limit, startStaggerMs)`, run as two lanes: `:325-341`.

---

## Area 1 — Concurrency correctness

### The lane split and cap are correct

- Each `runQueue` call closes over its own `idx` (`scripts/retailers-nightly.js:326`), so the two lanes cannot race each other.
- Inside a worker, `const slug = queue[idx]; idx += 1;` is synchronous — there is no `await` between the read and the increment (`:332-334`). On a single-threaded runtime that read-modify-write is atomic, so no slug is collected twice and none is skipped. **No shared-cursor race.**
- Worker count `Math.max(1, Math.min(limit, queue.length))` (`:327`) correctly handles "queue shorter than limit" (creates only as many workers as items) and an empty queue (one worker that exits immediately). Harmless.
- The stagger is applied to `workerIdx > 0` only, before the worker's first `collectOne`, and only for the Shopify lane (`:330`, `:339`). With the default limit 2 exactly one sibling start is delayed by `DEFAULT_REQUEST_GAP_MS`. That matches the docstring.

### F3 — a `NaN`/`undefined` limit silently drops an entire lane (MINOR)

`Array.from({ length: NaN })` yields an empty array, and `Math.max(1, Math.min(NaN, n))` is `NaN` (`:327`). When `opts.shopifyConcurrency` is not a finite number, **zero** Shopify workers are created; those slugs never enter `results`, so they get no `collect` health line, no catch-up (the `unhealthy` filter requires a `results` entry — `:349-352`), and no import. The only signal is a reduced `okFraction` (still `attempted = window.length`, `:395-397`).

Reachable paths:
- `--shopify-concurrency` with a missing value: `parseArgs` stores `undefined` (`:124-127`) then `Number(undefined)` → `NaN` (`:131`). A normal CLI run is safe only because the default is 2 — the flag itself is unvalidated, like every other numeric flag.
- An explicit `shopifyConcurrency: undefined` override from any future caller (the merge at `:257` lets `undefined` win over the default).
- `--shopify-concurrency 0` is not "off": `Math.max(1, Math.min(0, n))` = 1, so it silently degrades to a serial lane (`:327`). Safe direction, but undocumented and surprising.

Measured against the unmodified module (4 slugs: s1,s2,s3,o1; three Shopify):

```
shopifyConcurrency=2:         collected=4  maxShopifyInFlight=2  collectLines=4  attempted=4 ok=4 healthy=true
shopifyConcurrency=0:         collected=4  maxShopifyInFlight=1  collectLines=4  attempted=4 ok=4 healthy=true
shopifyConcurrency=NaN:       collected=1  maxShopifyInFlight=0  collectLines=1  attempted=4 ok=1 healthy=false
shopifyConcurrency=undefined: collected=1  maxShopifyInFlight=0  collectLines=1  attempted=4 ok=1 healthy=false
```

This is the same class of flaw the pre-existing single pool had for `--concurrency`; the commit does not introduce it, but it adds a second silent-drop path and does not fix the first. Minimal fix: validate numeric flags (finite, `>= 1`) in `parseArgs`, or sanitise the limit at `:327` and log/`runLog` when a non-empty lane gets zero workers.

---

## Area 2 — Classification

### On the real roster it is accurate today

- `slugUsesShopify` matches exactly the 454 roster slugs that import `ShopifyCatalogClient` from `_lib/shopify.js`; every one of those imports sits directly in `index.js`. I found **no** Shopify adapter with a non-matching path spelling and **no** non-Shopify adapter whose sources mention `_lib/shopify`, so on the shipped roster there are currently **0 false positives and 0 real misses**.
- The unit test exercises the direct, indirect (re-export through a local `client.js`), plain-`http`, and missing-dir cases (`test/retailers-nightly.test.js:50-71`). Because `readdirSync` lists the whole dir, the "indirect" case genuinely works as documented.

### F4a — the scan is non-recursive and swallows read errors (MINOR)

`readdirSync` returns subdirectory names too; `readFileSync` on a directory throws `EISDIR`, which is caught and treated as non-Shopify (`scripts/retailers-nightly.js:183-190`). A slug that keeps its Shopify client in a subdirectory would be a **miss → uncapped lane**, i.e. exactly the #84 failure the docstring names as the failure mode (`:171-173`). No slug dir has subdirectories today, so this is latent, not live.

### F4b — path bias vs. platform edge (MINOR)

The classifier equates "imports `_lib/shopify`" with "consumes Shopify's per-IP edge budget". Two cases where those diverge:

- 17 slug dirs advertise `platform: shopify` in their README but actually import `_lib/woocommerce.js` (e.g. `winebox`, `vino-fino`, `art-collective`, `zealong-tea`, `nevalea-alpacas`, `earth-sea-sky`). These are WooCommerce now; the README text is stale. They correctly land in the uncapped lane, but the READMEs are misleading for any future classifier work.
- Two genuinely Shopify-hosted stores run through the *uncapped* lane: `moore-wilsons` (headless Shopify Hydrogen, `_lib/jsonld-pdp.js`) and `unity-books` (`hydrogen-pdp`), both hitting their Shopify-hosted domain via SSR pages. If Shopify's edge budget is charged per hosting edge rather than only on `/products.json`, these are misses. Impact is bounded to 2 slugs today; direction of harm is the #84 rate bug, direction of false-positive is "one child runs slower".

---

## Area 3 — Behavior changes for existing flows

All the contracts I checked are preserved:

- **Import ordering** still iterates `window` in rotation order after both lanes join (`scripts/retailers-nightly.js:374`), independent of lane completion order.
- **Catch-up order** is still `window.filter(...)` order (`:349`) and still serial (`:357-364`); `catchupMax` truncation (`:354`) unchanged.
- **Rotation cursor** is computed from `planBatch` before the split (`:265-267`) and written once at the end (`:426`); override runs still do not touch it (`:263`, `:426` condition).
- **Health JSONL** schema (`collect`/`import`/`summary`) is unchanged. The only writer change is the human run-log start line, which gains ` shopify=N@K other=M` (`:288`) but keeps `mode=...`. I grepped the repo for consumers of that line (`mode=rotation`, `retailers-nightly start`, `shopify=`) and found none outside this script and its tests.

Two quantity changes worth recording:

- **Total child concurrency is now `concurrency + shopifyConcurrency`** (4 + 2 = 6 by default) where it was 4. The `other` lane is uncompensated; the Shopify lane's budget is the one that matters for #84, so this is a throughput addition, not a regression.
- **Nightly wall time roughly doubles for the bulk of the roster.** 454 of 497 roster slugs classify Shopify, so a default 250-slug window is ~228 Shopify running 2-wide instead of 4-wide. There is no per-run wall-time budget or test that the 250-slug window still fits its slot, and no `runLog`/health field that would surface a growing `seconds` trend beyond the summary's `seconds` (`:423`). Worth watching in the next few health summaries.

### Residual effectiveness vs. the #84 claim (MINOR, unverified)

The cap reduces the aggregate Shopify rate from `4 children × 2 req/s = 8 req/s` to `2 × 2 = 4 req/s`; the 500 ms start stagger only de-phases the first page-1 request of the second child, it does not reduce the steady-state rate (each child keeps its own 500 ms platform chain — `retailers/_lib/http.js:33-48`, `retailers/_lib/shopify.js` `SHOPIFY_PACE_KEY`). Whether 4 req/s sits under Shopify's limit is inferred, not measured. The commit's "the lane cap should stop [`catchupMax`] binding" is likewise an assumption: the 2026-09-15-0500 evidence was 84 failures at concurrency 4 against a catch-up cap of 60, so the cap *did* bind; at concurrency 2 the failure count must fall below 60 for that statement to hold, and nothing today measures that.

---

## Area 4 — Test honesty

### F1 — the cap assertion is vacuous for the very parameter under test (FIX-FIRST)

The lane test sets `concurrency: 2` **and** `shopifyConcurrency: 2` (`test/retailers-nightly.test.js:97-98`). The assertion `maxInFlight.shopify === 2` (`:109`) therefore cannot distinguish "the Shopify lane used `shopifyConcurrency`" from "the Shopify lane used `concurrency`" — both produce 2 workers. The stagger assertion (`:112-116`) and the run-log assertion (`:118`) are likewise computed from `opts.shopifyConcurrency` regardless of which limit the lane used.

I proved this empirically. I copied the script to a scratch dir outside the repo, changed only the Shopify-lane call from `opts.shopifyConcurrency` to `opts.concurrency` (`scripts/retailers-nightly.js:339`), and replayed the committed test's three assertions:

```
MUTANT (Shopify lane ignores --shopify-concurrency): ALL COMMITTED LANE ASSERTIONS PASS
maxInFlight: {"shopify":2,"other":2} sleeps: [500]
```

So the single test that is supposed to prove #84's fix passes against a build where the fix does nothing. Minimal fix: make the limits differ (`concurrency: 3` or `4`, `shopifyConcurrency: 2`) and assert `maxInFlight.shopify === 2` **and** `maxInFlight.other === 3` — then the ignorant-implementation mutant fails.

### F2 — the stagger is asserted by call count, not ordering (MINOR)

The injected `sleep` resolves instantly (`:100-102`), so the test records that a `500` sleep was requested exactly once (`:112-116`) but proves nothing about *when* — moving `await sleep(...)` after the worker's first `collectOne` would still pass. There is also no test that ties classification to the lane split end-to-end: the lane test injects `isShopifySlug` (`:103`), and `slugUsesShopify` is only exercised against synthetic files (`:50-71`). A one-line integration assertion against the real roster (or a representative real slug) would catch a future import-path change silently dumping 228 Shopify slugs into the uncapped lane. The other committed test additions (`defaults` at `:23`,`:27`) are sound but only pin `parseArgs`.

---

## Area 5 — Doc drift

- The file docstring (`scripts/retailers-nightly.js:32-44`), the `Usage:` block (`:41-43`), the `slugUsesShopify` JSDoc (`:166-174`), and the `runRetailersNightly` opts JSDoc (`:254`) all match the implementation — including the honest note that misses land in the uncapped lane and false positives only slow one child.
- Nits: the docstring says "text-scan every `.js` file", but the scan is non-recursive and silently tolerates unreadable files (`:183-190`); `runQueue` has no JSDoc despite being the new load-bearing helper; and `HANDOFF.md`/`docs/agent/command-map.md` were updated in `4462b3a` rather than in this commit (fine, but the commit alone leaves docs briefly stale).

---

## Recommended minimal changes (in priority order)

1. **Make the lane test discriminating** (F1): `concurrency: 3`/`4` with `shopifyConcurrency: 2`, assert both lanes' maxima.
2. **Validate numeric flags** (F3): reject/sanitise non-finite `--shopify-concurrency`/`--concurrency` (and `--batch`), or at minimum guard `runQueue`'s worker count and log an empty lane, so a mistyped flag cannot silently drop ~228 slugs.
3. **Prove the stagger ordering** (F2), and add one real-roster classification assertion.
4. **Record a nightly wall-time budget** for the 250-slug window now that the Shopify lane is 2-wide (Area 3), so a slot overrun is visible rather than inferred.

## Evidence commands (read-only)

- `git show 45ccf3e` — full diff.
- `node --test test/retailers-nightly.test.js` → 13 pass, 0 fail.
- Roster classification: `grep -rl '_lib/shopify' --include='*.js' retailers` → 454 slug dirs (all `index.js` direct imports); 43 non-Shopify; 0 cross-contamination.
- Mutant harness (scratch dir, no repo file touched): Shopify lane call rewritten to `opts.concurrency` → committed lane assertions still pass.
- Edge-case harness against the unmodified module: `shopifyConcurrency ∈ {2, 0, NaN, undefined}` → collected `{4,4,1,1}`, `maxShopifyInFlight {2,1,0,0}`.

## Hostile-review checks that came back clean

- No shared-cursor race; per-lane closures; atomic `idx` increment.
- Empty queue, short queue, and `limit > queue.length` all behave.
- Import order, catch-up order, rotation cursor, and health schema unchanged; no external parser of the changed run-log line.
- On the real 497-slug roster, classification has no false positives and no live misses.
