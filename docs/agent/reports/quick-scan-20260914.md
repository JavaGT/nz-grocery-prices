# Quick-scan — 2026-09-14 (1010 wave)

Scope: hotspots touched in the last ~2 weeks (`git log --oneline`, 874eff3
back to 42947c2): matching persistence (#77/#43), server deals cache (#57),
foodstuffs breadth walker (#75/#69), rateLimitCheck clock (#52),
retailers-nightly rotation (7df3a79), plus the collection-lane evidence
that triggered this wave. Navigation docs read first (AGENTS.md,
docs/agent/*, DECISIONLOG via HANDOFF references); settled decisions not
re-litigated.

## Findings (ranked strength × leverage)

1. **Strong — fixed this wave.** `shouldPace` (retailers/_lib/http.js)
   treated the materialized default fetch as an injected test seam, so no
   campaign crawl ever paced despite the module documenting exactly the
   Shopify cross-store throttle it would cause. Evidence: nightly
   2026-09-14-0500, 151/250 first-attempt failures, all Shopify, 60/60
   healed when slowed. → #82, commit `2d7c2db`.
2. **Worth exploring — ticketed.** Cross-process gap: the nightly spawns
   per-slug child processes at concurrency 4; in-process pace chains cannot
   bound the per-IP rate, so the systemic trigger remains until the runner
   caps concurrent Shopify children. → #84 (evaluate-first).
3. **Minor — fixed inline.** Nightly health `detail` kept the first 200
   chars of a crash dump; every status code was truncated away, which is
   why the failure wave took indirect inference to triage. → #83, commit
   `d5b9a20`.
4. **Minor config — fixed inline.** The repo's `collection` label did not
   exist even though every collection-lane ticket uses the `[collection]`
   convention; `gh issue create --label collection` failed silently each
   wave. Label created. AGENTS.md gained a dated lesson: campaign pacing is
   load-bearing and silently disabled by materializing the default fetch.
   docs/agent/command-map.md nightly row updated for the platform pace
   chain and points at #84.

## What I did not look at

- The six dirty files owned by another lane (estar-category, jsonld-pdp,
  magento-graphql + tests) — read-only triage only.
- `src/matching/` and `src/server/` internals beyond their commit blurbs
  (recently reviewed under #77/#43/#57 verdicts).
- Breadth lane internals (crawler.js pacing) — separate seam, has its own
  tickets (#73, BREADTH-17).
- `src/adapters/fetch-with-retry.js` retry internals beyond confirming 429
  retry/backoff exists.
- Performance of a 500ms shared platform gap on breadth-scale crawls —
  flagged to #84 for evaluation rather than asserted here.

## Follow-ups

- #84 evaluation (next wave), #53 config-review follow-up stays scheduled
  for 2026-09-17, #82 verdict reconciliation in this wave's receipt.
