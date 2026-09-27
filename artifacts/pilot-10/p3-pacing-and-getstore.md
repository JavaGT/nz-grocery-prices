# pilot-10 P3 — paced HTTP seam (#158) and the `getStore()` authority (#159)

**Status:** complete for all clean paths; 3 foreign-WIP files remain blocked
(see *Owed to the blocked lane*). Code commit `1034382`.
**Cites:** #158, #159, #144 (commented, not re-filed).
**Owned paths:** `retailers/_lib/{http,algolia,constructor-io,html-grid,next-data,sfcc-updategrid,shopify,woocommerce}.js`,
`retailers/{ikea,mitre-10,unity-books}/index.js`, `test/retailers/{retailer-registry,mitre-10,runner,ikea,unity-books}`, `docs/apis/shared-transport.md`.
No dependency, schema, or live-archive change. `assertNotLiveArchive` guard
untouched (proved by a new runner test).

---

## What changed

### #158 — IKEA now requests through the paced client
`retailers/ikea/index.js` `search()` called raw `this.#fetch` (no pace, dead
timeout, no retry, raw `.json()`). It now calls `getJson()` from the shared
seam and forwards `timeout`, `retry`, `gapMs`, `paceKey`, `pace`. A new
`#retry`/`#gapMs`/`#paceKey`/`#pace` field set lets a caller opt into a
shared CDN key; the default (`undefined`) behaves exactly as before for every
other client. `magento-graphql.js` is blocked — see *Owed*.

### #159 — one store-descriptor authority
`retailers/_lib/http.js` `onlineStore()` now emits `scopeId` (it silently
omitted it, which is why it had 0 callers) and is the **single** descriptor
definition. All 10 clean sites now do `this.store = onlineStore(this)` in the
constructor; every `this.getStore()` call became `this.store`; the 10
hand-rolled `getStore()` methods are deleted.

- **mitre-10 / unity-books `scopeId` drop fixed by construction.** Their
  `getStore()` omitted `scopeId`, so their mappers hardcoded `storeId:
  "online"`. They now derive slug/scopeId/scopeName/origin from the shared
  descriptor and their mappers read `store.scopeId` / `store.retailer` /
  `store.name` (`mapDetail(detail, store)`, `mapPdpHtml(html, path, store)`).
- The 9 mappers that read `store.scopeId`: `algolia.js:31`,
  `constructor-io.js:41`, `estar-category.js:106`, `html-grid.js:246`,
  `magento-graphql.js:53`, `next-data.js:48`, `shopify.js:59`,
  `woocommerce.js:43`, `ikea/index.js:38` — plus now mitre-10 and unity-books.
- `retailer-registry.test.js` resolves `client.store ?? client.getStore?.()`
  (blocked files still expose the method) and asserts the descriptor carries
  `scopeId` for **all** retailers.

### Dead-export decisions (repo rule: "build it or delete it")
- **`onlineStore` — built.** Adopted by all 10 clean sites; it is now the one
  descriptor definition. (`grep -rn "getStore()" retailers/` → 3 hits, all in
  the blocked files; `onlineStore` importers = 10 clean files + the definition.)
- **`collectPages` — deleted.** 0 callers. Every family owns bespoke
  dedupe/break/error semantics (`algolia` slice-walk, `html-grid` fresh-tile
  break, `sfcc` fresh-id break); a generic walker would have to be bypassed by
  all of them, so adopting it would add a layer, not remove one.
- **`assertOk` — un-exported** (kept as the internal helper used by
  `getJson`/`getText`). Its `export` advertised a helper with no external
  caller; `cleanHeaders` was already private.
- **`region` — kept, deliberately.** It is an optional store field in
  `buildObservation` (`observation.js:119`) and in the foodstuffs/warehouse
  adapters; no campaign retailer sets it. The defect #159 named was the
  *duplicated* copy in `shopify.js`, which now lives once in `onlineStore`.

---

## The four proofs (real output)

### 1. IKEA is spaced, timed out, retried, and WAF-safe
`test/retailers/ikea.test.js` — paced fixture fetch, 3 queries, `gapMs: 120`:

```
ikea request starts (ms since first): [ 0, 121, 243 ]
ikea gaps (ms): [ 121, 122 ]
```

- **Timeout:** a fetch that only settles on `signal` rejection is aborted at
  `timeout: 30` and surfaces `error.name === "TimeoutError"`.
- **Retry:** a fixture returning `503` once is retried (`calls === 2`) and the
  query recovers.
- **WAF:** a status-200 `text/html` challenge throws an error naming
  `ikea search "a"` and `text/html` (not a bare `SyntaxError`).
- **End-to-end:** `runCollect` drives the same client with an injected fixture
  fetch to an explicit `/tmp` path; the written JSONL has `store.id ===
  "ikea:online"` and the second request is ≥100 ms after the first.

### 2. scopeId propagates on mitre-10 and unity-books
```
mitre-10 default store: {"id":"mitre-10:online",... "scopeId":"online" ...}
mitre-10 scopeId=wellington -> observation store.id: mitre-10:wellington
unity-books default store: {"id":"unity-books:online",... "scopeId":"online" ...}
unity-books scopeId=auckland -> observation store.id: unity-books:auckland
```
Before: both hardcoded `storeId: "online"` and dropped `scopeId`, so any
non-default scope vanished.

