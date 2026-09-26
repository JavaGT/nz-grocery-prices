# Lane 06 — Architecture audit: `retailers/_lib/`

Read-only audit. Owned path: `retailers/_lib/`. No source file was modified.

**Attribution note.** `retailers/_lib/{estar-category,jsonld-pdp,magento-graphql}.js`
and their tests carry uncommitted foreign WIP. Every finding below is attributed
to **committed state only**, read via `git show HEAD:<path>` (HEAD = `5de348b`).
No uncommitted diff is reported as a finding.

---

## Verdict summary

| # | Finding | Severity | Callers |
|---|---|---|---|
| F1 | Pacing/retry authority is bypassed by 2 of 13 clients — a live #82 recurrence | **HIGH** | 2 clients / 3 retailers |
| F2 | `onlineStore` + `collectPages` are dead exports; 13 hand-rolled `getStore()` copies with real drift | **MED** | 0 callers / 13 copies |
| F3 | User-agent policy is split 4-vs-6 across family clients, with no authority | **MED** | 10 family clients |
| F4 | `assertOk` is exported but has no external caller (ceremonial export) | LOW | 0 external |
| F5 | `runner.js` defaults to `appendFile`; only the nightly's `--force` makes re-runs safe | LOW | 497 (safe in prod) |
| F6 | `runCollect` — owner of the documented live-archive guard — has zero test coverage | LOW | 497 collect.js |

---

## F1 — HIGH — The paced HTTP client is NOT the single authority; 2 clients bypass it

`retailers/_lib/http.js` is the pacing/retry authority by design: `getJson`
(`http.js:88`) and `getText` (`http.js:109`) both call `shouldPace(options)`
(`http.js:57`) then `paceOrigin(...)` (`http.js:91`, `http.js:112`), and
`fetchWithRetry` supplies timeout + retry + WAF-aware JSON parsing.

The repo treats this as load-bearing. `AGENTS.md` lessons-learned, 2026-09-14:

