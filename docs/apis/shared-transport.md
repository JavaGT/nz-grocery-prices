# Shared transport & campaign pipeline (`retailers/_lib`)

How campaign collectors talk to the network, and the contract every
collector's output must satisfy. The search/discovery platform adapters
themselves are documented in `docs/apis/platform-search.md`.

---

## `retailers/_lib/http.js` — fetch-based plumbing

Thin layer over the hardened seams in `src/adapters/fetch-with-retry.js`;
every campaign client inherits the same failure semantics
(`http.js:1-7`).

### Exports

- **`BROWSER_UA`** (`http.js:11-12`) — the campaign's Chrome-on-macOS
  User-Agent string. Used as the default by `shopify.js`,
  `html-grid.js`, and `estar-category.js`; other clients leave the UA unset
  unless the retailer needs one. Never set it to a bot-sounding string —
  several storefronts gate on it.
- **`cleanHeaders(headers)`** — internal; drops `undefined` header values
  so `fetch` never sends the literal string `"undefined"`.
- **`getJson(url, options)`** — GET + JSON parse: forces
  `accept: application/json` (overridable), paces per origin, runs
  `fetchWithRetry`, the internal `assertOk`, then `parseJsonResponse`.
- **`getText(url, options)`** — GET as text for HTML grids / JSONP /
  not-quite-JSON payloads. Deliberately sends
  `accept: text/html,application/xhtml+xml,*/*;q=0.8` — some platforms
  (CS-Cart) switch to an AJAX renderer when offered JSON.
