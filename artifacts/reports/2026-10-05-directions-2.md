# Directions wave 2 — 2026-10-05 (evening)

Question: "identify directions to improve this tool; ticket findings; GPT-6.1 Sol for
decisions using codex CLI." Second wave of the day; baseline re-frozen at fc6cc47
after a parallel goal wave (1010) landed #248-#253 and filed #254-#265.

## Cell receipts

| Seat | Family | Route | Identity | Outcome |
|---|---|---|---|---|
| Sol decision briefs | owner-decision analysis | codex exec 0.160.0, read-only, effort high | **gpt-6.1-sol** verified from rollout file `~/.codex/sessions/2026/10/06/rollout-…01a10d69-32f2….jsonl`, thread 01a10d69-32f2-75a3-a5cf-faac2d905b99 | succeeded; briefs posted verbatim to #235 #240 #241 #243 #232 |
| Pack D | collection strategy | xai/grok-4.7 (opencode) | ses_ef296d3ccffeWlDP3iup4A5qcq, grok-4.7, 0.1142 | succeeded |
| Pack E | adapters/domain/docs contract-reality | xai/grok-4.7 (opencode) | ses_ef296cfb6ffeG9YysGUI5Ga3xB, grok-4.7, 0.126396 | succeeded |

Coordinator (ZCode GLM 5.3) verified the strong claims mechanically: E1/E2 against
mapper source + live archive rows (nw.jsonl:3 club badge memberOnly:false;
ww.jsonl:157 `$0.00 / null`); Sol's saved-search hash claim at private.js:269-270;
per-retailer yield snapshot generated from non-grocery.jsonl (370 rich / 116 thin /
11 starved).

## Dispositions

New tickets:
- #266 Foodstuffs mapper price-model normalization (E1, major)
- #267 Woolworths writes `$0.00 / null` comparatives at the source (E2, major)
- #268 uncounted per-product mapper skips (E3, minor)
- #269 saved-search uniqueness hash ignores filters (Sol brief #232 discovery, verified)
- #270 pin mapping in tests, demote docs/apis prose (E4, owner-decision on method)
- #271 per-slug collect-yield alarm vs trailing baseline (D4, major)
- #272 share one repository across the nightly import loop (D6, major)

Fold comments: #99 (append-0 is the wrong predicate → #271), #170 (per-slug
constructor reload → #272), #172 (after landing, the existing page-1 rotation IS the
depth lane; page-2 is coverage not history).

Duplicates / no-finding (not refiled): D1 → #172; D3 (roster-retirement trap) and E5
no-finding; D5 → #84/#92; D7 → #240/#232.

## Sol's recommendations (owner's to accept — posted to the tickets)

- #235 fixed public policy, labeled (flip: member-priced share of the owner's basket)
- #240 one domain-aware projection, staged activation, PER-DOMAIN publish guard
  (warns: the aggregate zero-signal guard could mask grocery vanishing while tech
  supplies signals)
- #241 collapse to one implicit local owner; KEEP a minimal local write boundary;
  app.db persists (flip: a real second-user/hosted requirement)
- #243 privatize unless an active external consumer exists (only the owner can supply
  the consumer inventory — the one missing measurement)
- #232 domain-first facets defaulting to grocery, complete saved-intent round-trip
- ORDER: #240 → #235 → #241/#243; #232 after #240.

## Coverage limits

Source/docs/log evidence only; no live collection run. D/E seats could not confirm
git revision (no shell) — baseline declared fc6cc47. The 87% singleton figure was not
remeasured. Re-audit trigger: feed a Foodstuffs threshold:1 row and a Woolworths
cupPrice:0/cupMeasure:null row through toPriceObservation + materializeDealSignals
(serves as the #266/#267 acceptance fixtures).