> Campaign-client pacing is load-bearing and easy to silently disable … an
> unpaced nightly sweep 429'd 151/250 retailers on Shopify's shared edge (#82)

**Grep proof that the seam is narrow.** Across all of `retailers/`, exactly two
files import the transport primitives directly instead of going through
`getJson`/`getText`:

```
retailers/_lib/http.js:9           (the authority itself — correct)
retailers/_lib/magento-graphql.js:12  (bypass)
```

### Bypass 1 — `magento-graphql.js` (the _lib family; 2 retailers)

- `retailers/_lib/magento-graphql.js:12` —
  `import { fetchWithRetry, parseJsonResponse } from "../../src/adapters/fetch-with-retry.js";`
- `retailers/_lib/magento-graphql.js:107` — `await fetchWithRetry(this.origin + "/graphql", {...})`

This skips `shouldPace` and `paceOrigin` entirely: **zero per-origin pacing,
zero `paceKey`**, and no `allowedStatus` support. It imports only `BROWSER_UA`
from `./http.js` (`magento-graphql.js:11`).

Why this is the #82 shape, not a theoretical one: the module's own header
comment (`magento-graphql.js:6-8`) says the family serves "the shared
Briscoes/Rebel Sport platform", and the two adopters are `briscoes` and
`rebel-sport`. That is precisely a multi-store shared edge keyed on one client
IP — the condition that produced the 151/250 429 storm.

Compounding it: the cross-origin `paceKey` mechanism that exists for exactly
this is **Shopify-only**. `SHOPIFY_PACE_KEY = "platform:shopify"`
(`shopify.js:23`) is passed at `shopify.js:116` and `shopify.js:142`, and
nowhere else in the repo. So there is no precedent-carrying shared-edge key for
Magento even if pacing were added.

### Bypass 2 — `retailers/ikea/index.js` (1 retailer)

- `retailers/ikea/index.js:77` — `const response = await this.#fetch(url, { headers: this.headers });`

A raw transport call. Consequences, all four provable from the file:

1. **No pacing.** `IkeaSearchClient` never imports `getJson`/`getText` for its
   search path — it imports `getText` at `ikea/index.js:11` but uses it nowhere;
   `search()` (`:75-83`) is the only request path. `QUERY_SWEEP`
   (`ikea/index.js:25-29`) is **27 queries fired back-to-back with a 0 ms gap**
   at `sik.search.blue.cdtapps.com` (`ikea/index.js:21`) — a shared CDN edge.
2. **Dead timeout.** `this.#timeout = options.timeout ?? 25000`
   (`ikea/index.js:60`, declared `:63`) is **never read anywhere in the file**.
   The request can hang indefinitely.
3. **No retry.** There is no `#retry` field at all (`:59-63`).
4. **WAF-unsafe parse.** `:79` `await response.json()` — the exact failure the
   family seam exists to prevent. `parseJsonResponse`
   (`http.js:104`) is what turns a status-200 WAF challenge into a typed error
   naming retailer/status/content-type; a raw `.json()` yields a bare
   `SyntaxError`. Compare the sibling family that got this right and said so in
   a comment: `constructor-io.js:95-98`.

### Bypass 3 (adjacent, lower) — `retailers/unity-books` and `retailers/mitre-10`

These two do **not** bypass — every request goes through `getText`/`getJson`.
They are reported because they show the same drift in the *other* direction:

- `retailers/unity-books/index.js:60,63` — `#timeout` is read (`:79, :90, :109`),
  so the timeout is live, but there is **no `#retry` field** and no `retry` is
  ever passed, so a transient 5xx/429 ends that PDP.
- `retailers/mitre-10/index.js:124` — `listShardUrls({ fetch: this.#fetch,
  timeout: this.#timeout })` **drops `this.#retry`** and `this.userAgent`, even
  though the constructor captured both (`:100-102`). The shard fetch is
  therefore unpaced-by-retry while the per-product fetch at `:140-144` is not.

**Cross-reference:** `unity-books` and `mitre-10` are 2 of only 3 retailers that
use no shared family client (see Q2), which is exactly why they drifted — they
hand-rolled the client and skipped the constructor contract the 10 families
share.

---

## F2 — MED — The reusable system was built and never wired: 13 `getStore()` copies, 2 dead exports

### The dead exports (repo rule: "build it or delete it")

Exhaustive cross-reference of every `retailers/_lib` export against
`retailers/`, `test/`, `src/`, `scripts/`:

- **`retailers/_lib/http.js:144 onlineStore` — 0 callers repo-wide.** Zero in
  `retailers/`, `test/`, `src/`, `scripts/`. Its doc comment claims it is the
  "Human display store descriptor shared by all campaign clients" — and **not
  one of the 497 clients uses it.** 13 hand-rolled `getStore()` copies exist
  instead.
- **`retailers/_lib/http.js:132 collectPages` — 0 callers repo-wide.** An
  11-line generic page-walker with a fully-specified contract
  (`fetchPage`/`isDone`/`maxPages`/`onPage`). Completely unused; every family
  re-implements its own `for (let page = 1; page <= maxPages; page += 1)` walk
  with its own break condition.
- **`retailers/_lib/http.js:62 assertOk` — 0 external callers.** Exported, but
  used only internally at `http.js:103` and `http.js:123`. The `export` keyword
  is ceremonial.

### The 13 copies and exactly where they drift

All 13 `getStore()` definitions, by return shape:

**Group A — 11 copies, byte-identical** (`id` from `${this.slug}:${this.scopeId}`,
`retailer`, `scopeId`, `name`, `origin`):
`constructor-io.js:81`, `algolia.js:79`, `next-data.js:86`,
`magento-graphql.js:96`, `html-grid.js:177`, `jsonld-pdp.js:109`,
`sfcc-updategrid.js:59`, `woocommerce.js:77`, `estar-category.js:146`,
`shopify.js:96`, and `ikea/index.js:65`.

**Group B — 1 copy adds a field**: `shopify.js:96-105` inserts
`...(this.region ? { region: this.region } : {})` at `:102`, and is the only
family that forwards region into the observation (`shopify.js:62`).
**The branch is dead**: no retailer in `retailers/*/index.js` passes a `region`
option (grep returns only comment/name matches, e.g. `book-haven/index.js:2`,
`regional-wines/index.js:13`). So `region` is built, plumbed, documented in
`observation.js:77,119` and `http.js:149` — and never exercised once.

**Group C — 2 copies silently DROP `scopeId`**:
- `retailers/mitre-10/index.js:108-115` → `{ id, retailer, name, origin }`
- `retailers/unity-books/index.js:65-72` → `{ id, retailer, name, origin }`

The drift is load-bearing, not cosmetic: 9 of the 11 Group-A clients have a
mapper that reads `store.scopeId` to populate `storeId` —
`estar-category.js:106`, `magento-graphql.js:53`, `woocommerce.js:43`,
`algolia.js:31`, `constructor-io.js:41`, `next-data.js:48`, `shopify.js:59`,
`html-grid.js:246`. The two Group-C clients compensate by hardcoding
`storeId: "online"` (`mitre-10/index.js:63`, `unity-books/index.js:46`). So the
store descriptor contract is enforced in 9 places by convention and in 2 places
by a literal, and a retailer copied from the wrong template gets a silently
`undefined` `storeId`.

### Relation to open ticket #144

**#144 is independently CONFIRMED, and its scope is too narrow.** #144 states
"getStore() byte-identical in **all three**" (estar-category:146-154,
jsonld-pdp:109-117, magento-graphql:96-104). I independently verified those
three are indeed byte-identical — and that they are identical to **eight more**
copies the ticket never mentions. The drift #144 documents (UA default) is
real but is one of three UA policies, not two (see F3), and the 2 `scopeId`
droppers plus the dead `region` branch are **outside #144's scope entirely**.

#144's points 2-5 (mid-walk failure semantics, `listProductUrls` shard error
path, GTIN sanitisation duplication, test coupling) are all independently
visible in the committed source and I concur with their severity grading.

