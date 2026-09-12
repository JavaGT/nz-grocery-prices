# Hostile review — 2026-09-13 10:10 (read-only)

Scope: `adf98e7` (adapters/#71), `6132f03` (matching/#72). No files edited, no
tickets filed, no live-retailer commands run. Focused re-run: matcher + mobile
adapter tests, 53 pass / 0 fail.

---

## Commit 1 — adf98e7 `fix(adapters): fail fast on deterministic 4xx in foodstuffs-mobile #request` (#71)

### Verdict: APPROVED (minor findings, none blocking)

### Correctness — sound
The real bug was that the pre-commit `!response.ok` throw sat **inside** the
`try` block, so the `catch` swallowed it and retried 4xx to exhaustion (3
attempts + backoff). The fix escapes via `error.nonRetryable` +
catch-rethrow (`src/adapters/foodstuffs-mobile.js:225-231`). Loop invariants
hold: `continue` only fires when `attempt < maxAttempts - 1`
(foodstuffs-mobile.js:207), so the last attempt always exits via return/throw;
line 239 (`throw lastError ?? …`) stays an unreachable safety net, as before.
Pacing still applies before retried attempts (line 191); body-cancel happens
on every error branch (lines 210, 218).

- **Message stability (caller lens):** the only observable message change is
  the intermediate retry marker `failed: 5xx` → `failed: ${status}`
  (line 211), which is never thrown (`lastError` is a dead store). Exhaustion
  and 4xx messages keep the `${status} ${statusText}` form (line 222-223).
  Repo-wide grep: no caller parses these messages; `nonRetryable` has no
  consumers outside this file. Nightly breadth runner
  (`scripts/foodstuffs-mobile-breadth.js`) uses `error.message` only for
  logging/requeue decisions — no regression.
- **429 at final attempt:** falls through `retryableStatus && attempt <
  maxAttempts-1` into the `!response.ok` branch → throws
  `failed: 429 Too Many Requests` (unchanged vs pre-commit), same 3-attempt
  budget. Correct; untested but structurally identical to the covered 500
  exhaustion test (foodstuffs-mobile.test.js:552-568).

### Findings (minor)
1. **The commit's own comment is factually wrong** — foodstuffs-mobile.js:183
   still claims "ONE owner (this client — nothing wraps mobile fetches)", yet
   `scripts/foodstuffs-mobile-breadth.js:606-649` requeues every failed page
   task up to `pageRetryRounds` rounds, with no inspection of error type. The
   commit edited this exact comment block and kept the false claim.
   Consequence: a deterministic 404 still burns walker-level retry rounds and
   re-runs the doomed request — the fail-fast only cuts the client's own 2
   wasted attempts, not the wrapper's. Natural follow-up: skip requeue when
   the error is a 4xx (e.g. honor `nonRetryable`, or attach a status code).
2. **429 clause is behaviorally a no-op; commit message overstates.** Pre-
   commit, a 429 already retried via the accidental catch path (3 attempts,
   same backoff, same final message). The new explicit `|| response.status
   === 429` (line 205) just documents it. The new test
   "retries a 429 like a transient 5xx" (test:322-341) would pass against the
   old code, so it does not discriminate the change. Honest as regression
   coverage; not new-behavior coverage.
3. **`nonRetryable = true` is also set on exhaustion-path 5xx/429** (line 225)
   — errors that *were* retried to the budget are labeled non-retryable.
   No consumer today; a future consumer keying on this flag would
   misclassify. Suggest renaming or only setting it on true 4xx.
4. **401 mid-session fails fast with no re-auth.** A server-side token
   invalidation is "deterministic" only per-token; retrying with the same
   cached token was always futile (old code retried 2× pointlessly), so
   fail-fast is correct — but a single token-refresh-once-on-401 would be the
   deeper fix. Not a regression.
5. **Retry-After ignored on 429** — fixed backoff 3s/6s (line 212-214).
   Acceptable for a guest mobile API; note only.

### Test honesty
The 404 test (test:308-320) pins the genuinely new behavior: `attempts === 1`
(would be 3 pre-commit) plus message and single-attempt propagation. Good pin.
Gaps: no 429-exhaustion test (budget cap), no assertion that a retried-then-
exhausted 5xx message still carries statusText (only the direct-500 test
covers the exhaustion form). Neither is blocking.

### Data integrity
None — adapter-only, no persistence touched.

---

## Commit 2 — 6132f03 `fix(matching): auto_gtin evidenceHash hashes normalized GTINs` (#72)

### Verdict: APPROVED

### Correctness — sound
`findGtinMatches` always grouped by `normalizeGTIN` output
(matcher.js:53-56), but hashed the raw strings — so a pair stored as
(`9412345678901`, `' 9412345678901 '`) churned whenever group order flipped
between runs (evidenceHash used `group[i]`/`group[j]` order, not canonical
order). The fix hashes the normalized identity, making the hash both stable
across raw variants and order-independent (both operands are the same
normalized string for any auto_gtin pair). The hash source now matches the
grouping identity — the lesson-learned rule ("identity from the SAME source")
applied correctly.

### Data integrity — migration is benign, verified end-to-end
Existing `app.db.product_match_pairs` rows with whitespace-variant GTINs hold
old raw-string hashes. On the first post-deploy orchestrator run:
- `provenance === 'user'` rows (all human accepts AND rejects — `rejectMatch`
  → `updateMatchReview` sets `provenance='user'`, app-db.js:241-248) are
  skipped **before** any hash comparison (orchestrator.js:52-56). The
  `rejected` tombstone can never be defeated: the only producer of
  `review_state='rejected'` is `updateMatchReview` (orchestrator.js:112),
  which always stamps `provenance='user'`. Verified by grep — no other path.
- `confirmed` + system-provenance rows take **exactly one** `updateMatchPair`
  rewrite (same `review_state='confirmed'`, new hash; app-db.js:232-239 does
  not touch `reviewer`/`reviewed_at`), then permanently hit the skip
  fast-path (orchestrator.js:58-62). One-time noise in the `inserted`
  counter; no backfill needed.
- Clean-GTIN and numeric-GTIN rows produce byte-identical hashes to the old
  formula → zero churn for the common case.

### Edge cases — all safe
- `null`/`''`/whitespace-only/non-digit/too-short GTINs never reach the hash:
  the `normalizeGTIN` gate at matcher.js:53-54 excludes them from pairing.
  The `?? String(gtin ?? '')` fallback is unreachable via `findGtinMatches`
  (defensive only, for direct export calls).
- Numeric gtin: `normalizeGTIN` does `String(gtin)` (normalize.js:8); 13-14
  digit values are < 2^53, no precision loss. Hash matches old formula.
- `??` vs `||`: differs only for falsy gtin `0` (`'0'` vs `''`) —
  unreachable, since `normalizeGTIN(0)` → `'0'` fails the length check and
  the product never pairs. Immaterial.
- Leading zeros preserved by normalizeGTIN (normalize.test.js:21), consistent
  with grouping identity.

### Test honesty
The test pins both the pre-existing grouping property and the new invariant
(whitespace-variant pair hashes equal to the clean-pair hash,
matcher.test.js:49-66). Order-independence is implied (both operands
normalize to the same string). No gaps worth blocking on.

---

## What the implementer missed (summary)
1. `#71`: breadth walker still requeues deterministic 4xx pages
   (scripts/foodstuffs-mobile-breadth.js:640-649) — client fail-fast is
   incomplete at the system level, and the "ONE owner" comment the commit
   edited is false. Recommend a follow-up ticket, not a blocker.
2. `#71`: `nonRetryable` mislabel on exhaustion-path 5xx/429.
3. `#72`: no action needed — migration consequence is one benign same-state
   rewrite; worth one line in DECISIONLOG if #72's ticket gets closed out.

## Verification performed (read-only)
- `git show` both commits; read full post-commit sources:
  foodstuffs-mobile.js (1-300), matcher.js (1-184), normalize.js (1-38),
  orchestrator.js (1-110), app-db.js (205-259), breadth walker (606-660).
- Greps: `evidence_hash|evidenceHash`, `nonRetryable|failed: 5xx`,
  `MobileFoodstuffsClient`, `'rejected'`, `pageRetryRounds` — no message
  parsers, no other evidenceHash consumers, no `rejected`+`system` path.
- Focused tests: `node --test test/matching/matcher.test.js
  test/adapters/foodstuffs-mobile.test.js` → 53 pass / 0 fail.
- No live-retailer commands, no edits, no tickets.
