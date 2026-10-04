# Directions wave — 2026-10-05

Question: "identify directions to improve this tool; ticket findings." Direction-level
sweep (feature/product/data/subsystem), deliberately NOT another defect wave — 150
tickets were already open from pilot/quick-scan/config-review waves.

## Cell receipts

| Pack | Family | Requested route | Session | Served (session export) | Cost | Outcome |
|---|---|---|---|---|---|---|
| A — UI vs product identity | ui-information-architecture + ui-craft | xai/grok-4.7 (opencode run) | ses_ef962d45effeAxpJlEiubzernq | xai / grok-4.7 | 0.227378 | succeeded |
| B — data/serving reality | contract-reality | xai/grok-4.7 (opencode run) | ses_ef962d024ffeesYHw78bErwQiQ | xai / grok-4.7 | 0.11492 | succeeded |
| C — subtraction candidates | audit-code-simplification | xai/grok-4.7 (opencode run) | ses_ef962cff0ffe4tzZkKNqiFTUC7 | xai / grok-4.7 | 0.126252 | succeeded |

Workers were mechanically read-only (no project opencode permission config; external
skill-method reads auto-rejected, inlined fallback question sets used). Coordinator
(ZCode, GLM 5.3) ran the challenge round with shell access: B3 measured directly
against prices-breadth.db (woolworths 18,044/0, foodstuffs 15,646/15,646, freshchoice
3,559/0, warehouse 1,099/0 images; deal_signals 11,645), B4 regex tested
(`jb-hifi:40422079168713` → false), B2 gate math re-derived (union tail 2026-09-26 vs
lane tails 2026-10-03, freshWithinDays 7, no build-db caller in any nightly/ops path),
C2/C4/C5/C6 caller-absence greps re-run. No claim disproved; A-10 (trend guard) held as
a no-finding.

## Claim → ticket map

| Claim | Ticket | One line |
|---|---|---|
| A-1 | #230 | Ledger is not the app's face — all listings are image-card grids |
| A-2 | #231 | Basket mode unimplemented (contract: mode ON the Ledger) |
| A-3 | #232 | No domain facet; saved searches cannot re-bind facets |
| A-4 | #233 | Palette/type contract unimplemented (no dark, no mono, flagged=stale amber) |
| A-5 | #234 | Watchlist rows are account labels, no evidence join |
| A-6 | #235 | OWNER: stated entitlement for pay price (public hardcoded) |
| B1 | #236 | Agent docs claim breadth wiring is undone — it landed |
| B2(+B6) | #237 | Serving projection never rebuilt; documented union input past freshness gate |
| B3 | #238 | bestImage drops named-key images — 0/22,702 non-Foodstuffs images |
| B4 | #239 | PRODUCT_ID_RE rejects hyphenated slugs (tech detail/history 400) |
| B5 | #240 | OWNER: tech domain serve = replace not facet; 3 load-bearing gaps |
| C1 | #241 | OWNER: collapse multi-user auth shell for single-user local-first |
| C2 | #242 | Freeze matching subsystem (no serving consumer, 0 pairs) |
| C3 | #243 | OWNER: published package surface, no in-repo consumer |
| C4 | #244 | new_product_notices: full feature, no writer |
| C5 | #245 | Freeze snapshot channel + CLI deal feed (writers retired, reader uncalled) |
| C6 | #246 | Delete orphaned one-shots (purge-breadth-archive, breadth-passes.sh) |

Duplicates folded, not refiled: A-7 → #183/#150; A-8 → #154/#155; A-9 → #157;
A-10 no-finding (trend guard present); capture-har → #156. Verified non-duplicates:
#80, #151, #166, #169, #172, #173-#178 family, #194, #201, #202, #215, #225-#227.

## Coverage limits

Source/docs only; no rendered UI, no runtime server, no rebuild timing. DB state was
read-only-queried once by the coordinator (image counts, signal count). The owner's
live shell env (PRICES_DB) was not inspectable — unset in the coordinator's shell.
Full pack reports and frozen baseline: data/audit-waves/2026-10-05-directions/
(gitignored; essential evidence is inlined in each ticket).

## Re-audit triggers

- After a scheduled projection publish exists: `_meta.built_at` vs max lane
  `observedAt`; signals non-zero; docs claim alignment (B1/B2).
- After a Ledger route exists: per-row verdict/count/span/claim/unit price; Basket is
  a mode on it, not a nav item (A-1/A-2).
- After the C1/C3/B5/A-6 owner decisions: re-scope the dependent tickets rather than
  re-auditing.
