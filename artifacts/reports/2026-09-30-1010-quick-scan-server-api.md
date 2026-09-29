# quick-scan 2026-09-30 — server/api packet (read-only child, coordinator-reconciled)

Scope: src/server/** , src/analytics.js, src/sqlite/deal-materialization.js, src/app/projection-reader.js + tests.
Excluded from re-reporting: #162/#163/#165/#168/#180/#182/#183/#184/#174/#173/#155 (already ticketed or landed).
F7 (parity-test mirror restates rather than derives) NOT re-filed — duplicate of #141's structural half.

1. STRONG × high — Rebuild path still raw-JSON.parse's the poisoned columns #180 fixed on the read path. src/sqlite/deal-materialization.js:141,147; proof surface test/server/listing-evidence.test.js:159-163. → **#187 (fix)**
2. STRONG × medium — Claim-admissibility gate in three drifted copies (analytics.js:291-295 admits zero-save; deal-materialization.js:215-221 requires >0; test mirror 140-146). → **#188 (evaluate)**
3. worth-exploring × medium — sanitizeComparative guards only listing; getProduct :511 / getProductHistory :566,:605 serve raw garbage comparative. → **#189A**
4. worth-exploring × medium — date columns still RangeError→500 (public.js:221-222,:324,:330-331,:513,:567,:105-106); #180 invariant enforced for JSON columns only. → **#189B**
5. worth-exploring × low — deal-signal envelope written twice (shapeSignal public.js:113-123 vs inline :766-781) despite the :743-744 no-drift comment. → **#191**
6. speculative × low — annotateListing loads every offer_revisions row per page product (public.js:263-269). → **#190**
7. (duplicate, not filed) — parity-test mirror honesty → #141.

Did not look at: src/server/server.js routing internals, handlers/private.js, src/app/auth.js, feed/auth/security/handler-sql-audit tests, projection repository/rebuild pipeline beyond deal-materialization.js, schema migration content, adapters, retailers/, scripts/, matching/, public/ SPA, archive layers.
