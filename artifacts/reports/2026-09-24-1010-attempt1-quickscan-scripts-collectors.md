# Quick-scan report — scripts/ NZ-date sweep + 429-window honesty (+ foreign-WIP friction read)
Repo: /Users/server/Development/nz-grocery-prices · 2026-09-24 · READ-ONLY packet (coordinator-persisted from the child's returned report; the read-only Explore session could not write files).

## Area 1 — NZ-date / NZ-offset derivation sweep (scripts/)

**Verdict: NZDT-ready.** No hardcoded +12/+13, no toLocaleString, no offset computed at module load anywhere in scripts/. Every stamp site derives the offset from the instant being stamped. Nothing mis-stamps across the 2026-09-27 (+12→+13) jump.

| Site | Pattern | NZDT-safe? |
|---|---|---|
| scripts/lib/nz-time-offset.js:7-26 | Canonical helper: Intl Pacific/Auckland formatToParts on the passed instant | Yes |
| scripts/retailers-nightly.js:253-258 (runIdFor) | nzOffsetHours(now) per call; NZ_TZ_OFFSET_H env override | Yes |
| scripts/breadth-pilot-gate.js:32-36 (nzOffsetFor) + :94-101 (nzDate) | Per-stamp nzOffsetHours(stamp); BREADTH_TZ_OFFSET_H override; offset derived only after stamp validates | Yes |
| scripts/breadth-report.js:207-212 (formatDate), :214-221 (nzDate) | Own Intl en-NZ / en-CA Pacific/Auckland, per-call instant | Yes (NZDT-safe) but duplicates helper — ticket #136 |
| breadth-report.js:201 | Intl.NumberFormat — number formatting | n/a |
| archive-daily-local.sh:72,79,91; breadth-passes.sh:62; breadth-pilot-nightly.sh:53,108 | date -u UTC stamps only | n/a |
| retailers-nightly.js:364,456,481,484,513 et al.; capture-har.js; breadth scripts | new Date(...).toISOString() — true-UTC wall stamps | n/a |

#136 scope verification: still matches — breadth-report.js:214-221 and :205-212 hand-roll Intl Pacific/Auckland with no import of nz-time-offset.js; dedup-only, already NZDT-correct.

Findings:
- F-NZ-1 (LOW, doc drift): breadth-pilot-gate.js:12 — header comment still says "A 'night' is the NZST calendar date"; since #113 a night is the per-stamp NZST-or-NZDT calendar date. Comment contradicts code (code at :32-36/:99 is correct).

No-finding lines: no hardcoded offsets in scripts/ (grep hits for +12/+13 are comments/doc defaults only); shell lanes are UTC-only; scripts/lib/breadth-helpers.js and store-archive-loop.js contain no NZ date derivation.

## Area 2 — 429-window accounting honesty (scripts/retailers-nightly.js)

**Verdict: honest.** Counters are computed from real outcomes; still-429 slugs surface as failures.

- window429.slugs populated only from an actual attempt's verdict (retailers-nightly.js:369-374); verdicts come from classifyCollect parsing the child's real exit code/stdout (:236-246).
- healedByAttempt (:442-448) reads the FINAL result per slug from the results map (overwritten on every attempt at :367) and counts it only when that final attempt actually finished ok/empty; the key is that attempt's real number. "Healed" necessarily means a later attempt really ran and succeeded.
- still429 (:449-452) catches slugs whose FINAL attempt is still 429 — including never-retried slugs (--catchup 0, --catchup-max cap at :411). Those slugs also land in tallies.failed (:489-496), are excluded from import (:476), and push okFraction down so healthy fails below minOkFraction (:500). A still-429 slug cannot silently vanish; whether it alone flips the night verdict depends on minOkFraction (by design: up to ~20% failures at 0.8/250 still "healthy").
- Cross-check vs last night's log (data/logs/nz-grocery-retailers.health.jsonl): slugsHit 40, healedByAttempt {2:27, 3:13} sums to 40, still429 0 — internally consistent.
- Test coverage: test/retailers-nightly.test.js:78-165 covers escalation attempt sequences, healedByAttempt {3:1}, still429 1, catchup-0 and catchup429Max-0 emission, no-line-on-clean-night — through the sanctioned injectable collectSlug seam. Not mock-only logic.

Findings (both LOW, ticket-only):
- F-429-1 (LOW): is429 = /\b429\b/.test(error + detail) (retailers-nightly.js:334) classifies on the flattened stdout error tail (:351-359). Any standalone "429" token in a crash dump (stack frame file.js:429:12, URL segment, product id) false-positives the slug into the 429 escalation lane: inflated slugsHit and wasted cooldown minutes. No data-loss risk.
- F-429-2 (LOW): "healed" includes outcome empty (:428-429, :445-446) — a 429 that stopped but returned zero valid observations (possible soft block serving 200+challenge) counts as healed, so heal-rate data can overstate genuine healing (#92 window-duration experiment caveat). Night verdict unaffected.

## Area 3 — foreign-WIP friction (READ-ONLY; ALL blocked-by-foreign-WIP, report only)

- F-WIP-1 (MED): getStore() byte-identical in all three of retailers/_lib/estar-category.js:146-154, jsonld-pdp.js:109-117, magento-graphql.js:96-104; constructor validation + scope/timeout/retry/fetch-seam wiring repeated 3x with real drift (estar defaults UA to BROWSER_UA at estar-category.js:137; jsonld emits "user-agent": options.userAgent ?? undefined at jsonld-pdp.js:100; magento filters undefined header values at magento-graphql.js:86).
- F-WIP-2 (MED): mid-walk fetch-failure semantics diverge across the three collectProducts: estar throws on paginated-page error (estar-category.js:187, page-1-only skip); magento logs-and-breaks (magento-graphql.js:176-179 — transient 429/503 mid-category silently truncates the category, run exits green/partial); jsonld logs-and-continues per PDP (jsonld-pdp.js:167-170).
- F-WIP-3 (LOW): jsonld-pdp.js listProductUrls has no per-shard error path — a failing sitemap-shard fetch (jsonld-pdp.js:137) kills the whole collect while the PDP loop below catches per-URL.
- F-WIP-4 (LOW): GTIN sanitation duplicated with identical bounds in estar-category.js:103-113 and jsonld-pdp.js:69-75 — candidate shared helper.
- F-WIP-5 (LOW): test coupling/duplication: test/retailers/jsonld-superliquor.test.js:4 imports a concrete retailer's mapHit into the generic adapter test; "#61 first-valid-wins" scenario shape duplicated near-verbatim across test/retailers/estar-category.test.js:143-170 and magento-graphql.test.js:138-170.

## What I did not look at
- src/, retailers/ adapters other than the three named _lib files (plus super-liquor/index.js import surface), retailers/*/<slug>/ dirs, ops/, tools/, public/, docs beyond AGENTS.md.
- Scripts hit only by the NZ-pattern grep (grocery-prices.js, import-observations.js, matching-cli.js, compact-archive.js, purge-breadth-archive.js, migrate-v1-archive.js, repair-archive.js, breadth-helpers.js, store-archive-loop.js, crawler.js bodies) — only stamp sites were line-read.
- Live network behavior, actual collector runs, breadth health log beyond the 429-window lines; test/breadth-report.test.js and test/nz-time-offset.test.js bodies; tracker state beyond #136 scope confirmation.