**Action:** do not fix. The three files named in #144 carry foreign WIP.

---

## F3 — MED — Three user-agent policies, no authority

`BROWSER_UA` is defined once (`http.js:11`) but only **4** family clients
default to it; the rest default to `undefined`, i.e. send **no** user-agent:

| Defaults to `BROWSER_UA` | Defaults to `undefined` (no UA) |
|---|---|
| `shopify.js:87` | `jsonld-pdp.js:100` |
| `html-grid.js:168` | `next-data.js:77` |
| `estar-category.js:137` | `algolia.js:70` |
| `magento-graphql.js:84` | `woocommerce.js:68` |
| | `constructor-io.js:72` |
| | `sfcc-updategrid.js:46` |
| | `ikea/index.js:58` |
| | `unity-books/index.js:58` |

**Why this is load-bearing, not cosmetic.** `retailers/_lib/estar-ua.js:1-12`
documents an active, platform-wide failure: the eStar/Black Pepper edge "has
returned 406 to every browser-claiming UA string (Chrome 139/145/150, Firefox
143, Safari 18.4 — with or without full client-hint headers) since the
2026-09-18 nightly; an empty UA is served the real page". It adds:

> Keep this family off the shared `BROWSER_UA` (#126); the other ~244 slugs are
> healthy on it, so it stays untouched.

That claim is now **half-true and unverifiable from the code**. The UA policy is
decided per-client-constructor, not per-platform, and 6 of 10 families plus 2
bare retailers send no UA at all. A retailer migrated from a `BROWSER_UA`
family to an `undefined` family silently loses the browser UA with no test
catching it, and the "healthy on `BROWSER_UA`" safety note no longer describes
the code. The eStar lesson was written as a per-family carve-out in a
*different file* (`estar-ua.js`) rather than as a parameter of the shared client
— a convention that leaked out of the abstraction.

Note the sharpest irony: `estar-category.js:137` defaults to `BROWSER_UA` and
its 6 adopters override it with `ESTAR_USER_AGENT` (`estar-ua.js:13`). So the
eStar family carries a *double negative* — take the browser UA, then blank it —
instead of the family's UA default simply being a constructor parameter.

---

## Q2 — Platform families and adoption distribution (actual counts)

10 family clients + 4 support modules, across **497** retailer folders
(`ls -d retailers/*/ | grep -v _lib` = 497). Adoption is by
`retailers/<slug>/index.js` import:

| Family module | Retailers | Adopters |
|---|---:|---|
| `shopify.js` | **454** | (the overwhelming majority) |
| `html-grid.js` | 16 | pbtech, animates, harvey-norman, ballantynes, book-hound, paper-plus, hard-to-find, hyperdrive, pet-direct, hyper-ride, supercheap-auto, babycity, hunting-fishing, the-bottle-o, macpac, wardini |
| `woocommerce.js` | 9 | the-good-wine-co, zealong-tea, scorpio-books, nevalea-alpacas, art-collective, earth-sea-sky, page-blackmore, vino-fino, winebox |
| `estar-category.js` | 6 | liquorland, baby-factory, postie, number-one-shoes, whitcoulls, glassons |
| `jsonld-pdp.js` | 3 | commonsense-organics, officemax, moore-wilsons |
| `magento-graphql.js` | 2 | briscoes, rebel-sport |
| `sfcc-updategrid.js` | **1** | noel-leeming |
| `next-data.js` | **1** | bunnings |
| `algolia.js` | **1** | super-liquor |
| `constructor-io.js` | **1** | kmart |
| *(no family client)* | 3 | ikea, mitre-10, unity-books |

Support modules: `runner.js` 497 (all), `observation.js` 6, `estar-ua.js` 6,
`curl-transport.js` 0 direct (reached only via `sfcc-updategrid.js:13`, i.e. 1
retailer).

**Investment read.** The distribution is extremely top-heavy: **454/497 = 91%
of the campaign is one family**. The other nine families together cover 40
retailers, and four of them (`sfcc-updategrid`, `next-data`, `algolia`,
`constructor-io`) are **single-retailer modules** — 100-200 lines each,
including a full pagination walker, dedupe, and a `getStore()` copy. A family
used by 1 retailer is a retailer adapter that happens to live in `_lib`, and
per F2 each of them pays for its own copy of the plumbing. `_lib` is currently
"one platform library plus nine private adapters".

**The 3 family-less retailers are the ones with the worst code** (F1: ikea
bypasses pacing entirely, has a dead `#timeout` and a WAF-unsafe parse;
mitre-10 drops retry; unity-books has no retry). No shared family, no shared
discipline.

---

## Q5 — Does `runner.js` enforce `assertNotLiveArchive`? **YES — proven, and NOT production-dead**

This is the one load-bearing guarantee `docs/agent/project-map.md:32` names:

> Emits canonical PriceObservation; never touches `data/prices.jsonl`
> (runner enforces via `assertNotLiveArchive`)

**Call path (production):** `scripts/retailers-nightly.js:575-577` spawns
`node retailers/<slug>/collect.js` (every `collect.js` calls
`runCollect` — 497 callers) → `runner.js:93` `assertNotLiveArchive(args.out)`.
The nightly always passes `--out` and `--force` (`retailers-nightly.js:367-371`),
so the guarded branch is the one taken. It is the live path, not a test path.

**Executed proof** (stub client, no network, valid observation):

```
PROBE1 --out data/prices.jsonl
  THREW: Refusing to breadth-collect into data/prices.jsonl: that resolves to
         the live archive. Breadth pilots write data/breadth-pilot.jsonl; pass
         --force-live only with an explicit owner decision.
PROBE2 --out <tmp>/pilot06-allowed.jsonl
  fake: wrote 1 observations (0 rejected)
```

The guard is defined at `scripts/lib/breadth-helpers.js:22-32` and compares
`resolve(file)` against `resolve(process.env.ARCHIVE_FILE ?? "data/prices.jsonl")`.
`data/prices.jsonl` was not modified.

**Two properties worth recording as good:**
1. The `!args.stdout` gate (`runner.js:92-93`) is correct — `--stdout` writes
   nothing, so it needs no guard.
2. **The guard is un-bypassable from the campaign CLI.** `runner.js` never
   forwards a `forceLive` flag: `parseArgs` (`runner.js:20-37`) only recognises
   `--stdout` and `--force` as booleans, and `--force` is consumed at
   `runner.js:94` for write-vs-append mode only. There is no `--force-live`
   path from `collect.js`, even though the error message advertises one.

**Contrary to open ticket #109** (createCrawlerBridge): `runCollect` is *not*
production-dead. It has 497 call sites and is on the nightly's critical path.

**Two real gaps:**
- **F6:** `test/retailers/runner.test.js` is 29 lines and tests **only
  `parseArgs`** (4 cases). `runCollect` — the function that owns the guard, the
  `parseObservation` validation, and the zero-observation exit code
  (`runner.js:105-108`) — has **zero test coverage**. The repo's most-documented
  safety property is unasserted.
- **F5:** `runner.js:97` defaults to `appendFile`, so a plain
  `node retailers/<slug>/collect.js --out X` run twice **appends** and
  duplicates observations. Production is safe only because the nightly passes
  `--force` (`retailers-nightly.js:370`) and `archiveDir` is never cleaned
  (`retailers-nightly.js:344` is a bare `mkdirSync`). The runner's own usage
  string (`runner.js:41`) documents the append-default path as the normal
  manual invocation.

---

## Q6 — Abstraction level is inconsistent across families

Three levels are present in `_lib`, in descending order of depth:

**Level 1 — at the HTTP seam (correct).** `shopify.js:111`,
`html-grid.js:201`, `estar-category.js:161`, `jsonld-pdp.js:120`,
`next-data.js:99`, `algolia.js:100`, `woocommerce.js:92`,
`sfcc-updategrid.js:82`, `constructor-io.js:99`. These call `getJson`/`getText`
and inherit pacing, retry, timeout, WAF-aware parsing, and header cleaning for
free. 8 of 10 families.

**Level 2 — reaches into transport internals.** `magento-graphql.js:12,107`
imports `fetchWithRetry` + `parseJsonResponse` from
`src/adapters/fetch-with-retry.js` and re-implements the error-naming
(`:115-124`) that `http.js:103-104` already provides. It re-implements
`assertOk` inline (`:115-117`) — while `http.js:62` exports an `assertOk` that
has no external callers (F2). It must then hand-roll its own undefined-header
filter (`magento-graphql.js:86`) to compensate for missing `cleanHeaders`
(`http.js:68`). **The mix is the smell**: it sits one level below its 9
siblings and re-derives three things the level-1 seam already owns — and pays
for it by losing pacing (F1).

**Level 3 — bypasses the transport entirely.** `ikea/index.js:77` (F1). Also
`mitre-10/index.js:124` and `unity-books/index.js:79,90,109`, which are at
level 1 but with hand-wired retry/timeout seams that don't match the family
constructor contract.

**Also leaky:** `sfcc-updategrid.js:14` imports
`parseWarehouseProducts, toSfccObservation, totalGridItems` from
`src/adapters/warehouse.js` — a *retailer-specific* adapter in `src/adapters/`
being consumed as a shared family library. The module header
(`sfcc-updategrid.js:7-9`) is candid that this is deliberate ("reuses
src/adapters rather than re-implementing the markup parser"), and reuse is
better than duplication. But it means the SFCC family's correctness is coupled
to a grocery adapter whose name promises nothing about SFCC, and that adapter's
`assertOk` (`src/adapters/warehouse.js:39`) is a *fourth* copy of the same
helper (`foodstuffs.js:24`, `woolworths.js:6`, `freshchoice.js:7` + `_lib/http.js:62`
= 5 copies across the repo).

---

## What I did NOT find (checked, clean)

- No `_lib` module writes to an archive. Only `runner.js:95,97` writes, and both
  are behind `assertNotLiveArchive` (proven, Q5).
- `curl-transport.js:57` **does** pace (`paceOrigin` at the default
  `pace: true`, `:55`) — the one non-`fetch` transport gets this right.
  `curlGetText` is correctly reached only via `sfcc-updategrid.js:75`.
- `observation.js` is the single observation authority as documented
  (`buildObservation`, 41 call sites) — no family re-implements identity
  derivation. GTIN sanitation *is* duplicated (estar-category.js:103,
  jsonld-pdp.js:70, shopify.js:31, constructor-io.js:38 — 4 copies, all with
  the same 8-14 digit bounds), which corroborates #144 point 4 and widens it
  from 2 copies to 4.
- No secret handling issue: the Constructor.io key stays in the query string
  and is explicitly kept out of error text (`constructor-io.js:97-98`).
- `data/prices.jsonl` unmodified; no live retailer API was contacted.