- **`onlineStore({ slug, scopeId, scopeName, origin, region })`** — the
  single store-descriptor authority (#159). Every campaign client derives
  its scope here (`this.store = onlineStore(this)`), so `scopeId` is present
  by construction: `id: "{slug}:{scopeId}"`, plus `retailer`, `name`,
  optional `region`, optional `origin`. Mappers read `store.scopeId` to
  populate `storeId` on observations.
- **`paceOrigin`**, **`shouldPace`**, **`DEFAULT_REQUEST_GAP_MS`** — the
  per-origin pacing seam used by `getJson`/`getText` and by
  `curl-transport.js`.

`assertOk` and `cleanHeaders` are module-private helpers (no external
caller); the former `collectPages` page-walker was deleted as dead code
(#159 — every family owns bespoke dedupe/break/error semantics).

### Options (all clients pass these through)

`{ fetch, headers, timeout, retry, signal, operation }`. `operation` is a
human label used in every error message (e.g.
`"algolia super-liquor Products p0"`) — it names the retailer and page,
never credentials.

### Inherited failure semantics (`src/adapters/fetch-with-retry.js`)

- **Timeout:** default 15 s per attempt via `AbortController`
  (`fetch-with-retry.js:167`, `fetch-with-retry.js:133-157`); aborted
  attempts surface as `TimeoutError`.
- **Retry:** GET-only, on by default — 3 attempts after the first try,
  exponential backoff 1 s → 30 s with +0–20 % additive jitter
  (`fetch-with-retry.js:172-182`, `fetch-with-retry.js:127-131`).
  Retryable: status 429/502/503/504 (`fetch-with-retry.js:99-101`) and
  network errors `TimeoutError`, `ECONNRESET`, `ETIMEDOUT`,
  `ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`
  (`fetch-with-retry.js:103-111`). An HTTP `Retry-After` header wins over
  computed backoff, capped at 30 s (`fetch-with-retry.js:113-125`).
- **Body cap:** 20 MB (`fetch-with-retry.js:10`), enforced on declared
  `Content-Length` before reading and chunk-wise while streaming
  (`readBodyText`, `fetch-with-retry.js:43-64`); the non-stream `.text()`
  fallback (test doubles) is checked against the cap after the read — a
  non-stream transport cannot be capped mid-read.
- **WAF-aware JSON errors:** a challenge page served with status 200
  fails as an error naming the operation, status, content-type, parse
  cause, and a 120-char body prefix — not a bare `Unexpected token`
  (`parseJsonResponse`, `fetch-with-retry.js:66-97`).

---

## `retailers/_lib/curl-transport.js` — subprocess transport

For retailers that fingerprint TLS (Node `fetch` 403s while curl passes
— same rationale as the warehouse adapter's `execFile` rule).

**Hard rule:** curl runs via `execFile` with an **array of args**, never
shell strings (`curl-transport.js:8-10`). Shell-string invocation would
change the TLS/HTTP fingerprint the anti-bot layer sees and reintroduce
injection risk. Sole campaign consumer today:
`retailers/_lib/sfcc-updategrid.js:13` (noel-leeming; see
`retailers/noel-leeming/README.md`).

### Exact argv construction (`curlGetText`, `curl-transport.js:47-71`)

```
curl --silent --show-error --fail-with-body --location --compressed \
  --max-time {ceil(timeoutMs/1000)} \
  [--user-agent {userAgent}] \
  [--header {Name}: {value}]... \
  {url}
```

- **Headers policy:** entries whose name lowercases (en-NZ) to
  `user-agent` are skipped from `--header` because user-agent is passed
  separately as its own flag (`curl-transport.js:53-55`).
- **Timeouts:** curl's `--max-time` (seconds, ceiling of `timeoutMs`,
  default 30000 ms) is the primary deadline; the `execFile`-level
  `timeout: timeoutMs + 2000` wedge-guard kills the process even if curl
  itself wedges (`curl-transport.js:72`).
- **Buffer:** `maxBuffer: 20 MB` (`curl-transport.js:12`), matching the
  fetch-side body cap; oversized bodies fail the promise rather than
  ballooning memory.
- **No retries:** the caller decides; the transport is single-shot.

### Failure behavior (`curl-transport.js:29-45`)

With `--fail-with-body`, an HTTP failure still puts the response body in
stdout with a non-zero exit code. Failures therefore throw an error that
names the URL, curl's exit code (or ENOENT/ENOBUFS), bounded stderr, and
a bounded (200-char) body prefix — a WAF challenge or error JSON is
visible in the error instead of being discarded
(`curlFailureError`, `curl-transport.js:29-37`). The original execFile
error rides as `cause`. Success path is unchanged: the body text is
returned as-is.

---

## Pipeline contract

### Canonical observation — `retailers/_lib/observation.js` (DOCUMENT ONLY)

Every adapter maps its retailer payload into `buildObservation(spec)`
(`observation.js:84-136`) so identity, price, and promotion derivation
have exactly one source. Required spec fields — missing/invalid means the
observation is silently dropped (`undefined`, callers `filter(Boolean)`):

- `slug: string` (retailer), `storeId: string` (client layers default it
  to `"online"`; `buildObservation` itself requires it non-empty),
  `storeName` optional (defaults to `slug`), optional `region`/`origin`
- `retailerProductId: string` — retailer's own id
- `name: string`
- `regularCents: integer >= 0`; optional `promoCents`/`memberCents`
  (integers)

Derived/canonical output (`observation.js:106-135`):

- `product.id = "{slug}:{retailerProductId}"`,
  `product.store.id = "{slug}:{storeId}"`
- optional `brand`, `gtin`, `categories[]`, `images.primary`
- `price: { currency: "NZD", regularCents, promoCents?, memberCents? }`
- `promotion` derived from regular-vs-promo via `promotionFor`
  (`observation.js:49-69`): only on genuine discounts
  (`current < regular`), with `saveCents`/`savePercent`
- `observedAt` (defaults to now, ISO) and
  `source: { retailerProductId, adapter: slug, url? }`

Price helpers: `toCents` (`observation.js:20-26`) parses numbers and
display strings (`"$3.50"`, `"1,299.00"`); `minorUnitsToCents`
(`observation.js:33-39`) scales store-API minor units.

### Collection driver — `retailers/_lib/runner.js` (DOCUMENT ONLY)

Each retailer folder exposes a thin `collect.js`:

```js
import { runCollect } from "../_lib/runner.js";
import { RETAILER, createClient } from "./index.js";
await runCollect({ RETAILER, createClient }, import.meta);
```

`runCollect(ctx, importMeta)` (`runner.js:59-110`):

1. **Output is explicit or nothing.** Requires `--out FILE` or
   `--stdout`; otherwise prints usage and exits 2 (`runner.js:62-66`).
   Campaign collection never mutates `data/prices.jsonl` implicitly.
2. **Flag → method dispatch** (`runner.js:80-88`): `--query TERM` →
   `client.searchProducts({ query })`, `--category HANDLE` →
   `client.listCategory(handle)`, otherwise `client.collectProducts()`.
   `--max-pages` / `--page-size` pass through as client options;
   `--max-observations` slices the result runner-side;
   `--origin` overrides the retailer origin via `createClient`.
3. **Validation.** Every observation goes through the canonical
   `parseObservation` (`src/domain/observation.js`) before writing;
   rejects are counted (`runner.js:91-100`).
4. **Live-archive guard.** `assertNotLiveArchive(args.out)`
   (`scripts/lib/breadth-helpers.js:22-30`) refuses an `--out` that
   resolves to the live archive (`$ARCHIVE_FILE` or its fallback) —
   collection output can only land in a scratch/breadth file
   (`runner.js:93`). `--force` switches `--out` from append to overwrite
   (still guarded, `runner.js:94-98`).
5. **Zero-valid fails the run:** exit code 1 when nothing valid was
   produced (`runner.js:105-108`) — the backstop for silently-empty
   parses upstream.
