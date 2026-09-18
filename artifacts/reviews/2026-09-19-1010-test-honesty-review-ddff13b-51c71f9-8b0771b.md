# Test-Honesty Lens Review

**Date:** 2026-09-19  
**Scope:** Three commits — `ddff13b`, `51c71f9`, `8b0771b`  
**Review mode:** READ-ONLY (ran tests; never edited files)  
**Dirty files note:** 6 files in `retailers/_lib/* + test/retailers/*` are dirty (other lane) — all tests reviewed from `git show HEAD:path`.

---

## Commit `ddff13b` — `fix(server): #bodyCache evicts oldest past the cap, not clear-all (#101)`

**Test file:** `test/server/server-cached-response.test.js` (11 tests)

### Honesty assessment

Tests start a real HTTP server, make real `http.request` calls, and assert on actual wire bytes (encoding, compression membership, JSON payload). The `rawRequest` helper correctly bypasses `undici`'s auto-decompression to expose the encoding under test — an appropriate test seam.

The clock is injected (`clock: () => nowMs`) for the expiry test, which is the documented dependency seam in `Server`'s constructor. Handlers are test doubles, appropriate for a server-framework test.

### Assert on real effects?

**Yes.** Tests decode compressed bodies and compare JSON structures, not just status codes. The multi-member gzip test checks byte-identity of the cached tail across requests. The eviction test counts handler invocations (`made`) to prove cache-hit vs cache-miss.

### Bug found: wrong variable in fallback assertion (`file:line 215`)

```js
const arr = await rawRequest(srv.port, '/api/array');
assert.equal(reserved.headers['content-encoding'], undefined);  // BUG: checks 'reserved', not 'arr'
```

The assertion tests `reserved.headers['content-encoding']` (the *reserved-key* response, fetched 2 lines prior) instead of `arr.headers['content-encoding']`. It passes accidentally because `[{ ok: true }]` is well below `MIN_COMPRESS_BYTES` and would be identity-encoded anyway. But if the array body were large enough to compress, this assertion would silently pass and miss that the response was compressed — it's testing the wrong variable.

### Missing boundary cases

| Gap | Impact | Classification |
|-----|--------|----------------|
| **Per-token expiry alongside cap eviction:** no test exercises the case where expired entries (past `maxAgeMs` but no request hit them) accumulate in `#bodyCache` alongside cap-driven eviction. The code prunes at read-time only; stale entries linger until eviction or the next read. | Low — expired entries are harmless dead weight until read, when they get evicted. | MINOR |
| **Same-ms `createdAt` tie in eviction loop:** Map iteration order is insertion order, so `oldestAt` ties are broken deterministically in practice. Not tested explicitly. | Very low — Map docs guarantee insertion order. | MINOR (documentation gap only) |
| **`_freshness` shape:** the test checks truthiness but never the structure (`{ exists, fingerprint, builtAt, recordsImported }`). Since there's no `projDb` in the no-DB test config, `_freshness` is always `{ exists: false }` — the truncated shape is not exercised. | Low — the shape is well-documented and cross-tested by the full server integration. | MINOR |

### Verdict: **APPROVED** (1 MINOR: wrong-variable assertion at line 215)

---

## Commit `51c71f9` — `fix(scripts): derive the NZ offset per stamp — NZDT-proof run ids and gate dates (#113)`

**Test file:** `test/nz-time-offset.test.js` (4 tests)

### Honesty assessment

Pure-function tests against ICU's `Intl.DateTimeFormat` database. No mocks, no doubles. The function takes a `Date`, epoch ms, or ISO string; tests only pass `new Date(...)` objects.

### Assert on real effects?

**Yes.** Every assertion checks `nzOffsetHours` return value against the known NZST (+12) or NZDT (+13) offsets for specific UTC instants. The DST-boundary test straddles the transition minute-by-minute.

### Missing boundary cases

| Gap | Impact | Classification |
|-----|--------|----------------|
| **ISO string input not tested:** `nzOffsetHours("2026-06-15T00:00:00Z")` is never called, even though the source explicitly handles strings (`at instanceof Date ? at : new Date(at)`). | Low — Date objects and ISO strings produce the same `Date` value, so the `new Date(at)` path is indirectly exercised by the "no argument" test (which passes a `Date`). | MINOR |
| **Epoch ms input not tested:** same as above. | Low. | MINOR |
| **"No argument" test is consistency-only:** `nzOffsetHours()` compared to `nzOffsetHours(now)` 60s later — proves the default-arg path works but never validates the actual offset value for the current instant. Mitigated by the concrete NZST/NZDT tests. | Very low — the correctness assertion comes from the concrete date tests, not this one. | MINOR |
| **Env override path not tested:** `runIdFor` reads `process.env.NZ_TZ_OFFSET_H` but that's in a different module. `nzOffsetHours` itself has no env override. | None — not within scope of this test file. | — |

