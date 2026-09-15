# Automation receipt — 2026-09-16-1010 (attempt 1) — nz-grocery-prices

Run identity: run_id `2026-09-16-1010`, attempt 1 — derived per
docs/agent/automation-receipts.md (job tag `nz-grocery-prices-1010`, NZ date
2026-09-16); no prior attempt for this slot today. Scheduler does not inject
these fields. Wave: collection-health check, then bounded improvement pass
(quick-scan + config-review subset). Foreign dirty files observed at start
(estar-category/jsonld-pdp/magento-graphql + their tests) — untouched.

## Collection health (checked first): HEALTHY — one correlated-cluster ticket filed (#92)

- Non-grocery rotation `2026-09-16-0500` (data/logs/nz-grocery-retailers.health.jsonl):
  250 attempted, 237 ok, okFraction **0.948 ≥ 0.8**, healthy:true, streak 2,
  appended 10,620, importFailed 0 — #84's lane split keeps improving over
  yesterday's 0.88.
- Grocery breadth 03:30 lanes (data/logs/nz-grocery-breadth.health.jsonl, run
  2026-09-15T15:30Z): all five lanes exit 0, healthy:true — woolworths 17,246
  unique products, warehouse 1,036; paknsave/newworld/freshchoice were
  straggler-refresh nights (discovery skipped; freshchoice 0 products is the
  documented non-discovery-night behavior). `nz-grocery-breadth.log`: "done
  overall=0", newworld streak 4/3 with 2026-09-16 healthy.
- Residual finding, ticketed as **#92** (evaluate): the 13 failed slugs are
  one correlated cluster — all consecutive-alphabetical Shopify stores
  (glowing-sky → health-2000), identical `429` on `/products.json` at
  `retailers/_lib/http.js:64`, each failed twice (initial + 300s catch-up,
  `healed:0`). A burst-triggered 429 window survives #82/#84 pacing; live-night
  verification needed for any pacing fix, so evaluation-only ticket.

## Improvement pass (admitted: quick-scan + config-review; both complete)

- **#87 — claimed, fixed, reviewed, closed.** Commits 3764f4d (canonical-order
  evidence hashing + reversed-order test) and 470aeb5 (review reconciliation).
  Focused check: `node --test test/matching/*.test.js` 80 pass; `npm run check`
  rc=0. Hostile review (deepseek-v4.1-flash direct, 1 round): verdict
  **FIX-FIRST** → reconciled in 470aeb5: accepted test-honesty fix (fixture now
  carries distinct per-product values; proven old code fails it) and comment
  scope correction (churn was fuzzy-candidates-only; gtin/sourceId hashes were
  already group-key-symmetric); rejected equal/undefined-id swap nit (matches
  canonicalPair's own discipline, latent-only). Reviewer confirmed byte-layout
  parity, so already-canonical pairs keep stored hashes.
- **quick-scan — complete** (child ses_f58eb2493ffeatnbg16ZchOSww, luna route,
  read-only; report: artifacts/reviews/2026-09-16-1010-quick-scan.md).
  5 findings, each coordinator-verified then ticketed individually:
  #93 nightly health gate ignores importFailed (Strong); #94 malformed
  percent-encoding → 500 not 4xx; #95 production import boundary mock-only
  (evaluate); #96 PLANS.md/README contradict shipped deal materialization +
  retired LaunchDaemon; #97 retailer-client plumbing duplication (evaluate,
  cross-links #73/#85).
- **config-review — complete.** Session-mining: opencode2 API retains only the
  current window (1 session for this repo), so cross-wave continuity lives in
  receipts. Finding: prior-wave next_action tickets starve (#85 deferred ≥3
  receipts silently). Ticketed as #98 (evaluate: verify the rule stops it on
  the 2026-09-17 wave) with the fix applied directly:
  docs/agent/automation-receipts.md now requires claim-or-re-defer-with-reason
  for every carried next_action item. #87 was executed under the rule this
  wave; #85 is re-deferred below with an explicit reason (first exercise of
  the rule).
- Deferred with reason: **#85** (ikea paced-seam port) — needs a live-verified
  collector change; this wave's implementation budget went to #87 + review
  reconciliation within the child/time caps. Spec remains in the ticket.

## Playbook ledger

- quick-scan: complete (5 findings → 5 tickets).
- config-review: complete (1 finding → #98 + applied doc rule + follow-up checkpoint).
- Deferred playbooks: none — both admitted playbooks fit the profile; no others named for admission.

{"schema_version":1,"run_id":"2026-09-16-1010","attempt":1,"status":"success","failure_class":"none","time_box":"completed-within-budget","started_at":"2026-09-15T21:55:43Z","finished_at":"2026-09-15T22:39:30Z","next_action":"2026-09-17 wave: disposition #85 (claim, or re-defer with reason) per the new next_action rule in docs/agent/automation-receipts.md (#98); verify #92's 429 cluster against the 2026-09-17 05:00 health line; pick up Strong tickets #93/#94 if admitted","evidence":[{"path":"data/logs/nz-grocery-retailers.health.jsonl","kind":"check"},{"path":"data/logs/nz-grocery-breadth.health.jsonl","kind":"check"},{"path":"artifacts/reviews/2026-09-16-1010-quick-scan.md","kind":"artifact"},{"path":"docs/agent/automation-receipts.md","kind":"artifact"},{"path":"artifacts/automation-receipts/2026-09-16/2026-09-16-1010-attempt-1-nz-grocery-prices-1010.md","kind":"artifact"}]}
