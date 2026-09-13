# Automation receipt — goal-progress-open-tickets

{"schema_version":1,"run_id":"2026-09-13-1332","attempt":1,"status":"success","failure_class":"none","time_box":"completed-within-budget","started_at":"2026-09-13T12:55:00+12:00","finished_at":"2026-09-13T13:32:00+12:00","next_action":"#78 item 1 (exempt 408/425 from deterministic nonRetryable marking) remains the open owner decision; remaining open tickets are evaluate/decision-type (#55, #57, #60, #61, #68, #69, #70, #73, #76, #77, #81, PERF series) or IA-audit items (#22-#25, #27, #30).","evidence":[{"path":"artifacts/automation-receipts/2026-09-13/2026-09-13-1332-attempt-1-goal-progress-open-tickets.md","kind":"artifact"},{"path":"test/frontend/row-actions.test.js","kind":"check"},{"path":"test/frontend/settings-view.test.js","kind":"check"},{"path":"test/foodstuffs-mobile-breadth.test.js","kind":"check"},{"path":"test/adapters/foodstuffs-mobile.test.js","kind":"check"}]}

## Run identity

Run identity: `/goal` session (no scheduler job tag); run_id derived from
local NZ time of completion per the no-tag fallback rule.

## Tickets progressed (5 closed, #78 3 of 4 items landed)

- **#34 (bug)** Settings view rendered empty — `renderSettings` never called
  its own `render()`; the only sign-in surface was blank. Fixed + pinned.
  f9f4585, closed.
- **#28 (bug)** Watchlist Remove / saved-search Delete swallowed errors with
  empty `catch {}`. Failed mutations now keep the row and show an inline
  "Couldn't remove/delete — try again" (shared `showRowError`); 401s stay on
  the global sign-in flow. f9f4585, closed.
- **#29 (bug)** Unknown hash silently rewrote to #deals. New
  `views/notfound.js` names the missing page and links back; modulepreload
  list updated (caught by index-preloads pin). f9f4585, closed.
- **#26 (bug)** Sign-up form rules looser than server (username 2-50 vs
  3-30+charset, password 4 vs 8-256). Form attrs now mirror private.js
  exactly with hints before submit. f9f4585, closed.
- **#54** coverageReasons — verified already delivered by 6954576 with all
  acceptance tests present; ticket had not been closed. Closed with evidence.
- **#78** hostile-review follow-ups: item 4 (direct `nonRetryable === true`
  assertion, 0415f90), item 2 (401 drops the cached guest token so the next
  call re-authenticates, 0b2a918), item 3 (budget-stop records carried /
  EBREADTHBUDGET / failed pages as incompleteNodes instead of dropping them,
  b52f32a). Item 1 (408/425 deterministic marking) remains the open owner
  decision; ticket stays open.

## Verification

- `npm run check` clean (rc 0).
- Full suite: 1102 tests / 167 suites, 0 failures (`npm test`).
- New/extended tests: settings-view.test.js, row-actions.test.js,
  notfound.test.js (synthetic-DOM pins on the shared fake-dom harness
  extracted from detail-dialog-dom.test.js); foodstuffs-mobile.test.js
  (nonRetryable flag + 401 re-auth); foodstuffs-mobile-breadth.test.js
  (budget-stop accounting).

## Notes

- Foreign uncommitted changes in docs/agent/command-map.md,
  project-map.md, verification.md were left untouched (shared-checkout
  file safety) and excluded from every commit.
- No docs/agent/* updates required: no command, structure, ownership, env
  var, or verification-path changes; SPA view fixes and walker summary
  fields are documented in the tickets/commits themselves.
