# Matching subsystem — FROZEN

Frozen per #242 (2026-10-05 directions wave). No new matcher defect work.

The premise is single-user and local-first: 0 stored match pairs, no serving
consumer, and the review CLI was never built. Do not extend the matcher, add
match methods, or wire a new consumer while this freeze holds.

Revive later only as GTIN-only, against the database the server opens
(`resolveProjectionPath` in `src/app/server.js`), and only when a Ledger row
renders a confirmed pair.

Fuzzy-never-confirmed stays load-bearing: fuzzy candidates remain
`review_state: 'candidate'` and are never shown as confirmed. Only
`auto_gtin`, `auto_source_id`, and `human_reviewed` are confirmed.
