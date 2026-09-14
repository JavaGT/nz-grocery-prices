# Quick-scan — 2026-09-15 (delta)

## Scope and method

Read `AGENTS.md`, `docs/agent/project-map.md`, and the 2026-09-14 scan before
reviewing the areas that scan explicitly deferred: matching and server
internals, breadth crawler/retry code, and recently changed hotspots from the
last 20 commits. This was a read-only review. No tests, checks, live
collectors, GitHub issues, or Git mutations were run.

## Findings (ranked strength × leverage)

### 1. Strong — cookie-only responses crash instead of completing

**Evidence:** `src/server/server.js:297-301` calls
`#finalizeResponse(res, 200, requestId, cookieHeaderSet)` when a handler returns
`undefined` but sets a cookie. `src/server/server.js:481-489` then serializes
`JSON.stringify({ _requestId })`, but the method parameter is named
`requestId`; `_requestId` is not defined.

**Impact:** Any route using the documented “set a cookie and return no body”
shape throws a `ReferenceError` while finalizing the response. The login and
logout handlers currently return `{}`, so the defect is latent rather than
hit by those paths, but it makes the transport contract unsafe for future
handlers and any direct route that intentionally has no JSON body.

**Suggested direction:** Serialize the existing `requestId` parameter (or
choose an explicit empty-body contract) and add a focused server test for an
undefined handler result plus `setCookie`.

### 2. Strong — matching evidence hashes depend on input order

**Evidence:** `src/matching/matcher.js:9-10` canonicalizes the persisted pair
IDs, but `evidenceHashForGtin()` at `:13-23`, `evidenceHashForSourceId()` at
`:26-31`, and `evidenceHashForFuzzy()` at `:34-47` concatenate product A's
evidence before product B's. Their callers pass the discovery/group order:
`findGtinMatches()` at `:64-74`, `findSourceIdMatches()` at `:102-112`, and
`findFuzzyCandidates()` at `:166-176`.

**Impact:** If the same products are supplied in reverse order on a later
run, the pair IDs remain identical but the evidence hash changes. The
orchestrator then treats an unchanged confirmed pair as changed and updates
it (`src/matching/orchestrator.js:81-101`), producing avoidable churn and
misleading inserted/update counts. The existing determinism test only repeats
the same order (`test/matching/matcher.test.js:236-245`).

**Suggested direction:** Hash evidence in canonical product-ID order (or hash
a canonical evidence structure), and test each evidence producer with reversed
input order.

### 3. Worth exploring — documented body-size cap is bypassed by `.text()` fallback

**Evidence:** `src/adapters/fetch-with-retry.js:36-40` promises that
`readBodyText()` refuses to buffer more than `maxBytes`, and `:42-49` enforces
that for declared and streamed bodies. But `:51` returns `response.text()`
without measuring or limiting the returned string. The API documentation
repeats the stronger claim in `docs/apis/shared-transport.md:63-64` and
`docs/apis/freshchoice.md:193`.

**Impact:** A response exposing only `.text()` can allocate and return an
arbitrarily large body, defeating the memory guard and contradicting the
shared transport contract. Production `fetch()` normally supplies a stream,
but the fallback is an explicit supported path for response doubles and other
transports, so it is a real seam where the guarantee can disappear.

**Suggested direction:** Make the fallback enforce the cap (for example by
rejecting a known oversized string and documenting that a non-stream transport
cannot be safely incrementally capped), or require a capped stream from all
production transports. Add an oversized `.text()` focused test.

## What I did not look at

- Foreign-lane dirty files and their tests, out of scope: `retailers/_lib/estar-category.js`, `retailers/_lib/jsonld-pdp.js`, `retailers/_lib/magento-graphql.js`, `test/retailers/estar-category.test.js`, `test/retailers/jsonld-superliquor.test.js`, and `test/retailers/magento-graphql.test.js`.
- The broader retailer campaign roster and individual retailer implementations not touched by the delta hotspots.
- Live collection behavior, runtime performance, and database contents; no live collectors or benchmarks were run.
- Full repository test/check results, intentionally skipped per request.
