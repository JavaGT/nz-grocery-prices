[0m
> deepseek-v4.1-flash · deepseek-flash
I'll review those three commits read-only. Let me pull the history and diffs.
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git log --oneline 7e2a3d4..HEAD && echo "---STAT---" && git diff --stat 7e2a3d4..HEAD
38dee122e docs(agent-config): node --test bare-dir ban and gh label rule (config-review 1010)
57d0b42 docs(adapters): foodstuffs-mobile header — the client owns pacing and retry (#108)
---STAT---
 docs/agent/command-map.md         | 11 ++++++++++-
 docs/agent/verification.md        |  5 +++++
 src/adapters/foodstuffs-mobile.js |  5 +++--
 3 files changed, 18 insertions(+), 3 deletions(-)
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git status --short && echo "---HEAD---" && git rev-parse HEAD
M retailers/_lib/estar-category.js
 M retailers/_lib/jsonld-pdp.js
 M retailers/_lib/magento-graphql.js
 M test/retailers/estar-category.test.js
 M test/retailers/jsonld-superliquor.test.js
 M test/retailers/magento-graphql.test.js
?? artifacts/automation-receipts/2026-09-17/
?? pnpm-lock.yaml
---HEAD---
38dee122ee23a6afce6685c23cc6b5b9936c56ae
> deepseek-v4.1-flash · deepseek-flash
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git show 7e2a3d4 --format="%H%n%s%n%b" | head -200
7e2a3d40cf9a3ea471f650774d7b42d7a596cd70
fix(server): malformed percent-encoding returns 400, not 500 (#94)
decodeComponent wraps both client-supplied decode sites (route params,
cookie values) and raises StatusError(400 BAD_REQUEST) instead of letting
the raw URIError fall through to the 500 INTERNAL_ERROR catch. Focused
tests cover /api/products/%zz and Cookie: sid=%zz.


diff --git a/src/server/server.js b/src/server/server.js
index 4d70a34..c1d6ce3 100644
--- a/src/server/server.js
+++ b/src/server/server.js
@@ -57,6 +57,17 @@ export class StatusError extends Error {
   }
 }
 
+// Client-supplied strings (route params, cookie values) can carry invalid
+// percent-escapes (`%zz`); decodeURIComponent would throw a raw URIError that
+// the request loop would map to 500. Reject the request as 400 instead.
+function decodeComponent(value, what) {
+  try {
+    return decodeURIComponent(value);
+  } catch {
+    throw new StatusError(400, 'BAD_REQUEST', `Malformed percent-encoding in ${what}`);
+  }
+}
+
 // Marks a handler result as byte-stable for a window of time so the transport
 // layer can reuse the serialized JSON and compressed bytes across requests
 // instead of re-running JSON.stringify + compression per response. Handlers
@@ -185,7 +196,7 @@ export class Server {
       const name = trimmed.slice(0, sep).trim();
       const value = trimmed.slice(sep + 1).trim();
       if (name && value) {
-        cookies[name] = decodeURIComponent(value);
+        cookies[name] = decodeComponent(value, `cookie "${name}"`);
       }
     }
     return cookies;
@@ -249,7 +260,7 @@ export class Server {
         const m = route.re.exec(pathname);
         if (m) {
           const params = {};
-          route.names.forEach((name, i) => { params[name] = decodeURIComponent(m[i + 1]); });
+          route.names.forEach((name, i) => { params[name] = decodeComponent(m[i + 1], `path parameter "${name}"`); });
           matched = { handler: route.handler, params };
           break;
         }
diff --git a/test/server/public-api.test.js b/test/server/public-api.test.js
index 0f4b14b..f1daa2a 100644
--- a/test/server/public-api.test.js
+++ b/test/server/public-api.test.js
@@ -512,6 +512,30 @@ describe('public API server', () => {
       }
     });
 
+    it('400 (not 500) for malformed percent-encoding in a path parameter (#94)', async () => {
+      const srv = await createTestServer({ records: [] });
+      try {
+        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/%zz`);
+        assert.equal(status, 400);
+        assert.equal(body.error.code, 'BAD_REQUEST');
+      } finally {
+        await srv.close();
+      }
+    });
+
+    it('400 (not 500) for malformed percent-encoding in a cookie value (#94)', async () => {
+      const srv = await createTestServer({ records: [] });
+      try {
+        const { status, body } = await fetchJson(`${srv.baseUrl}/api/watch-list`, {
+          headers: { Cookie: 'sid=%zz' }
+        });
+        assert.equal(status, 400);
+        assert.equal(body.error.code, 'BAD_REQUEST');
+      } finally {
+        await srv.close();
+      }
+    });
+
     it('empty history when product has no offers', async () => {
       const srv = await createTestServer({
         records: [productRec('paknsave:milk')],
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git log --oneline -8 HEAD && echo "---show 7e2a3d4---" && git show --stat 7e2a3d4 | head -30
38dee122e docs(agent-config): node --test bare-dir ban and gh label rule (config-review 1010)
57d0b42 docs(adapters): foodstuffs-mobile header — the client owns pacing and retry (#108)
7e2a3d4 fix(server): malformed percent-encoding returns 400, not 500 (#94)
4746228 docs(receipts): 1100 attempt-2 receipt — recovery reconciliation, attempt-1 claims verified, collection healthy
613545a docs(receipts): 1100 attempt-1 receipt — collection healthy, #96 landed+reviewed+closed, #51 decision applied+closed, #98 rule verified
b721077 docs: hostile-review reconciliation for 1b3e096 (#96)
1b3e096 docs: mark superseded runtime-deals plan entry and retired archive daemon (#96)
8c0d7b3 docs(receipts): 1010 attempt-2 receipt — collection healthy re-verified, #93 landed+reviewed+closed, #99 filed
---show 7e2a3d4---
commit 7e2a3d40cf9a3ea471f650774d7b42d7a596cd70
Author: JavaGT <java@javagrant.com>
Date:   Thu Sep 17 10:26:31 2026 +1200

    fix(server): malformed percent-encoding returns 400, not 500 (#94)
    
    decodeComponent wraps both client-supplied decode sites (route params,
    cookie values) and raises StatusError(400 BAD_REQUEST) instead of letting
    the raw URIError fall through to the 500 INTERNAL_ERROR catch. Focused
    tests cover /api/products/%zz and Cookie: sid=%zz.

 src/server/server.js           | 15 +++++++++++++--
 test/server/public-api.test.js | 24 ++++++++++++++++++++++++
 2 files changed, 37 insertions(+), 2 deletions(-)
> deepseek-v4.1-flash · deepseek-flash
Now the other two commits plus surrounding source context.
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && grep -n "decodeURIComponent\|decodeComponent\|decodeParams\|new URLSearchParams\|params\[" src/server/server.js
61:// percent-escapes (`%zz`); decodeURIComponent would throw a raw URIError that
63:function decodeComponent(value, what) {
65:    return decodeURIComponent(value);
199:        cookies[name] = decodeComponent(value, `cookie "${name}"`);
263:          route.names.forEach((name, i) => { params[name] = decodeComponent(m[i + 1], `path parameter "${name}"`); });
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git show 57d0b42 --format="%H%n%s%n%b" && echo "=====AGENTCONFIG=====" && git show 38dee122 --format="%H%n%s%n%b"
57d0b4274d00e7bacd648cd0bf2b98f4bbe6f58a
docs(adapters): foodstuffs-mobile header — the client owns pacing and retry (#108)
Header still said the caller (crawler bridge) owns pacing/retry, stale
since adf98e7 moved both into the client. Per the #82 lesson, stacked
pacing/retry is exactly what 429s the shared edge.


diff --git a/src/adapters/foodstuffs-mobile.js b/src/adapters/foodstuffs-mobile.js
index 8da2810..ae299d9 100644
--- a/src/adapters/foodstuffs-mobile.js
+++ b/src/adapters/foodstuffs-mobile.js
@@ -9,8 +9,9 @@
  * minus 60s margin. In-flight auth promise is shared so N concurrent first
  * calls produce exactly one login request.
  *
- * Every request goes through the injected `fetch` — the caller (crawler
- * bridge) owns pacing and retry.
+ * Every request goes through the injected `fetch`. This client owns pacing
+ * (#pace floor) and attempt-level retries (#request) — callers must not
+ * retry or pace on top of it (#82: stacked pacing 429s the shared edge).
  */
 
 import { toPriceObservation } from "./foodstuffs.js";
=====AGENTCONFIG=====
error: short object ID 38dee122 is ambiguous
hint: The candidates are:
hint:   38dee122e commit 2026-09-17 - docs(agent-config): node --test bare-dir ban and gh label rule (config-review 1010)
hint:   38dee1229 blob
fatal: ambiguous argument '38dee122': unknown revision or path not in the working tree.
Use '--' to separate paths from revisions, like this:
'git <command> [<revision>...] -- [<file>...]'
> deepseek-v4.1-flash · deepseek-flash
[0m→ [0mRead src/server/server.js [90m[offset=170, limit=130][0m
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git show 38dee122e --format="%H%n%s%n%b"
38dee122ee23a6afce6685c23cc6b5b9936c56ae
docs(agent-config): node --test bare-dir ban and gh label rule (config-review 1010)
- verification.md: never pass a bare directory to node --test on this
  Node build (runner executes the dir as a failing test; struck
  2026-09-15 and 2026-09-16); command-map Verify list aligned.
- command-map.md: gh issue create aborts on a nonexistent label; repo
  labels = 9 GitHub defaults + collection; [area] prefixes are title
  conventions, not labels (struck 2026-09-16).


diff --git a/docs/agent/command-map.md b/docs/agent/command-map.md
index df9cd30..e955469 100644
--- a/docs/agent/command-map.md
+++ b/docs/agent/command-map.md
@@ -106,5 +106,14 @@ call retailer APIs. Re-run after each nightly archive growth to watch trends.
 ## Verify after a change
 
 1. `npm run check` (syntax)
-2. `npm test` (full suite) — or the targeted file/dir for the layer you touched
+2. `npm test` (full suite) — or the targeted test files for the layer you
+   touched (never a bare directory — see `verification.md`)
 3. `npm run pack:check` if you changed `package.json` `files` or exports
+
+## Filing tickets (gh)
+
+`gh issue create` aborts entirely when a `--label` value does not exist
+(recurring friction; struck 2026-09-16). This repo's labels are the 9 GitHub
+defaults plus `collection` — nothing else. The `[area]` prefix in ticket
+titles (`[collection]`, `[quick-scan]`, `[config-review]`, `[server]`, …) is
+a title convention, NOT a label: pass only a label from that list (or none).
diff --git a/docs/agent/verification.md b/docs/agent/verification.md
index 4fd7948..9db4e24 100644
--- a/docs/agent/verification.md
+++ b/docs/agent/verification.md
@@ -17,6 +17,11 @@ No ESLint or TypeScript compiler exists. `npm run check` is the type gate.
 
 ## Targeted verification by layer
 
+Never pass a bare directory to `node --test` on this machine's Node build —
+the runner executes the directory itself as a failing test
+(MODULE_NOT_FOUND). Spell the glob or files exactly as the table shows
+(struck twice in the pain journal, 2026-09-15 and 2026-09-16).
+
 | Touched layer | Run |
 |---|---|
 | Agent docs/config only (`AGENTS.md`, `HANDOFF.md`, `docs/agent/`) | `git diff --check && npm run check && npm test` (no source-layer targeted test applies) |
> deepseek-v4.1-flash · deepseek-flash
Now let me verify the claims in the docs commits and the test honesty. Checking the adapter source, test helper, routes, and repo labels.
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && grep -n "fetchJson\|function fetchJson\|encodeURI\|new URL" test/server/public-api.test.js | head -30
6:async function fetchJson(url, options = {}) {
19:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/health`);
37:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/health`);
71:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products`);
91:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=Milk`);
111:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=${encodeURIComponent('100%')}`);
128:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=${encodeURIComponent('bread_')}`);
148:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=${encodeURIComponent('a\\b')}`);
164:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=${encodeURIComponent('coke 100%')}`);
177:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=zzzznotfound`);
198:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=milk&limit=2&offset=50`);
211:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=${'a'.repeat(201)}`);
226:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?limit=999`);
242:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?limit=3&offset=5`);
263:          const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=${encodeURIComponent(q)}`);
280:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?retailer=newworld`);
299:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:milk`);
316:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:nonexistent`);
329:          const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/${encodeURIComponent(pid)}`);
362:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:milk`);
379:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:milk`);
399:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:milk`);
439:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:milk`);
462:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:milk/history`);
481:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:milk/history`);
497:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:nonexistent/history`);
508:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/invalid/history`);
518:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/%zz`);
529:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/watch-list`, {
544:        const { status, body } = await fetchJson(`${srv.baseUrl}/api/products/paknsave:milk/history`);
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && grep -n "watch-list\|#pace\|#request\|shouldPace\|retry" src/adapters/foodstuffs-mobile.js | head -40 && echo "---NODEV---" && node --version
13: * (#pace floor) and attempt-level retries (#request) — callers must not
14: * retry or pace on top of it (#82: stacked pacing 429s the shared edge).
18:import { parseJsonResponse } from "./fetch-with-retry.js";
58:  #retryBackoffMs;
80:    // Backoff between retryable attempts (5xx / network blips). Injectable
81:    // so tests exercise the exact retry semantics without real 3-6s sleeps.
82:    this.#retryBackoffMs = options.retryBackoffMs ?? RETRY_BACKOFF_MS;
86:  async #pace() {
121:      await this.#pace();
182:  async #request(path, init = {}) {
194:      if (attempt > 0) await this.#pace();
207:        const retryableStatus =
210:        if (retryableStatus && attempt < maxAttempts - 1) {
216:            setTimeout(resolve, this.#retryBackoffMs * (attempt + 1)),
251:          setTimeout(resolve, this.#retryBackoffMs * (attempt + 1)),
265:    const raw = await this.#request(
280:    return this.#request(
307:    return this.#request(
---NODEV---
v26.7.0
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git remote -v | head -4 && echo "---LABELS---" && gh label list --limit 100 2>&1 | head -40
origin	https://github.com/JavaGT/nz-grocery-prices.git (fetch)
origin	https://github.com/JavaGT/nz-grocery-prices.git (push)
---LABELS---
bug	Something isn't working	#d73a4a
documentation	Improvements or additions to documentation	#0075ca
duplicate	This issue or pull request already exists	#cfd3d7
enhancement	New feature or request	#a2eeef
good first issue	Good for newcomers	#7057ff
help wanted	Extra attention is needed	#008672
invalid	This doesn't seem right	#e4e669
question	Further information is requested	#d876e3
wontfix	This will not be worked on	#ffffff
collection	Retailer/nightly collection lane findings	#1d76db
> deepseek-v4.1-flash · deepseek-flash
Let me verify test honesty by running the two new tests, inspect the helper, and check the bare-directory claim.
[0m→ [0mRead test/server/public-api.test.js [90m[limit=18][0m
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && ls test && echo "---routes---" && grep -rn "watch-list\|/api/products" src/server/ | grep -i "route\|get(\|add" | head -20
adapters
analytics.test.js
app
archive-index.test.js
archive.test.js
breadth-helpers.test.js
breadth-pilot-gate.test.js
breadth-pilot-nightly.test.js
breadth-report.test.js
collection-health.test.js
crawler.test.js
domain
foodstuffs-mobile-breadth.test.js
freshchoice-breadth.test.js
frontend
import-observations.test.js
local-archive-runner.test.js
matching
migrate-v1.test.js
purge-breadth-archive.test.js
repository-boundary.test.js
repository-load.test.js
repository-repair.test.js
repository-writer.test.js
retailers
retailers-nightly.test.js
server
sqlite
store-archive-loop.test.js
types-surface.test.js
warehouse-breadth.test.js
woolworths-breadth.test.js
---routes---
> deepseek-v4.1-flash · deepseek-flash
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && grep -rn "watch-list" src/ | head -10 && echo "---route defs---" && grep -rn "addRoute\|this.#routes\|routes.push\|route(" src/server/server.js | head -20
src/app/server.js:270:  server.get('/api/watch-list', privateHandlers.getWatchList);
src/app/server.js:271:  server.post('/api/watch-list', privateHandlers.addWatchList);
src/app/server.js:272:  server.delete('/api/watch-list/:entryId', privateHandlers.deleteWatchList);
src/server/handlers/public.js:631:    // Tier 1: watch-list products at preferred stores (highest visibility)
src/server/handlers/public.js:632:    // Tier 2: watch-list products at other stores
---route defs---
src/server/server.js:122:  get(path, handler) { return this.#route('GET', path, handler); }
src/server/server.js:123:  post(path, handler) { return this.#route('POST', path, handler); }
src/server/server.js:124:  put(path, handler) { return this.#route('PUT', path, handler); }
src/server/server.js:125:  delete(path, handler) { return this.#route('DELETE', path, handler); }
src/server/server.js:126:  patch(path, handler) { return this.#route('PATCH', path, handler); }
src/server/server.js:133:  #route(method, path, handler) {
src/server/server.js:138:    this.#routes.push({ method, re, names, handler });
src/server/server.js:249:        this.#routes.filter(r => r.re.test(pathname)).map(r => r.method)
src/server/server.js:258:      for (const route of this.#routes) {
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && ls test/adapters && echo "---bare dir test---" && node --test test/adapters 2>&1 | tail -20
fetch-with-retry.test.js
foodstuffs-mobile.test.js
foodstuffs.test.js
freshchoice-breadth.test.js
freshchoice.test.js
warehouse.test.js
woolworths.test.js
---bare dir test---
  code: 'MODULE_NOT_FOUND',
  requireStack: []
}

Node.js v26.7.0
✖ test/adapters (52.422792ms)
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 58.048166

✖ failing tests:

test at test/adapters:1:1
✖ test/adapters (52.422792ms)
  'test failed'
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && node --test test/server/public-api.test.js 2>&1 | tail -25
[migrate] Applied 001_app_auth (0ms)
[migrate] Applied 002_product_matching (0ms)
    ✔ responses include _requestId and _freshness (6.453ms)
[migrate] Applied 001_app_auth (0ms)
[migrate] Applied 002_product_matching (0ms)
    ✔ error responses include _requestId and _freshness (5.143917ms)
  ✔ error cases (22.217542ms)
GET /api/products 503 0ms
GET /api/products/paknsave:milk 503 0ms
GET /api/products/paknsave:milk/history 503 0ms
GET /api/stores 503 0ms
GET /api/search/suggestions?query=mi 503 0ms
GET /api/deals 503 0ms
  ▶ service unavailable when DB missing
    ✔ product endpoints return 503 when no projection DB (5.396959ms)
  ✔ service unavailable when DB missing (5.487875ms)
✔ public API server (393.271375ms)
ℹ tests 54
ℹ suites 10
ℹ pass 54
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 471.262917
> deepseek-v4.1-flash · deepseek-flash
Confirming the 500-mapping (so the tests are meaningful), checking for double-decoding elsewhere, and verifying the #108 caller claim.
[0m→ [0mRead src/server/server.js [90m[offset=300, limit=70][0m
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && grep -rn "decodeURIComponent" src/ test/ | head -20 && echo "---fsw retry in bridge/crawler---" && grep -rn "foodstuffs-mobile\|foodstuffsMobile\|foodstuffs_mobile" src/ | head -20
src/app/server.js:171:      let filePathname = decodeURIComponent(url.pathname);
src/server/server.js:61:// percent-escapes (`%zz`); decodeURIComponent would throw a raw URIError that
src/server/server.js:65:    return decodeURIComponent(value);
---fsw retry in bridge/crawler---
src/adapters/foodstuffs-mobile.js:187:    // The breadth walker (scripts/foodstuffs-mobile-breadth.js) owns
> deepseek-v4.1-flash · deepseek-flash
Found a third raw decode site at `src/app/server.js:171`. Let me inspect its error handling — this may be an unfixed gap in the same class of bug.
[0m→ [0mRead src/app/server.js [90m[offset=150, limit=70][0m
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git show 7e2a3d4:src/server/server.js | grep -n "fallback" | head && echo "---was app/server.js touched by 7e2a3d4?---" && git show --stat 7e2a3d4 | tail -6
105:  #fallback = null;
129:    this.#fallback = handler;
237:    // static-file fallbacks never touch it).
270:        if (this.#fallback) {
271:          return this.#fallback(req, res, pathname, requestId);
---was app/server.js touched by 7e2a3d4?---
    the raw URIError fall through to the 500 INTERNAL_ERROR catch. Focused
    tests cover /api/products/%zz and Cookie: sid=%zz.

 src/server/server.js           | 15 +++++++++++++--
 test/server/public-api.test.js | 24 ++++++++++++++++++++++++
 2 files changed, 37 insertions(+), 2 deletions(-)
> deepseek-v4.1-flash · deepseek-flash
Static fallback still returns plain-text 500 for `/%zz` (line 203). Let me check issue #94's scope, confirm no other 400 source can satisfy the tests, and check the #108 caller.
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && grep -rn "BAD_REQUEST" src/ | head -20
src/server/server.js:67:    throw new StatusError(400, 'BAD_REQUEST', `Malformed percent-encoding in ${what}`);
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && grep -rn "foodstuffs-mobile\|FoodstuffsMobile" scripts/ src/ | grep -v "^src/adapters/foodstuffs-mobile.js" | head -20 && echo "---breadth walker retry/pacing---" && grep -n "retry\|pace\|sleep\|setTimeout" scripts/foodstuffs-mobile-breadth.js 2>/dev/null | head -20
scripts/freshchoice-breadth.js:322:  // foodstuffs-mobile tree-fetch guard).
scripts/foodstuffs-mobile-breadth.js:33:} from "../src/adapters/foodstuffs-mobile.js";
scripts/foodstuffs-mobile-breadth.js:951:    `foodstuffs-mobile-breadth: ${Array.isArray(stores) ? stores.map((s) => s.name).join(", ") : stores.name} → ${file}`,
scripts/foodstuffs-mobile-breadth.js:1059:  node scripts/foodstuffs-mobile-breadth.js [--retailer paknsave|newworld]
scripts/breadth-passes.sh:68:  node "$repo_root/scripts/foodstuffs-mobile-breadth.js" \
scripts/lib/breadth-helpers.js:5: * One source of truth for the pure helpers the foodstuffs-mobile and
scripts/breadth-pilot-nightly.sh:155:    foodstuffs-mobile-breadth.js --retailer paknsave --delay-ms "$FS_DELAY_MS" || lane=1
scripts/breadth-pilot-nightly.sh:158:    foodstuffs-mobile-breadth.js --retailer newworld --delay-ms "$FS_DELAY_MS" || lane=1
scripts/breadth-pilot-nightly.sh:206:            foodstuffs-mobile-breadth.js --retailer paknsave --delay-ms "$FS_DELAY_MS" || true ;;
scripts/breadth-pilot-nightly.sh:209:            foodstuffs-mobile-breadth.js --retailer newworld --delay-ms "$FS_DELAY_MS" || true ;;
---breadth walker retry/pacing---
22: * Requests are paced INSIDE MobileFoodstuffsClient (delayMs) and flow
60:// Walker-level retry rounds for a failed page request, ON TOP of the
67:// Bootstrap fetches (store list, category tree) get walker-level retry
325: * @param {(ms: number) => Promise<void>} [options.sleep]
340:  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
564:  // give it walker-level retry rounds (with a wider gap than the client's
571:      sleep,
575:            `retrying (${bootstrapRounds - attempt} round(s) left)`,
628:  const retryAttempts = new Map();
700:      const attempts = (retryAttempts.get(thunk.id) ?? 0) + 1;
701:      retryAttempts.set(thunk.id, attempts);
705:            `(retry ${attempts}/${pageRetryRounds})`,
847:    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
869:  // Resolve stores (retryable: a transient 5xx here aborts the lane
880:        sleep,
884:              `retrying (${bootstrapRounds - attempt} round(s) left)`,
970:        sleep,
1088:(store list, category tree) retry across ${DEFAULT_BOOTSTRAP_ROUNDS} rounds
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && gh issue view 94 --json number,title,body,state 2>&1 | head -60
{"body":"Found by quick-scan 2026-09-16 (artifacts/reviews/2026-09-16-1010-quick-scan.md, finding 2); evidence verified against source by the wave coordinator.\n\n**Bug:** cookie parsing calls `decodeURIComponent(value)` unguarded (`src/server/server.js:188`) and route matching decodes params unguarded (`src/server/server.js:252`). Client-controlled malformed percent-encoding (e.g. cookie `foo=%E0%A4%A`, path with a bare `%`) throws URIError into the generic 500 path (`src/server/server.js:303-316`).\n\n**Impact:** client input produces a 500, noisy error telemetry, and misleading server-failure signals instead of a bounded 4xx; affects every route with params or cookies.\n\n**Fix direction:** try/catch both decode sites; treat undecodable input as 400 (cookies: skip the offending pair, matching the existing `sep <= 0` discipline). Tests: malformed cookie + malformed path cases next to the malformed-JSON coverage in `test/server/private-api.test.js:870-885`.","number":94,"state":"OPEN","title":"[server] fix: malformed cookie/path percent-encoding throws URIError → 500 instead of 4xx"}
> deepseek-v4.1-flash · deepseek-flash
Key spec-vs-implementation signal found in #94. Let me read the #108 caller (breadth walker) header to judge the doc claim.
[0m→ [0mRead scripts/foodstuffs-mobile-breadth.js [90m[offset=1, limit=80][0m
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git show adf98e7 --stat 2>&1 | head -15 && echo "---adf98e7 msg---" && git log -1 --format="%H%n%s%n%b" adf98e7 2>&1 | head -25 && echo "---caller delay usage---" && grep -n "delayMs\|delay-ms\|sleep(" scripts/foodstuffs-mobile-breadth.js | head -25
commit adf98e70eaaace5060b465aa3ea95b319038fd1d
Author: JavaGT <java@javagrant.com>
Date:   Sun Sep 13 10:19:05 2026 +1200

    fix(adapters): fail fast on deterministic 4xx in foodstuffs-mobile #request — only 5xx/429 retry (#71)

 src/adapters/foodstuffs-mobile.js       | 26 ++++++++++++++----------
 test/adapters/foodstuffs-mobile.test.js | 35 +++++++++++++++++++++++++++++++++
 2 files changed, 51 insertions(+), 10 deletions(-)
---adf98e7 msg---
adf98e70eaaace5060b465aa3ea95b319038fd1d
fix(adapters): fail fast on deterministic 4xx in foodstuffs-mobile #request — only 5xx/429 retry (#71)

---caller delay usage---
22: * Requests are paced INSIDE MobileFoodstuffsClient (delayMs) and flow
676:        `cooldown (suggest ≥30 min), then re-run with wider --delay-ms.`;
751: * delay-ms default 5000.
758:    delayMs: DEFAULT_DELAY_MS,
784:      case "--delay-ms":
785:        options.delayMs = Number(value());
810:  if (!Number.isFinite(options.delayMs) || options.delayMs < 0) {
811:    throw new TypeError("--delay-ms must be a non-negative number");
835:    delayMs = DEFAULT_DELAY_MS,
858:  // (delayMs) and the crawl engine stays untouched.
866:    delayMs,
1060:      [--store <id-or-name>]... [--file <jsonl>] [--delay-ms N] [--budget N]
1075:  --delay-ms N       minimum gap between requests to the same host
> deepseek-v4.1-flash · deepseek-flash
Checking whether the crawler bridge (the injected fetch) also paces/retries, to judge the #108 header claim.
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && grep -n "retry\|pace\|Pace\|setTimeout\|sleep\|delay" scripts/lib/crawler.js | head -40
10: * - Retries: retryable statuses (default 429/500/502/503/504) and retryable
42:  RETRY_EXHAUSTED: "retry-exhausted",
65:// heal by retrying, and breadth crawls would burn budget re-dialing.
127:  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
145:      await sleep(gapMs);
162: * - retryStatuses: status codes eligible for retry (default 429/5xx subset).
164: * - sleep / clock / random: injectables for deterministic tests.
180:    retryStatuses = RETRYABLE_STATUSES,
182:    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
225:  function delayForHost(host) {
251:    const raw = headers?.get?.("retry-after");
265:    return retryStatuses.includes(status);
275:   * then stamps readyAt = now + delay on the way out so the next same-host
288:        events.emit("pace", { host, waitMs });
289:        await sleep(waitMs);
294:        slot.readyAt = clock() + delayForHost(host);
303:    // Free the socket of a response we are about to replace with a retry.
312:   * Execute one task through budget → host slot → fetch → classify, retrying
313:   * retryable failures until maxRetries is spent. Every fetch invocation
314:   * (initial or retry) consumes budget.
376:          const delayMs =
378:          await planRetry(ctx, retriesUsed, delayMs, `status-${response.status}`);
411:  async function planRetry(ctx, retriesUsed, delayMs, reason) {
413:    events.emit("retry", {
417:      delayMs,
419:      category: "retryable",
421:    await sleep(delayMs);
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && sed -n '80,125p' src/adapters/foodstuffs-mobile.js
// Backoff between retryable attempts (5xx / network blips). Injectable
    // so tests exercise the exact retry semantics without real 3-6s sleeps.
    this.#retryBackoffMs = options.retryBackoffMs ?? RETRY_BACKOFF_MS;
  }

  /** Enforce the minimum gap since the last completed request. */
  async #pace() {
    if (this.#delayMs <= 0) return;
    const gap = Date.now() - this.#lastCompletedAt;
    if (gap < this.#delayMs) {
      await new Promise((resolve) => setTimeout(resolve, this.#delayMs - gap));
    }
  }

  /** Returns the canonical retailer name for the banner. */
  get retailer() {
    return this.#banner === "PNS" ? "paknsave" : "newworld";
  }

  /** Returns the banner code (PNS | MNW). */
  get banner() {
    return this.#banner;
  }

  /**
   * Authenticate as a guest, caching the token until it is within 60s of
   * expiry. Idempotent on repeated calls within the cache window.
   * Concurrent first calls share a single in-flight auth promise.
   */
  async #authenticate() {
    if (
      this.#accessToken &&
      Date.now() < this.#expiresAt - TOKEN_EXPIRY_MARGIN_MS
    ) {
      return this.#accessToken;
    }

    // Join an in-flight auth if one exists.
    if (this.#authPromise) return this.#authPromise;

    this.#authPromise = (async () => {
      await this.#pace();
      const response = await this.#fetch(
        `${this.#apiOrigin}/mobile/user/login/guest`,
        {
          method: "POST",
> deepseek-v4.1-flash · deepseek-flash
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && git show adf98e7 -- src/adapters/foodstuffs-mobile.js | head -70
commit adf98e70eaaace5060b465aa3ea95b319038fd1d
Author: JavaGT <java@javagrant.com>
Date:   Sun Sep 13 10:19:05 2026 +1200

    fix(adapters): fail fast on deterministic 4xx in foodstuffs-mobile #request — only 5xx/429 retry (#71)

diff --git a/src/adapters/foodstuffs-mobile.js b/src/adapters/foodstuffs-mobile.js
index 7a16895..c2f861e 100644
--- a/src/adapters/foodstuffs-mobile.js
+++ b/src/adapters/foodstuffs-mobile.js
@@ -181,9 +181,10 @@ export class MobileFoodstuffsClient {
   async #request(path, init = {}) {
     const token = await this.#authenticate();
     // Bounded retries: ONE owner (this client — nothing wraps mobile
-    // fetches). Transient connect blips and 5xx must not kill a nightly
-    // pass; pacing applies between attempts. Timeout ceiling still caps
-    // each attempt so silent hangs become counted failures.
+    // fetches). Transient connect blips, 5xx, and 429 must not kill a
+    // nightly pass; other 4xx are deterministic and fail in one attempt.
+    // Pacing applies between attempts. Timeout ceiling still caps each
+    // attempt so silent hangs become counted failures.
     const maxAttempts = 1 + RETRYABLE_ATTEMPTS;
     let lastError;
     for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
@@ -200,15 +201,14 @@ export class MobileFoodstuffsClient {
           },
         });
         this.#lastCompletedAt = Date.now();
-        if (
-          response.status >= 500 &&
-          response.status <= 599 &&
-          attempt < maxAttempts - 1
-        ) {
+        const retryableStatus =
+          (response.status >= 500 && response.status <= 599) ||
+          response.status === 429;
+        if (retryableStatus && attempt < maxAttempts - 1) {
           // Cancel the unread error body before the backoff sleep so the
           // connection is released (same contract as fetchWithRetry).
           try { await response.body?.cancel?.(); } catch { /* teardown is best-effort */ }
-          lastError = new Error(`Mobile request ${path} failed: 5xx`);
+          lastError = new Error(`Mobile request ${path} failed: ${response.status}`);
           await new Promise((resolve) =>
             setTimeout(resolve, this.#retryBackoffMs * (attempt + 1)),
           );
@@ -216,13 +216,19 @@ export class MobileFoodstuffsClient {
         }
         if (!response.ok) {
           try { await response.body?.cancel?.(); } catch { /* teardown is best-effort */ }
-          throw new Error(
+          // A deterministic 4xx (anything except 429) answers the same way
+          // every attempt; mark it so the catch below fails fast instead of
+          // burning the retry budget on it.
+          const error = new Error(
             `Mobile request ${path} failed: ${response.status} ${response.statusText}`,
           );
+          error.nonRetryable = true;
+          throw error;
         }
         return parseJsonResponse(response, `Mobile request ${path}`);
       } catch (error) {
         this.#lastCompletedAt = Date.now();
+        if (error?.nonRetryable) throw error;
         lastError = error;
         if (attempt >= maxAttempts - 1) throw error;
         await new Promise((resolve) =>
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && gh issue view 82 --json number,title,body 2>&1 | head -40
{"body":"## Evidence (nightly run 2026-09-14-0500)\n\n- Summary line: `attempted 250, ok 159, failed 91, retried 60, healed 60, okFraction 0.636 < minOkFraction 0.8, healthy:false` (data/logs/nz-grocery-retailers.health.jsonl).\n- 250 unique slugs attempted: 99 ok first try, **151 failed first try, 60 of those healed on the slow serial retry (60/60), 91 never retried**.\n- All 151 first-attempt failures are Shopify stores; **zero** of the ~43 non-Shopify stores in the batch failed. Error is uniformly `shopify /products.json page 1 failed: …` from retailers/_lib/http.js:55 (assertOk).\n- Slower retry succeeds for the same slugs minutes later → burst rate-limiting on Shopify's shared per-IP edge, not store outages.\n\n## Root cause\n\nretailers/_lib/http.js documents (lines 15-22) that Shopify throttles per client IP across ALL its stores, but:\n\n- `shouldPace()` (http.js:48-51) paces only when `options.fetch === undefined`. Every campaign client materializes the transport (`this.#fetch = options.fetch ?? globalThis.fetch`, retailers/_lib/shopify.js:81) and passes it to `getJson` — so the default network transport is treated as an injected test fixture and **no pacing ever happens in real runs**.\n- Even with pacing on, `paceOrigin` keys per ORIGIN; each Shopify store is a different origin, so a multi-store sweep is still unpaced at IP level. In-process platform-shared pacing is needed per crawl process.\n- The nightly runner (scripts/retailers-nightly.js, default `--concurrency 4`) spawns separate child processes per slug, so in-process chains cannot bound the cross-process IP rate. Its own header comment (lines 30-33) claims the HTTP layer paces the sweep — docs contradict code.\n\n## Fix plan (this wave, staged)\n\n1. `shouldPace`: treat `options.fetch === globalThis.fetch` (the real default transport) as paced; only genuinely injected transports skip.\n2. `paceOrigin`/`getJson`: accept a shared pace key; ShopifyClient passes a platform-level key so all Shopify origins in one process share one chain.\n3. Cross-process runner-level throttle filed separately (evaluate ticket).\n\nNot addressed here: `catchupMax` stays at the owner-set 60.","number":82,"title":"[collection] Shopify sweep is unpaced: shouldPace treats the default transport as injected — 151/250 nightly first-attempt failures"}
> deepseek-v4.1-flash · deepseek-flash
Verifying how the walker injects `fetch` (to confirm the caller-side pacing claim).
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && sed -n '840,990p' scripts/foodstuffs-mobile-breadth.js | grep -n "fetch\|createCrawler\|Crawler\|bridge\|withRetryRounds\|new MobileFoodstuffsClient\|delayMs\|sleep" 
4:    transport = globalThis.fetch,
8:    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
18:  // bare sequential fetches flowed fine, so pacing lives in the client
19:  // (delayMs) and the crawl engine stays untouched.
21:  const client = new MobileFoodstuffsClient({
23:    fetch: (...args) => {
27:    delayMs,
36:    const all = await withRetryRounds(
41:        sleep,
131:        sleep,
[0m$ [0mcd /Users/server/Development/nz-grocery-prices && grep -rn "\.get(/api/watch-list\|watch-list" test/server/private-api.test.js | head -5; grep -rn "private-api.test\|public-api.test" test/server/ | head
test/server/private-api.test.js:96:        const watchRes = await fetchJson(`${baseUrl}/api/watch-list`, {
test/server/private-api.test.js:287:          { method: 'GET', path: '/api/watch-list' },
test/server/private-api.test.js:288:          { method: 'POST', path: '/api/watch-list', body: {} },
test/server/private-api.test.js:312:        const res = await fetchJson(`${baseUrl}/api/watch-list`, {
test/server/private-api.test.js:328:        const res = await fetchJson(`${baseUrl}/api/watch-list`, {
> deepseek-v4.1-flash · deepseek-flash
[0m→ [0mRead scripts/foodstuffs-mobile-breadth.js [90m[offset=852, limit=40][0m
> deepseek-v4.1-flash · deepseek-flash
**Verdict: FIX-FIRST**

The #94 fix works for its primary path and both new tests genuinely exercise the new code (the only source of `BAD_REQUEST` is `decodeComponent`, so they can't pass spuriously; no double-decoding — `decodeURIComponent` appears only at `src/server/server.js:65` and `src/app/server.js:171`, and no output-encoding code was touched), but it contradicts the ticket and overclaims its scope: issue #94's fix direction explicitly says malformed cookies should *skip the offending pair* ("matching the existing `sep <= 0` discipline"), yet `src/server/server.js:199` throws `400` for the whole request, so a client carrying any malformed unrelated cookie is now fully locked out of every cookie-parsing route — and the new test at `test/server/public-api.test.js:526-535` pins that deviation as intended behavior. The commit subject "malformed percent-encoding returns 400, not 500" is also broader than the change: a non-route path like `/%zz` still returns a plain-text 500 via the untouched fallback decode at `src/app/server.js:171` (caught at `201-205`), just outside #94's named two sites. Separately, the #108 header (`src/adapters/foodstuffs-mobile.js:12-14`) asserts "callers must not retry or pace on top of it," which the repo's only production caller directly violates by design — `scripts/foodstuffs-mobile-breadth.js:60-73` (and `564-575`, `700-705`) deliberately runs walker-level retry rounds "ON TOP of the client's per-request retries" — and it attributes "stacked pacing 429s the shared edge" to #82, whose actual root cause was the opposite (an *unpaced* Shopify sweep, unrelated to this adapter); the commit body's claim that `adf98e7` "moved both into the client" is likewise false (that commit only reclassified which statuses retry). All three #94 behaviours are non-destructive and no previously succeeding request regresses, so this is not a BLOCK, but the cookie contract betrays the ticket and the #108 comment will actively mislead the next agent who trusts it. The `38dee122` agent-config docs are accurate as verified: bare `node --test test/adapters` fails `MODULE_NOT_FOUND` on Node v26.7.0, and `gh label list` confirms exactly the 9 defaults plus `collection`.
