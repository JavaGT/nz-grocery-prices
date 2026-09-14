# Hostile review — `aaf3605` (#86) and `a19f01b` (#88)

- Repo: `/Users/server/Development/nz-grocery-prices`, diff base `dbe1b2b`
- Commits: `aaf3605` "cookie-only responses serialize _requestId instead of
  crashing (#86)"; `a19f01b` "cap the non-stream .text() fallback in
  readBodyText (#88)"
- Mode: **read-only**. No tracked file modified/staged/committed. The only
  file created is this report. `retailers/_lib/{estar-category,jsonld-pdp,
  magento-graphql}.js` + their tests are a foreign lane's in-flight work —
  ignored.
- Checks run: `npm run check` rc=0; `node --test
  test/server/server-cookie-only.test.js test/adapters/fetch-with-retry.test.js`
  → 41/41 pass. Old-code mutant run in a throwaway `git clone --shared` under
  `/tmp` (original tree untouched).

## Verdicts

| Commit | Verdict | One-line evidence |
| --- | --- | --- |
| `aaf3605` (#86) | **MINOR** | Fix is correct and the test is non-vacuous (proven), but the recorded failure mode is wrong — old code did **not** 500, it threw `ERR_HTTP_HEADERS_SENT` and hung the client (`src/server/server.js:481-488` + `:303-317`); the cookie-only envelope also omits `_freshness` and every hardening header (`:344-352`/`:412-419` vs `:481-488`). |
| `a19f01b` (#88) | **FIX-FIRST** (docs only) | Code + tests are correct and the new branch is genuinely exercised, but the commit's own doc edits leave the cited `readBodyText` range stale (`docs/apis/shared-transport.md:64` says `:42-53`, actual `:43-64`) and shift 9+ other cites in the two in-scope docs by +11 (`docs/apis/freshchoice.md:174-176,196`). |

No BLOCK on either commit: both intended fixes work and no production path
regresses.

---

## Lens 1 — Test honesty

### `aaf3605` cookie-only test is non-vacuous (proven), but its premise is mis-stated

I reverted only `src/server/server.js` to `dbe1b2b` in a scratch clone and ran
the committed test unchanged. It fails — so the test does discriminate the
fix. But the *way* it fails falsifies the ticket/commit/receipt narrative
("before the fix the same request died as INTERNAL_ERROR 500",
[#86 comment](https://github.com/JavaGT/nz-grocery-prices/issues/86#issuecomment-5671580965),
receipt attempt-2 line 41).

Actual pre-fix trace, from the mutant run:

```
Unhandled error: ReferenceError: _requestId is not defined
    at #finalizeResponse (src/server/server.js:488:30)
    at #handle (src/server/server.js:301:31)
Error [ERR_HTTP_HEADERS_SENT]: Cannot write headers after they are sent to the client
    at ServerResponse.writeHead (node:_http_server:414:11)
    at #respondPlain (src/server/server.js:387:9)
    at #respond (src/server/server.js:331:30)
    at #handle (src/server/server.js:314:22)
'Promise resolution is still pending but the event loop has already resolved'
```

Sequence: `#finalizeResponse` calls `res.writeHead(200, …)` at `:487` *before*
evaluating the `JSON.stringify({ _requestId })` argument at `:488`, which
throws `ReferenceError`. The `#handle` catch (`:303-317`) then tries to send a
500 via `#respondPlain`, whose own `res.writeHead(500, …)` at `:387` throws
`ERR_HTTP_HEADERS_SENT` because headers were already committed. That second
throw escapes the catch, so the promise from `#handle` rejects, and the client
never receives any response — my run hung until killed (20 s). So the old
failure mode was **worse** than a 500 and the "died as 500" claim is false.

Two consequences:

- The committed test would, on a regression to this bug, **hang** `npm test`
  (`package.json` runs `node --test` with no `--test-timeout`) rather than
  fail; it only failed fast for me because I passed `--test-timeout=5000`.
  Cheap hardening: `AbortSignal.timeout(...)` on the test `fetch`. (`MINOR`)
- The test's core assertions are sound: `Object.keys(body) === ['_requestId']`
  and `body._requestId === res.headers.get('x-request-id')`
  (`test/server/server-cookie-only.test.js:20-21`) pin both the key name and
  that it carries the real request id. Good.

### `a19f01b` cap tests do exercise the new branch

The two new tests (`test/adapters/fetch-with-retry.test.js:577-599`) build a
response with **no** `body` and a `text()` returning 2048 chars, then call
`readBodyText` directly, so control genuinely lands in the new
`src/adapters/fetch-with-retry.js:52-61` branch (the `Map` header yields no
declared length, `response.body` is undefined). Reverting the branch to the
old `return response.text()` makes test 1 resolve instead of reject — it
fails. Non-vacuous. ✅

Two coverage gaps, both `MINOR`:

- The oversized fixture is ASCII, so a mutant measuring `text.length`
  (UTF-16 code units) instead of `Buffer.byteLength(text, 'utf8')` would pass.
  The cap is a **byte** cap (`:54`); a multibyte fixture (e.g. `'é'`) would
  distinguish the two.
- No boundary case: `maxBytes`-exact should pass and `maxBytes+1` should fail.
  The tests only cover 1024 vs 2048 and a tiny under-cap body.

---

## Lens 2 — Security / data integrity

- **No production path changes.** Real `undici` `Response` always exposes
  `response.body.getReader`, so production takes `readStreamCapped`
  (`src/adapters/fetch-with-retry.js:49-51`); the `.text()` branch is the
  documented Response-double seam. The post-read rejection therefore cannot
  alter live collector behavior. ✅
- **The agreed trade-off is as scoped.** The check runs after `await
  response.text()` (`:53`), so peak memory is still bounded by the double's
  body; that is the ticket's explicit decision and I do not re-flag it.
- **Residual hole (`MINOR`, follow-up):** `parseJsonResponse` still has an
  uncapped `.json()`-only path — `if (!response?.body && typeof response?.json
  === 'function') return await response.json()` (`:84-90`) never touches
  `readBodyText`. An oversized `.json()`-only double is not rejected. This is
  test-double-only (no production exposure), but it means "non-stream doubles
  are capped" is not universal and the module comment at `:80-81` ("Bodies go
  through readBodyText so they are size-capped") overstates it. Either route
  that branch through the same byte check or note the exception. Worth a
  small follow-up ticket, not a blocker.
- Byte-length semantics: `Buffer.byteLength` re-encodes the decoded string,
  so on a body that was invalid UTF-8 the measured size can exceed the wire
  size by replacement chars. Harmless for a cap (fails safe), noted only for
  completeness.

### `aaf3605` — the cookie-only response is a second-class envelope (`MINOR`)

`#finalizeResponse` sets only `content-type`, `x-request-id`, and
`set-cookie` (`src/server/server.js:481-488`), whereas every other JSON
response also sets `x-content-type-options: nosniff`, `x-frame-options:
SAMEORIGIN`, `referrer-policy: no-referrer`, `vary`, and a `_freshness`
envelope (`#respondPlain` `:344-352`/`:335-342`; `#respondCached`
`:412-419`). The commit message's "same shape as `#respondPlain`" holds only
for the `_requestId` key. The path is latent today — the only `setCookie`
callers are `login`, which returns a body, and `logout`, which returns `{}`
(`src/server/handlers/private.js:75-76,90-91`) — so both handlers use
`#respondPlain`, not `#finalizeResponse`. But the fix converts a loud failure
into a silently under-hardened response for the *next* handler that uses the
documented cookie-only shape, and `security.test.js:408-428` only probes
`/api/health`, so nothing would catch the missing headers. Recommend routing
`#finalizeResponse` through the same header set (and deciding whether
`_freshness` belongs) as a follow-up.

---

## Lens 3 — Docs drift (`a19f01b`)

The prose added by the commit is **accurate**: "the non-stream `.text()`
fallback (test doubles) is checked against the cap after the read — a
non-stream transport cannot be capped mid-read"
(`docs/apis/shared-transport.md:64-66`) and the matching
`docs/apis/freshchoice.md:193-196` sentence both match
`src/adapters/fetch-with-retry.js:52-61`. But every cited **line range** after
the insertion is now stale — the file grew by 11 lines after the old line 53
(one docblock line + a 10-line branch replacing a 1-liner). The commit edited
the body-cap bullet yet left its own cite wrong:

| Doc cite (as committed) | Points at | Correct value now |
| --- | --- | --- |
| `shared-transport.md:64` `fetch-with-retry.js:42-53` | `readBodyText` | **`:43-64`** |
| `shared-transport.md:52` `:156`, `:122-146` | timeout default / `attemptFetch` | `:167`, `:133-157` |
| `shared-transport.md:56` `:161-171`, `:116-120` | retry loop / backoff calc | `:172-182`, `:127-131` |
| `shared-transport.md:57` `:88-90` | `isRetryableStatus` | `:99-101` |
| `shared-transport.md:60` `:92-100` | `isRetryableNetworkError` | `:103-111` |
| `shared-transport.md:61` `:102-114` | `parseRetryAfterSeconds` | `:113-125` |
| `shared-transport.md:70` `:55-86` | `jsonContextError`+`parseJsonResponse` | `:66-97` |
| `freshchoice.md:174` `:88-90` | `isRetryableStatus` | `:99-101` |
| `freshchoice.md:175` `:92-100`, `:116-120` | network errors / backoff | `:103-111`, `:127-131` |
| `freshchoice.md:176` `:102-114`, `:171` | `Retry-After` / attempts default | `:113-125`, `:182` |
| `freshchoice.md:196` `:42-53` | `readBodyText` | `:43-64` |

Every one of these was verified correct against `dbe1b2b` before the commit,
so the shift is entirely this commit's doing. Collateral (outside the stated
two-doc scope but the same cause): `docs/apis/woolworths.md:179,209-210` and
`docs/apis/platform-storefronts.md:40,42,99,163,273` cite the pre-shift
numbers too.

This is documentation-only — no runtime or test depends on these anchors — but
the commit's stated deliverable (scope the doc claim) is left internally
inconsistent. Fix by replacing the ranges above, or better, drop line ranges
for these two symbols and cite `readBodyText`/`parseJsonResponse` by name (the
repo already does symbol-anchored citations elsewhere), so future insertions
can't re-break them.

---

## Lens 4 — API contract (`aaf3605`)

Keeping the underscore key is **correct**. `_requestId` is the wire key in the
cached-response prefix template (`src/server/server.js:24-26`), in
`#respondPlain` (`:335`), and is what the cached byte-splice and every
response test assert (`test/server/server-cached-response.test.js:60-67`,
`test/server/public-api.test.js:994`). I found **no** in-repo consumer that
expects a different key, and no production handler reaches this body shape, so
there is no consumer to break. The ticket-literal `{ requestId }` would have
been the actual contract break; the deviation is justified and the issue
comment documents it. ✅

---

## Evidence commands (read-only)

- `git show aaf3605` / `git show a19f01b` / `git show --stat`
- `npm run check` → rc=0
- `node --test test/server/server-cookie-only.test.js test/adapters/fetch-with-retry.test.js` → 41 pass / 0 fail
- Mutant: `git clone --shared … /tmp/rv86`, `git checkout dbe1b2b`, copy the
  committed test in, `node --test --test-timeout=5000 …` → FAIL
  (`ERR_HTTP_HEADERS_SENT`, client hangs). Original tree untouched.
- Pre-shift line map: `git show dbe1b2b:src/adapters/fetch-with-retry.js | cat -n`
- Ticket history: `gh issue view 86/88 -R JavaGT/nz-grocery-prices`

## Checks that came back clean

- Both intended fixes work; both new test files pass on HEAD; no production
  collector path changes for #88; `readBodyText` under-cap pass-through
  preserved (`test/.../fetch-with-retry.test.js:589-599`).
- `_requestId` contract preservation is correct and justified.
- The added doc prose (as opposed to the line anchors) is accurate.
