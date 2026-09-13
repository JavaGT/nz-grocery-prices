# Hostile review — commits `2d7c2db` and `d5b9a20`

- Repo: `JavaGT/nz-grocery-prices`, working tree at `/Users/server/Development/nz-grocery-prices`
- Commits: `2d7c2db` (pacing / #82), `d5b9a20` (nightly health detail / #83)
- Mode: read-only. No working-tree file was modified. The dirty `retailers/_lib/jsonld-superliquor.js` + `test/retailers/jsonld-superliquor.test.js` (#60, another lane) were ignored and are **not** reviewed.
- Tests run: `node --test` on all 15 clean `test/retailers/*.test.js` (80 pass) plus the three named files (26 pass). No test changes were made.

## Verdicts

| Commit | Ticket | Verdict |
| --- | --- | --- |
| `2d7c2db` | #82 | **FIX-FIRST** |
| `d5b9a20` | #83 | **APPROVED** (minor untested edges, non-blocking) |

---

## `2d7c2db` — "pace the real transport and share one Shopify pace chain" (#82)

### What it does

- `shouldPace` changed from "pace only when `options.fetch === undefined`" to "pace unless a genuinely injected transport is passed": `retailers/_lib/http.js:57-60`.
- New `chainKey` parameter on `paceOrigin` (`retailers/_lib/http.js:33-48`), threaded through `getJson` (`:88-91`) and `getText` (`:112-115`) as `paceKey`.
- `ShopifyCatalogClient` passes the constant `SHOPIFY_PACE_KEY = "platform:shopify"` on both request paths (`retailers/_lib/shopify.js:23`, `:116`, `:142`).

### Correctness of the core fix — sound

- The predicate is right for how clients materialize the transport: every campaign client does `this.#fetch = options.fetch ?? globalThis.fetch` (e.g. `retailers/_lib/shopify.js:88`, `retailers/_lib/algolia.js:71`, `retailers/mitre-10/index.js:95`). After materialization the reference is the same function object as `globalThis.fetch`, so `shouldPace({ fetch: globalThis.fetch }) === true` and real runs now pace. Injected fixture/curl transports keep a different identity and still skip pacing. Verified by the new `shouldPace` assertion at `test/retailers/http-pacing.test.js:64`.
- The ticket's stated root cause (#82: unpaced default transport) is genuinely fixed. This is a real, load-bearing correction.

### `chainKey` semantics

- `key = chainKey ?? origin` (`retailers/_lib/http.js:35`) means a `paceKey` fully replaces the origin as the chain identity — intended, and the Shopify constant cannot collide with a real URL origin, so no practical `chainKey` collision.
- The namespace is shared between origin strings and caller-supplied keys; a future caller passing a literal origin as `paceKey` would silently merge two chains. Low risk, but a namespaced internal key (`pace:${chainKey}`) would remove the foot-gun.
- Module-global `originChains` (`retailers/_lib/http.js:25`) is never evicted. Keys are bounded by roster origins + one platform key, so this is not a leak in practice; still worth a comment.
- In-process-only scope is honestly labelled in code (`retailers/_lib/shopify.js:18-22`) and explicitly deferred by the ticket's fix plan ("Cross-process runner-level throttle filed separately"). The nightly spawns one child process per slug at `--concurrency 4` (`scripts/retailers-nightly.js:74`, `scripts/retailers-nightly.js:383-386`), so the shared chain bounds Shopify within a single worker, not across the 4 concurrent IP-shared children. The commit does not overclaim this, so it is a scope limit, not a defect.

### Regression risk for other callers — **the actual problem**

Flipping the global switch is not Shopify-scoped: it activates a 500 ms per-origin gap (`retailers/_lib/http.js:23`) for **every** `getJson`/`getText` caller. That is fine for one-request adapters, but **Mitre 10 is a serial same-origin detail crawl and now likely exceeds its nightly child timeout**:

- `Mitre10Client.collectProducts` defaults `{ maxPages = 1, pageSize = 200 }` (`retailers/mitre-10/index.js:118`) and awaits one `fetchProductDetail` per product in a sequential loop (`:122-148`).
- All detail requests hit the same origin `https://ccapi.mitre10.co.nz` (`retailers/mitre-10/index.js:23`, `:77`), so they land on one pace chain: ~200 requests → ~199 × 500 ms ≈ **100 s of added wall time**.
- The nightly passes only `--max-pages 1 --max-observations 500` and no `--page-size` (`scripts/retailers-nightly.js:248-253`), so `pageSize` stays 200. `--max-observations` is applied after collection (`retailers/_lib/runner.js`, `observations.slice`), so it does not bound requests.
- The measured unpaced baseline in the health log is `data/logs/nz-grocery-retailers.health.jsonl:1553`: mitre-10 `ok`, 200 observations, **93.7 s**. Adding ~100 s of pacing puts the run at ~190 s against the default child timeout `timeoutS: 180` (`scripts/retailers-nightly.js:75`). Nightly will kill it (`:397-402`) and record `timeout`.
- Extra stress: products that 404/410 (allowed at `retailers/mitre-10/index.js:87`) are fetched and paced but do **not** increment `fetched` (`:135-147`), so a shard full of delisted URLs spends an unbounded number of paced 500 ms slots while chasing 200 valid observations.

`--max-observations 500` does not save it, and the catch-up retry then re-runs the same crawl after the 300 s cooldown. The 0.8 ok-fraction gate (`scripts/retailers-nightly.js:77`) is at risk if mitre-10 (and any similar high-request-count adapter) now times out. Secondary adapters worth a per-caller audit for the same reason: `unity-books` (homepage + 20 PDPs ≈ 10 s, safe), `jsonld-pdp` (≈10 PDPs, safe), `algolia` slice-walk (one paced request per slice; slice count scales with max id / `sliceStep` and is not bounded by `--max-pages` — `retailers/_lib/algolia.js:121-140`). `ikea` is unaffected only because it bypasses `getJson`/`getText` and calls raw `this.#fetch` (`retailers/ikea/index.js:77`).

**Required before the next nightly:** bound the paced request count per child so `count × gapMs` fits `timeoutS`. The minimal options are (a) lower Mitre 10's default `pageSize` (e.g. ≤100) or have its `collect.js` pass `--page-size 50`, (b) add a per-adapter `gapMs`/`pace:false` override for bulk sequential detail loops, or (c) raise the per-slug timeout. (c) alone weakens the watchdog and should be paired with (a). Add a test that asserts the high-volume caller's worst-case request budget stays under the timeout.

### Test honesty

- `paceOrigin` unit tests are deterministic and good: fake clock, distinct origins/keys (`test/retailers/http-pacing.test.js:43-50`, `:24-41`).
- `shouldPace` predicate is pinned, including the materialized-transport case (`:64`).
- **Gap:** nothing pins the actual wiring claim in the commit message — that `ShopifyCatalogClient` shares one chain across two store origins. `test/retailers/shopify.test.js` was not touched by the commit and only injects a fixture fetch (`:139-148`), so it exercises the *unpaced* seam. The generic `paceKey` tests prove the mechanism, not that the Shopify client passes the key. A two-origin assertion (or a spy on the options reaching `getJson`) is missing.
- **Flake risk:** `getJson honors paceKey` (`:71-99`) uses real `Date.now()`/`setTimeout` and asserts `first < 60` and `second >= 100`. The `first < 60` bound is sensitive to a busy event loop. The fake-clock pattern used one test above would be more honest. `getJson paceKey chains are isolated per key` keys off `iso-${started}` (`:113`), which assumes millisecond uniqueness.
- The commit activates pacing for all callers but adds no test that a real (materialized) client is now paced end-to-end, and none that covers the latency budget the regression above exposes.

---

## `d5b9a20` — "nightly health detail keeps the error tail" (#83)

### What it does

`scripts/retailers-nightly.js:260-271`: flatten stdout, find all `/\w*Error: /g` matches, and slice 200 chars from the **last** match; otherwise fall back to the last 200 chars. New test at `test/retailers-nightly.test.js:99-134`.

### Correctness — sound

- Matches the ticket #83 requirement exactly: the thrown `Error: … <status> <statusText>` line sits at the flattened tail, and the slice now starts there.
- The test genuinely pins the new behavior rather than the old `slice(-200)`: the fixture precedes the error with 300 `f`s (`test/retailers-nightly.test.js:108-113`), so a plain tail slice would contain `ffff` and fail the `!failed.detail.includes("ffff")` assertion (`:133`). Good.
- Backward-compatible with existing nightly tests; full suite green.

### Regex edge cases (all non-blocking)

- `\w*Error: ` requires `colon` + literal space, so the code-frame line `throw new Error(\`${operation} failed…\`)` (`retailers/_lib/http.js:64`) does **not** match (`new Error(` has no colon) — correctly avoids a false positive on the frame.
- The `matchAll` takes the **last** token. If an inner cause is printed after the outer message (e.g. `TypeError: fetch failed … cause: Error: getaddrinfo ENOTFOUND …`), the slice starts at the cause and drops the outer operation name. Arguably the cause is the more useful detail, so acceptable; just undocumented.
- If the error message itself contains `Error: `, the slice truncates the leading words before the inner token. The status code still survives, which is the ticket's goal.
- No match (empty-message error, empty stdout) falls back to `slice(-200)` — the required behavior — but **that branch is untested**.
- Case-sensitive and ASCII `\w`; Node child stdout is a pipe (non-TTY), so no ANSI color interleaving in practice. A TTY capture would still match because escapes precede the word.

### Test honesty

- The test pins "start at the Error token" and "status survives", which is the regression under repair. It does not pin "last token wins" (only one `Error:` present) nor the no-match fallback. Minor.

---

## Cross-cutting

- `retailers/_lib/http.js:107` has a duplicated stray `/** GET a URL as text … */` block above the real doc comment on `getText`. Pre-existing (not in this commit's hunk); trivial cleanup while the file is open.
- The new AGENTS.md lesson (pacing is load-bearing; don't bypass `getJson`/`getText`) is correct and consistent with this review. `retailers/ikea/index.js:77` is the live counter-example: it bypasses the shared seam entirely and is therefore the one adapter the #82 fix does not pace.

## Evidence commands

- `git show 2d7c2db`, `git show d5b9a20`
- `node --test test/retailers/http-pacing.test.js test/retailers/shopify.test.js test/retailers-nightly.test.js` → 26 pass
- `node --test test/retailers/{algolia,constructor-io,curl-transport,estar-category,html-grid,http-pacing,magento-graphql,mitre-10,next-data,observation,retailer-registry,runner,sfcc-updategrid,shopify,woocommerce}.test.js` → 80 pass, 3.3 s
- `rg '"slug":"mitre-10"' data/logs/nz-grocery-retailers.health.jsonl` → last ok run `seconds: 93.732`, 200 observations (line 1553)
