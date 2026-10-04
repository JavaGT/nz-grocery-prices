# Interactive ticket wave — 2026-10-04 (user-initiated "Fix open tickets")

started_at: 2026-10-04 (ZCode session, coordinator seat GLM 5.3)
status: success — 6 tickets fixed+reviewed+closed, 1 disproved+closed, 7 commits on main

## Collection health

No new runs since the 1010 wave's adjudication. Retailers nightly stays GREEN
(run 2026-10-04-0500: ok 248 / failed 0 / empty 2, streak 10, importFailed 0).
Breadth last lines (2026-10-03T14:30Z): freshchoice exit=1 healthy:false (known
#146/#147 regime gap), newworld/paknsave idle-but-healthy (#118), warehouse +
woolworths normal. Nothing new filed — all mechanisms already tracked.

## Deferred-review reconciliation (first action per 10-04 1010 receipt)

- Re-probed `deepseek/deepseek-flash` via `opencode run`: **still
  `Model unavailable`** (provider failure). Per the ordered fallback protocol
  and the 1010 receipt's explicit instruction, NO seat substitution — the 4
  deferred hostile reviews (matching pair a4e0981+384471a, #212 c604072,
  carried second rounds d23e3a2 + 7d2e008) remain deferred pending owner
  decision or seat recovery. #208/#210/#212 stay open pending their reviews.
  **Owner action needed** if a substitute review seat is wanted.

## Implemented (coordinator seat; TDD red→green; committed; reviewed)

1. **#220** → **cf2ed73** — mitre-10 `pageSize` bounds detail *attempts*
   (counter increments before the OCC fetch; 404/unmappable spend budget,
   no-code URLs spend nothing).
2. **#221** → **895ba49** — unity-books price regex matches the React
   `$<!-- -->` form on RAW html; stripped-text fallback anchored to the
   font-bold class; first-$-in-page fallback deleted. Follow-up **8e22f9b**
   (review nit): class anchor now outranks the bare comment form.
3. **#222** → **deccb75** — HtmlGridClient constructor-level `maxPages`
   ceiling (default 50 unchanged for siblings; call-time --max-pages still
   overrides); pbtech sets 1, drops dead `pageSize: 90`.
4. **#224** → **c61130f** — runner skips the append write when zero
   observations validate. Follow-up **875e23c** (review finding): `--force`
   always completes the write (zero-valid force → 0-byte truncated snapshot)
   so the nightly import contract at retailers-nightly.js:497 holds and a
   first-ever empty run cannot ENOENT `defaultImportSlug`.
5. **#218 + #223** → **3366eb0** — shared `gtinFromDigits` (digits-only,
   8–14) in observation.js; adopted by shopify + super-liquor (were `>= 6`)
   and constructor-io; threshold verified 8–14 everywhere. estar/jsonld
   adoption of the helper left to the owning WIP session (both already
   enforce 8–14 — no behavioral drift possible). Dead never-read
   `effectiveCents` local deleted (#223).

## Adjudicated (no code change)

- **#209 closed** (comment 5974163519): claimed overwrite path unreachable —
  `updateMatchReview` sets provenance='user' (app-db.js:241-244) and
  orchestrator.js:65-68 skips all user-provenance rows before the
  version/hash guard; no auto path emits 'rejected'; behavior already pinned
  by orchestrator tests. Disproved finding.

## Independent review (native ZCode/GLM 5.3 children, fresh sessions)

- Primary hostile review of b200690..3366eb0: #220 APPROVED, #221 MINOR
  (alternate ordering), #222 APPROVED, #224 MINOR (--force ENOENT edge,
  nightly contract), #218+#223 APPROVED. Reviewer re-ran check + retailers
  glob (110/111, only the known foreign failure) and behavioral probes.
- Focused recheck of the two follow-up commits (8e22f9b, 875e23c): both
  APPROVED, prior findings fully resolved, 17/17 targeted tests, edge probes
  pass (incl. the required last-resort bare-comment-form case and the
  first-ever-empty --force write).
- Served identity: native ZCode subagents on the session's GLM 5.3 family —
  known by dispatch construction; no external session export exists for
  ZCode children, so provider/model is UNCONFIRMED-by-export per the
  verification rule.

## Verification

- `npm run check` clean. Every behavioral fix written test-first and
  confirmed red before implementation (7 red tests, incl. both follow-ups).
- Full `npm test` final: **1237 pass / 1 fail** — the single failure is
  `jsonld-superliquor.test.js` "collectProducts spends its budget… (#60)",
  the foreign WIP lane's own test: reproduced at HEAD + foreign dirty files
  in a temp worktree with none of these commits (their WIP collectProducts
  never sets retailerProductId, so buildObservation returns undefined).
