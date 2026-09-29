# quick-scan 2026-09-30 — public UI packet (read-only child, coordinator-reconciled)

Scope: public/** + test/frontend/**. Not re-reported: #183, #179 (landed), #173, #155, #163.
Wave hit its 50-minute box before ticketing — TICKETS PENDING from this report; next wave files them first (no silent starvation).

Strong (fix-framed):
1. Browse pagination unreachable — render() runs before finally clears state.loading (public/views/browse.js:59,79,85-87), so footer `if (state.loading)` (:155-157) always wins when loaded<total: 4 permanent skeleton cards, button :158-163 dead, browse never shows >42 rows. (Deals paging fixed in #162; browse equivalent broken by flag ordering.)
2. Browse search box never wired — debounced listener queries `.browse-search input` while only skeletons exist (load() :170 suspends, qs :172 null, real input rendered later :95-104, guard :173 skips, input onInput no-op :101, onSubmit never reads input :95). Typing+Enter re-runs stale state.query.
3. Watchlist gates on fields the API never sends — GET /api/watch-list is SELECT * (src/sqlite/app-db.js:114-118) over columns id/user_id/target_kind/target_id/label/created_at (migrations 001_app_auth.sql:48-56); watchlist.js reads entry.currentPrice/regularPrice (:46-48,:76-77) and gates the dialog on entry.productId (:68) — rows never show a price, can never open; parseable targetId "product:x" ignored.

Worth exploring:
4. Retailer filter is dead UI (browse.js:107-112 never populated; deep-link #browse?retailer=… filters while select shows "All retailers").
5. detail-dialog.js:308-315 shadows formatRelativeTime with a drifting local copy (no minutes bucket, no 30-day date fallback) — "412d ago" vs the shared helper's absolute date.
6. Save-percent guard drift: detail-dialog.js:58-59 renders "Save -5%" when drop truthy-negative; card branch requires dropPct>0 (card.js:108-110).

Speculative:
7. Unguarded JSON.parse of offer.promotionData in dialog legacy branch (detail-dialog.js:88, before appendChild :111) — malformed blob no-ops card click with uncaught exception.
8. settings.js:22 "Store Preferences (coming soon)" contradicts shipped /api/preferred-stores tiering (deals.js:107-109,:143-145); setPreferredStore has zero callers (public/api.js:157-159,:171).

Did not look at: sparkline math, public/style.css, most of test/frontend beyond card-truth/deals-record-low/detail-dialog-dom, api-cache/build-assets/router/row-actions/settings-view/format/index-preloads/notfound tests, server handler correctness beyond field-shape greps, blame for findings 1-2 (both reproduce on the current tree).
