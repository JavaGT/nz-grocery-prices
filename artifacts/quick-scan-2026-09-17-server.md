# Quick scan 2026-09-17 — server hotspots (packet A)

Read-only discovery child over git-log-hot files 2026-09-03..17:
`src/server/handlers/public.js`, `src/server/server.js`,
`src/adapters/foodstuffs-mobile.js` + their three test files.
Full per-finding evidence lives in the linked tickets (file:line there).

## Findings → tickets

| # | Sev | Finding | Ticket |
|---|-----|---------|--------|
| H1 | High | `#bodyCache` clear-all eviction (server.js:457); comment cites deals-cache policy retired by 741c40a | #101 |
| M2 | Med | malformed percent-encoding → 500; **implemented this wave** as 7e2a3d4 (route params + cookie values → 400, 2 focused tests) | #94 |
| M1 | Med | foodstuffs-mobile header claims caller owns pacing/retry; **comment fixed this wave** 57d0b42 | #108 |
| M3 | Med | `_freshness` envelope hand-built in 3 places + shape drift with `#projMeta` | #102 |
| M4 | Med | no injectable clock in MobileFoodstuffsClient (5 `Date.now()` sites) | #103 |
| L1 | Low | CSRF check fails open on non-StatusError (URL-parse throw swallowed) | #104 |
| L2 | Low | `getProduct` silently returns `[]` when `getMatchesForProduct` missing | #105 |
| L3 | Low | test pins `String(undefined)` token artifact | #106 |
| L4 | Low | ceremonial asserts + deliberation comments in foodstuffs-mobile.test.js | #107 |

## Verified clean (do not re-litigate)

- Hard rules hold in scope: `/api/deals` reads only materialized `deal_signals`; no analytics on the request path; no FTS5; two-DB separation intact.
- Test honesty good: public-api.test.js is real HTTP + real SQLite; deals-cache tests drive genuine concurrency; foodstuffs-mobile tests assert the `nonRetryable` flag directly.
- `clamp()` at public.js:17-20 is load-bearing and correct (node:sqlite throws on non-finite OFFSET binds — confirmed empirically).

## Not looked at

`src/app/server.js` beyond wiring (240-275); `src/app/auth.js` (async-scrypt rule unverified this scan); `handlers/private.js`; `scripts/` + `docs/` (packet B); `retailers/_lib/*`, `test/retailers/*` (foreign dirty lane #60/#61); `src/analytics.js`, `src/matching/`, `src/sqlite/deal-materialization.js`; remaining server test files in depth; `public/` frontend; `data/`.