- Foreign dirty files untouched; every commit staged explicit paths only.
- docs/agent/*: no updates needed — no commands, env vars, ownership, or
  verification paths changed; the foreign-WIP suite caveat in
  verification.md already covers this lane.

## Tickets

- Closed: #209 (disproved), #218, #220, #221, #222, #223, #224
- Still deferred: #208/#210/#212 (deepseek reviews, seat down), #216/#217
  (foreign WIP files — coordinate with that session), #219 (evaluate-framed)

{"schema_version":1,"run_id":"2026-10-04-interactive","attempt":1,"status":"success","failure_class":null,"started_at":"2026-10-04","finished_at":"2026-10-04","next_action":"(1) Owner decision on the deepseek review seat (down again today): substitute or keep deferring the 4 hostile reviews for #208/#210/#212 + carried second rounds. (2) Coordinate #216/#217 and the estar/jsonld gtinFromDigits adoption with the retailers WIP session (its #60 test currently fails on its own uncommitted code — missing retailerProductId). (3) Next fix pool: #201 watchlist wire-shape, #211 batch-transaction error semantics, #215 zero-valid string contract, #192/#193 scripts arg parsing.","evidence":[{"path":"artifacts/automation-receipts/2026-10-04/2026-10-04-interactive-ticket-wave.md","kind":"artifact"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/209","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/218","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/220","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/221","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/222","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/223","kind":"ticket"},{"path":"https://github.com/JavaGT/nz-grocery-prices/issues/224","kind":"ticket"}]}

---

# Addendum — deferred-review reconciliation (owner-authorized substitute seats)

Owner authorized substitute review seats ("space bunny or glm 5.3 flash").
Space Bunny probed: opencode-zen seat unavailable; **opencode-go/space-bunny-free
live** (probe ok). All 4 deferred reviews dispatched and completed 2026-10-04.

## Verdicts (all four complete)

1. **Matching pair a4e0981 (#208) + 384471a (#210)** — Space Bunny,
   opencode-go/space-bunny-free, session ses_efc07615fffeHraphXJDlkk57n, cost 0,
   outcome succeeded (verified via `opencode session export`). Both **MINOR /
   approve**: mod-10 proven correct across a 2.1M-case differential against an
   independently written reference; every fixture claim verified; orchestrator
   byte-identical; _normalizedBrand genuinely consumed, red-to-green
   reproduced, scores unchanged. **#208/#210 CLOSED.** Review report:
   artifacts/reviews/2026-10-04-spacebunny-hostile-review-a4e0981-384471a.json
   (JSONL event stream; identity fields + text extracted from it).
   Follow-ups filed: **#225** (length gate admits 9/10/11-digit non-GS1
   barcodes — 424 live products measured at auto-confirm risk), **#226**
   (matching test hygiene), **#227** (evidence-hash churn / ?? '' collision /
   MATCHING_ALGORITHM_VERSION policy).
2. **#212 c604072** — GLM 5.3 Flash (ZCode-native child; identity by dispatch
   construction, no external export — UNCONFIRMED-by-export). **MINOR /
   approve**: all criteria empirically verified (EADDRNOTAVAIL,
   invalid-port sync-throw, non-numeric port probes; entry test teeth proven
   by reproducing the pre-fix failure shape). Nit fixed: **26501c8** entry
   test waits on 'close' not 'exit'. Noted, no code: stop() cannot currently
   reject (shutdown exit-1 branch defensive); default bind now genuinely
   loopback-only. **#212 CLOSED.**
3. **d23e3a2 second round (#207 fix)** — GLM 5.3 Flash. **MINOR**: fix
   correct, tested with teeth, verified end-to-end from a hand-written jsonl
   poison origin; the "#180 last copy" sweep is NOT complete (productHistory
   raw parse, comparative uncoerced, insertSnapshot ingest crash reproduced
   in /tmp). #207 was already closed on 10-02 — findings filed as **#228**.
4. **7d2e008 second round (#199/#200 fix)** — GLM 5.3 Flash. **MINOR with one
   reproduced REGRESSION**: blocked Show-more during an in-flight append
   re-drove as a non-append load at the advanced offset, collapsing the grid
   and duplicating rows. **Fixed in c29a596** (blocked appends dropped;
   red test first: calls [0,42] + Product 0/83 assertions; dead updateParams
   deleted). Remaining findings filed as **#229** (disposed-flag evaluate +
   URL-on-error cosmetic).

## Addendum verification

- `npm run check` clean; frontend glob 88/88; full `npm test` **1238 pass /
  1 fail** (the same proven-foreign jsonld-superliquor #60 test).
- New commits this addendum: 26501c8 (test hardening), c29a596 (browse
  regression fix + dead-code deletion).

## Addendum tickets

- Closed: #208, #210, #212 (all verdict-annotated)
- Created: #225, #226, #227 (matching review follow-ups), #228 (sqlite poison
  gaps), #229 (browse disposed flag)
- Campaign total: **10 tickets closed, 5 follow-ups filed, 9 commits on main**

---

# Addendum 2 — the remaining fail fixed (owner: "fix the remaining fail")

Owner authorized adopting the foreign WIP lane's jsonld-pdp half. Root cause
of the one failing test (jsonld-superliquor.test.js "#60 budget"): the lane's
new test wired mapHtml as a bare jsonLdProductSpec with NO retailerProductId/
url — violating the family contract every real consumer (officemax,
moore-wilsons, commonsense-organics) follows; buildObservation correctly
dropped the identity-less spec (reproduced at HEAD + foreign files earlier
this wave). Production code was right; the test was wrong.

- **6f2ecb1** — lands the WIP jsonld-pdp.js attempt-budget walk (#60 pattern,
  equivalent to the reviewed mitre-10 #220 fix) + fixes the test to supply
  URL-derived identity and pin the observation through parseObservation.
- No fresh model review: the landed budget change is the identical pattern
  independently reviewed and APPROVED on #220 this same wave; behavior is
  pinned by the now-green test. Local gates mandatory and passed.
- Full suite: **1239 pass / 0 fail — first fully green run since the WIP lane
  went dirty (2026-09-17).**
- Still uncommitted (their session's, tests green): retailers/_lib/
  {estar-category,magento-graphql}.js + their two test files. verification.md
  foreign-WIP caution intentionally left in place while those remain dirty;
  the wave that lands them should trim it.
- Now unblocked for the next wave in a landed file: #217 (drop the
  product?.sku → GTIN promotion, jsonld-pdp.js:69) and the jsonld-pdp half of
  the #218 helper adoption note.