### 3. One definition remains
```
$ grep -rn "getStore()" retailers/
retailers/_lib/jsonld-pdp.js:109      (blocked)
retailers/_lib/estar-category.js:146  (blocked)
retailers/_lib/magento-graphql.js:96  (blocked)
$ grep -rln "onlineStore" retailers/
retailers/_lib/{algolia,constructor-io,html-grid,next-data,sfcc-updategrid,shopify,woocommerce,http}.js
retailers/{ikea,mitre-10,unity-books}/index.js
```
Clean files: 0 `getStore()` definitions; 10 import `onlineStore`.

### 4. Raw-transport survey (campaign-wide)
- `retailers/_lib/http.js:9` — the authority (correct).
- `retailers/_lib/magento-graphql.js:12,107` — **bypass, BLOCKED** (below).
- `retailers/_lib/curl-transport.js` — deliberate anti-bot subprocess
  transport, and it **paces** via `paceOrigin` (`curl-transport.js:9`); used
  by `sfcc-updategrid.js:66`. Not a bypass.
- `src/adapters/warehouse.js` — deliberate curl/`execFile` anti-bot exception
  (out of campaign scope; documented hard rule). Not touched.
- No `retailers/*/index.js` or clean `_lib/*` file reaches raw
  `fetch`/`https`/`http` — verified by grepping for direct transport imports
  and for actual `fetch(` invocations.

---

## Owed to the blocked lane (do not apply until the foreign WIP lands)

**`retailers/_lib/magento-graphql.js` — two changes.**
1. *#159 store:* add `onlineStore` to the `./http.js` import, add
   `this.store = onlineStore(this);` to the constructor, replace
   `const store = this.getStore();` (`:159`) with `this.store`, delete
   `getStore()` (`:96-104`). Mapper already reads `store.scopeId`.
2. *#158 pacing:* the module imports `fetchWithRetry`/`parseJsonResponse`
   straight from `src/adapters/` (`:12`) and calls `fetchWithRetry` at `:107`,
   skipping `shouldPace`/`paceOrigin` — the #82 shape (briscoes +
   rebel-sport share one edge). Exact fix:
   - add a **paced `postJson(url, options)`** to `retailers/_lib/http.js`
     mirroring `getJson`: `shouldPace(options)` → `paceOrigin(originOf(url),
     gapMs, defaultClock, paceKey)` → `fetchWithRetry({ ...options,
     method: "POST" })` → `assertOk` → `parseJsonResponse`.
   - in `magento-graphql.js`: `import { BROWSER_UA, postJson } from
     "./http.js";` (drop the `fetch-with-retry.js` import), and in `graphql()`
     call `postJson(this.origin + "/graphql", { fetch: this.#fetch, headers:
     this.headers, body: JSON.stringify({ query, variables }), timeout:
     this.#timeout, retry: this.#retry, paceKey: "platform:magento-briscoes",
     operation: \`graphql ${this.slug}\` })`; keep the `json.errors` check.
   - `postJson` is deliberately **not** added today: with the adapter blocked
     it would be a dormant export, the exact smell #159 removes (`build it or
     delete it`). Add it in the same wave as the caller.

**`retailers/_lib/estar-category.js` and `retailers/_lib/jsonld-pdp.js` — #159 store.**
Add `onlineStore` to the `./http.js` import, add `this.store =
onlineStore(this);` to each constructor, replace `this.getStore()` with
`this.store` (`estar-category.js:172`, `jsonld-pdp.js:156`), delete the
`getStore()` method (`estar-category.js:146-154`, `jsonld-pdp.js:109-117`).
Their mappers already read `store.scopeId`.

**Adjacent drift reported, not fixed (scope):** `mitre-10/index.js:124`
`listShardUrls({ fetch, timeout })` drops `this.#retry` and `this.userAgent`;
`unity-books` has no `#retry` field, so a transient 5xx ends that PDP. Both
honour the paced seam otherwise. Same class as #144 item 1.

---

## Verification

- `npm run check` — clean (rc 0).
- `node --test "test/retailers/*.test.js" "test/breadth-helpers.test.js"` —
  **110 tests, 109 pass, 1 fail**. The single failure is the pre-existing
  foreign-lane `test/retailers/jsonld-superliquor.test.js:58` (imports the
  dirty `jsonld-pdp.js`); identical to the pre-change baseline. Not touched.
- `npm test` — **1201 tests, 1200 pass, 1 fail** (same foreign failure).
- New/changed focused tests assert literal values (spacing gaps, `storeId`
  propagation, written-JSONL shape, exit codes), not import existence.

## Risks / assumptions

- Clients expose the descriptor as `this.store` (data) rather than
  `getStore()` (method). `retailer-registry.test.js` bridges both until the
  blocked lane lands; then the `?? client.getStore?.()` fallback can drop.
- `onlineStore(this)` reads `slug`/`scopeId`/`scopeName`/`origin`/`region`
  off the instance; all 10 clean clients set exactly those fields.
- Confirmed at commit time via `git diff --stat` that no foreign file
  (`public/*`, `src/server/handlers/public.js`, the 3 blocked `_lib` files +
  their tests, `test/server/listing-evidence.test.js`) rode along.