### Verdict: **APPROVED** (no actionable issues)

---

## Commit `8b0771b` — `feat(collection): 429-aware escalating catch-up waves + window instrumentation (#92)`

**Test file:** `test/retailers-nightly.test.js` (17 tests)

### Honesty assessment

Tests use injected seams for `collectSlug`, `importSlug`, `sleep`, and `isShopifySlug` — the documented dependency-injection interface of `runRetailersNightly`. This is appropriate: the module is an orchestrator, and HTTP/spawn/file behavior is tested at lower layers. The seams are explicit function parameters, not monkey-patches or module-level overrides.

### Assert on real effects?

**Yes.** Tests assert on:
- Health log lines (written to real temp files, read back and parsed)
- `sleep` calls (recorded in an array — the test double records calls)
- Summary object fields (`retried`, `healed`, `healthy`, `streak`, `importFailed`, etc.)
- In-flight concurrency maxima (tracked via a counter with real `setTimeout` delays)
- `runLog` text (written to real files, read back and `assert.match`-checked)
- Cursor file state and runway log content

### 429 escalation coverage (thorough)

The test suite for #92 includes:

1. **429 vs non-429 retry classification** (`#92: 429 failures escalate across doubling waves`): `w1` (always 429) gets initial + 3 waves = 4 attempts; `n1` (non-429) gets only initial + 1 retry = 2 attempts. **Covered.**

2. **Cooldown doubling** (`#92: 429 failures escalate`): asserts `sleeps` = `[10_000, 20_000, 40_000]` for `catchupDelayS=10` across 3 waves. **Covered.**

3. **`catchup429Max=0`** flattens to single retry, no escalation. **Covered.**

4. **No 429-window line on a clean night.** **Covered.**

5. **`healedByAttempt` tracking** in the 429-window line: `w2` heals at attempt 3, recorded as `{ 3: 1 }`. **Covered.**

6. **Healing count** (`summary.healed`) and **retry count** (`summary.retried`): expected values hand-traced through the wave logic. **Covered.**

### Missing boundary cases

| Gap | Impact | Classification |
|-----|--------|----------------|
| **Empty roster integration:** `planBatch([], 0, 10)` is tested at the unit level, but `runRetailersNightly` with an empty roster is not integration-tested (no-temp-dir, no-slugs path). | Low — the unit test covers the planning; the orchestrator would produce `attempted=0, healthy=true`. | MINOR |
| **Multiple `Error:` tokens in crash dump:** The detail-extraction code picks the *last* `\w*Error:` match. The test has exactly one `Error:` token. A dump with `TypeError` + `Error: 429` would test the "last wins" behavior. | Low — the tail-first heuristic is sensible and the 200-char truncation is separately tested. | MINOR |
| **Import skipped for timeout/failed outcomes:** The source skips import for non-ok and non-empty outcomes. The test "import failure" scenario only exercises ok-collect-but-import-throws. The timeout→skip path is not tested. | Low — skipped outcomes mean no data to import, which is safe. | MINOR |
| **No explicit test for `catchup429Max: 1`** (exactly one extra wave = total 2). Only 0 and 2 are tested. The arithmetic (`waves = 1 + Math.max(0, catchup429Max)`) is simple enough that 0 and 2 cover the boundary. | Very low. | — |

### Verdict: **APPROVED** (no actionable issues)

---

## Summary

| Commit | Test file | Verdict | Top finding |
|--------|-----------|---------|-------------|
| `ddff13b` | `test/server/server-cached-response.test.js` | **APPROVED** (1 MINOR) | Wrong variable `reserved` instead of `arr` at line 215; passes accidentally. |
| `51c71f9` | `test/nz-time-offset.test.js` | **APPROVED** | No issues. Concrete DST boundary dates well-chosen. |
| `8b0771b` | `test/retailers-nightly.test.js` | **APPROVED** | 429 escalation coverage is thorough. |

**Overall verdict:** All three commits are APPROVED. The single MINOR issue in `ddff13b` is a wrong-variable assertion that passes by coincidence — it should be fixed but does not nullify the test.

### Action item

- **`test/server/server-cached-response.test.js` line 215**: change `reserved.headers['content-encoding']` to `arr.headers['content-encoding']` in the array-fallback test.