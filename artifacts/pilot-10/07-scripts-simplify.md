# Lane 07 — codebase simplification audit of `scripts/`

**Date:** 2026-09-27 (the NZDT jump day) · **Lane owner:** read-only
**Scope:** `scripts/` · **Lens:** overbuilt / duplicated / ceremonial / dead / speculative
**Explicitly out of scope:** performance (a different lane owns it). No performance
finding appears below.

**No source file was modified.** Verification was done by reading committed code and
by running throwaway scripts under
`/private/var/folders/.../T/opencode/` and `/tmp`.

---

## HEADLINE — the NZ offset is NOT hardcoded anywhere. #113 fully landed.

`scripts/lib/nz-time-offset.js` is **correct across both 2026-27 DST boundaries**.
Exhaustive sweep found **zero** remaining hardcoded `+12`/`+13` sites. Detail in Q1.

---

## Findings, ranked by damage

### F1 — HIGH · `retailers-nightly.js:141` swallows unknown flags, **and now also swallows valid `--flag=value`**

`scripts/retailers-nightly.js:135-145` is the whole argv loop:

```
:135    if (!token.startsWith("--")) continue;
:136    const key = token.slice(2);
:141    if (!valueFlags.has(key)) continue;      // <-- silent drop
```

`key` is `token.slice(2)` with **no `=` splitting**. So the `--flag=value` spelling —
which every operator's fingers produce and which every other CLI in the repo accepts
— is not in `valueFlags` and is silently discarded. It is not in the "unknown flag"
mental model; it is a *valid* flag being ignored.

Proven, not inferred:

```
$ node scripts/retailers-nightly.js --batch=3 --dry-run
{ "runId": "2026-09-27-1111", "rotation": true, "from": 191, "rosterSize": 497, ...
$ node scripts/retailers-nightly.js --dry-run          # default batch
{ "runId": "2026-09-27-1111", "rotation": true, "from": 191, "rosterSize": 497, ...
```

Identical output. `--batch=3` had **no effect**; the run planned from cursor 191 with
the default batch, not a 3-slug window. An operator debugging a bad night with
`--batch=3 --dry-run` gets a plausible-looking plan that is not the plan that ran.

This is **broader than ticket #111**, which only reports typo'd flags
(`--min-ok-fractions`, `--catchup-dealy-s`). I did not file a duplicate issue;
the new evidence is on #111.

### F2 — MEDIUM · `--slugs ""` still reports a healthy 0-slug night (#111, second half)

Confirmed end to end.

- `:143` splits and filters: `String(value).split(",").map(trim).filter(Boolean)`
  → `""` becomes `[]`.
- `:622` `if (opts.slugs) opts.slugsOverride = opts.slugs;` — `[]` is **truthy**.
- `:625` `const rotation = !opts.slugsOverride;` → `false`. Rotation is disabled.
- `:532-539` `attempted === 0` → `okFraction = 1` → `healthy: true`, and
  `streak` is computed from prior summaries **+1**.

Run: `parseArgs(["--slugs","","--min-ok-fractions","0.9"])` →
`slugs: []`, `slugsOverride` set, `rotation` false. The nightly's own
`--slugs` typo (`--slug`, `--slugs=x`) therefore **increments the health streak
without collecting a single record**, and the #93 health gate reads green.
Note `minOkFraction` stayed `0.8` — the typo'd flag was dropped (F1), not applied.

### F3 — MEDIUM · `defaultImportSlug` duplicates the validated parse loop; zero test coverage (#110)

Still true. Two copies of the same loop, with **worse errors** in the nightly:

| | line numbers? | aggregates problems? | on bad line |
|---|---|---|---|
| `import-observations.js:60-81` | yes (`:66 \`line ${i+1}\``) | yes, collects `problems[]` then throws a count + first 5 | `line N: <msg>` |
| `retailers-nightly.js:610-616` | no | no — throws on the **first** bad line | bare `Unexpected token` |

`retailers-nightly.js:610-616` is the `#93`-critical path (it is what puts a
retailer's snapshot into the combined v2 archive) and it is the copy with the
worse diagnostics. **No test reaches it**: every one of the 12 `importSlug`
sites in `test/retailers-nightly.test.js` (`:63, :250, :294, :388, :416, :516,
:555, :573, :614`) injects the seam, so `defaultImportSlug` and
`defaultCollectSlug` (`:594-608`, the 180s SIGTERM→SIGKILL + 16s finisher
spawn) are never executed by the suite.

### F4 — MEDIUM · `main()` re-computes the planning block; dry-run outputs differ (#114)

Confirmed and quantified. The block is written out **twice**:

| | `runRetailersNightly` (`:330-341`) | `main()` (`:624-630`) |
|---|---|---|
| roster | `opts.slugsOverride ?? listRoster(...)` | identical |
| rotation | `!opts.slugsOverride` | identical |
| cursor | `readCursor(opts.stateFile)` | identical |
| plan | `planBatch(...)` → `{from, window, nextCursor}` | `planBatch(...)` → `{from, window}` — **`nextCursor` discarded** |
| dry-run return | `{runId, rotation, from, nextCursor, window, rosterSize, dryRun}` | `{runId, rotation, from, rosterSize, window}` |

Differential run on a 7-slug fake roster, cursor 0, batch 3:

```
A) runRetailersNightly(dryRun): {"runId":"…","rotation":true,"from":0,"nextCursor":3,
                                "window":["a","b","c"],"rosterSize":7,"dryRun":true}
B) main() dryRun:               {"runId":"…","rotation":true,"from":0,
                                "rosterSize":7,"window":["a","b","c"]}
lib-only fields: [ 'nextCursor', 'dryRun' ]
```

`nextCursor` and `dryRun` are the two divergent fields. **`nextCursor` is the
one that matters**: it is the value a real run writes to the state file at
`:565` and the value an operator needs to see the plan's end-of-window
position — the dry run silently omits it. The two code paths also read the
state file independently, so a cursor change between them would make the
printed plan not match the run that follows. `runRetailersNightly` already has
a `dryRun` branch at `:338`; `main()` never calls it, so that branch is dead
for the CLI entry point.

### F5 — LOW · `assertNotLiveArchive` exists in **three** copies with drifted error text

| file:line | form |
|---|---|
| `scripts/lib/breadth-helpers.js:22` | canonical, exported, imported by `import-observations.js:19`, `retailers-nightly.js:72`, `retailers/_lib/runner.js:18`, `foodstuffs-mobile-breadth.js:45`, `freshchoice-breadth.js:41` |
| `scripts/warehouse-breadth.js:39` | own exported copy, `LIVE_ARCHIVE_FALLBACK = "data/prices.jsonl"` (`:32`) |
| `scripts/woolworths-breadth.js:25` | own exported copy, `LIVE_ARCHIVE_FALLBACK = fileURLToPath(new URL("../data/prices.jsonl", import.meta.url))` (`:22`) |

**I hypothesised a CWD-dependent safety hole** — the canonical fallback is the
relative string `"data/prices.jsonl"` resolved via `resolve()`, so a run from a
different working directory would resolve the live path somewhere else and the
guard would pass. **I tested it and the hypothesis is FALSE.** Both sides of the
comparison go through the same `resolve()`, so they stay equal and the guard
fires from any CWD:

```
cwd: /Users/server/Development/nz-grocery-prices  → refused
cwd: /private/tmp                                 → refused
```

So this is **duplication, not a bug** — the woolworths copy is merely *stricter*
(module-relative, refuses regardless of CWD). What did drift is the message
text: three different strings, two of them naming different defaults
(`breadth-pilot.jsonl` vs `data/breadth-pilot-{fc,nw,tw,ww}.jsonl`). Filed as a
new issue.

### F6 — LOW · two different `nzDate` functions with the same name (#136)

`breadth-pilot-gate.js:94` exports `nzDate(stamp, offsetHours)` (offset arithmetic,
`null` on unparseable). `breadth-report.js:214` defines a private `nzDate(value)`
(`Intl` + `timeZone`, no offset arg) — and `breadth-report.js:12` **already
imports `groupRuns` from that exact module**. I diffed them on six inputs,
including both DST boundaries:

```
input                        gate        report
2026-09-26T11:59:59Z         2026-09-26  2026-09-26  same
2026-09-26T12:00:00Z         2026-09-27  2026-09-27  same
2026-09-27T12:00:00Z         2026-09-28  2026-09-28  same
2027-04-03T14:00:00Z         2027-04-04  2027-04-04  same
2026-09-27T00:00:00+13:00    2026-09-26  2026-09-26  same
2026-09-27                   2026-09-27  2026-09-27  same
```

**No drift on valid input.** #136's own text ("verified correct across the
2026-09-27 jump, duplication only — no behavioural bug today") is **accurate**.
The ticket calls it churn; it is actually a one-line import change from a module
already imported. Cheap. Left as-is; not worth a new issue.

### F7 — LOW · `capture-har.js` is reachable only from a README

Cross-referenced all 25 `scripts/*` files against `package.json`, `docs/`,
`*.md`, `scripts/`, `retailers/`, `.github/`. `scripts/capture-har.js` has
**exactly one** referrer, and it is prose:

```
README.md:437 — "scripts/capture-har.js can attach to Chrome on port 9222…"
```

No `package.json` entry, no `docs/agent/*` entry, no caller. By the lane's own
rule ("a script referenced only in a README is a finding") this is a finding.
Filed as a new issue.

### F8 — TRIVIA · #107 ceremonial assert + deliberation comments: **partially confirmed**

- `:38 assert.ok(client)` — ceremonial. A constructor that returns an object
  asserted only for truthiness. **Confirmed.**
- Deliberation comments at `:42-43`, `:57-58`, `:65` ("Actually just verify the
  constructor doesn't throw and the URL is sane", "force auth by not having a
  token", "Should be `…/prod/mobile/…`, not `…/prod//mobile/…`"). **Confirmed.**
- "a shadowed unused `calls`/`fetch` pair" — **REFUTED.** `test/adapters/foodstuffs-mobile.test.js:44-56`
  declares `calls` and `fetch` exactly once each; `client2` at `:50` and the
  `.then()` at `:59-67` both use *those* bindings. There is no shadow and nothing
  is unused. The ticket's second claim is wrong; the first is right.

### F9 — LOW · the two NZ-offset env overrides have different names

`NZ_TZ_OFFSET_H` (`retailers-nightly.js:253`) and `BREADTH_TZ_OFFSET_H`
(`breadth-pilot-gate.js:33-35`) are the same concept under two names, with two
near-identical `Number(...)` fallbacks. #113 was closed on the *hardcoding*, and
that is genuinely fixed — but the "share one constant" half of its own Fix text
was not done. Cosmetic; noted, not filed.

---

## Q1 — Exhaustive NZ-offset audit. **Answer: NO offset is still hardcoded.**

Sweep for `+1[0-4]` / `NZST` / `NZDT` / `Pacific/Auckland` / `getTimezoneOffset` /
`utcOffset` / `nz-time-offset` / `3_600_000` / `3600 * 1000` / `TZ=` / `-1200`
across every `*.js` and `*.sh` under `scripts/`. Every hit is either the shared
helper, a comment, or correct delegation:

| site | form |
|---|---|
| `scripts/lib/nz-time-offset.js:11`, `:21` | the single source, `timeZone: "Pacific/Auckland"` + `formatToParts` |
| `scripts/retailers-nightly.js:73`, `:253` | `import` + `nzOffsetHours(now)` |
| `scripts/breadth-pilot-gate.js:24`, `:32-35` | `import` + `nzOffsetHours(at)` |
| `scripts/breadth-report.js:208`, `:216` | pure `Intl` formatting, **no offset constant** |
| `scripts/retailers-nightly.js:254`, `breadth-pilot-gate.js:100` | `off * 3600 * 1000` — multiplies the *derived* value |

`scripts/*.sh` — **zero** timezone or offset references at all.

### The helper was actually executed across the boundary

```
Node v26.7.0   ICU timeZone: Pacific/Auckland

 12 | NZST midwinter 2026-07-15T12:00:00Z
 13 | NZDT mid-summer 2026-12-15T00:00:00Z
 12 | 2026-09-26T13:59:59Z  -> NZ wall 2026-09-27 01:59    (pre-jump, +12)  ✓
 13 | 2026-09-26T14:00:00Z  -> NZ wall 2026-09-27 03:00    (post-jump, +13) ✓
 13 | 2027-04-03T13:59:59Z  -> NZ wall 2027-04-04 02:59    (pre-end, +13)   ✓
 12 | 2027-04-03T14:00:00Z  -> NZ wall 2027-04-04 02:00    (post-end, +12)  ✓
 12 | NZST 2027-06-01, 2026-09-01                            ✓
 13 | no-arg (now) / Date object                             ✓
 12 | explicit-offset string "2026-09-26T23:30:00+13:00"     ✓ (parses, no throw)
```

The two DST transition instants are exactly 1s apart and the helper flips 12→13
and 13→12 across them. **The helper is correct.** It also accepts `Date`, epoch ms
and ISO strings as the header claims, and round-trips an explicit `+13:00` string.

**Correction to the lane brief.** It asked for "+13 for a winter instant and +14
for a summer instant". That is off by one — NZ is **UTC+12 (NZST) winter /
UTC+13 (NZDT) summer**, as `nz-time-offset.js:3` and `breadth-pilot-gate.js:18`
both state. The helper returns exactly that. A `+14` would be Chatham Islands.

**And the original bug window is genuinely closed.** #113's specific failure was a
manual run between 00:00–00:59 NZDT stamping the *previous* date. `runIdFor` on
that exact window:

```
2026-09-26T11:30:00Z -> runId 2026-09-26-2330   (pre-jump NZST, 23:30 on the 26th)
2026-09-26T12:30:00Z -> runId 2026-09-27-0030   (post-jump NZDT, 00:30 on the 27th)
2026-09-27T12:00:00Z -> runId 2026-09-28-0100
```

The 00:30 NZDT run stamps **2026-09-27**, not the 26th. Under the old hardcoded
+12 it would have stamped 2026-09-26-0030. **#113 is genuinely landed and closed
correctly.** Nothing will mis-stamp tonight.

---

## Ticket verdicts (each checked against committed code, not the ticket text)

| # | State | Verdict |
|---|---|---|
| **#136** | OPEN | **Still true, as written.** `breadth-report.js:214-221` has its own `nzDate`. Ticket's own claim that it is "DST-safe, duplication only" is **correct** — I diffed both copies on 6 inputs, zero divergence. But the fix is smaller than the ticket implies: `groupRuns` is already imported from that module at `:12`, so it is a one-line import. |
| **#111** | OPEN | **Both halves confirmed, first half understated.** `continue` at `:141` confirmed. I found the bug is broader: `--batch=3` / `--slugs=` (valid flags, `=` form) are *also* silently dropped — proven by identical `--dry-run` output. `--slugs ""` → `[]` → truthy → `slugsOverride` → rotation off → `okFraction = 1` → `healthy: true` and `streak + 1` confirmed. |
| **#110** | OPEN | **Confirmed.** `retailers-nightly.js:610-616` vs `import-observations.js:60-81`; first drops line numbers and problem aggregation. All 9+ `importSlug` sites in the test inject the seam, so neither `defaultImportSlug` nor `defaultCollectSlug` is ever executed by the suite. |
| **#114** | OPEN | **Confirmed and quantified.** Two divergent fields (`nextCursor`, `dryRun`). `nextCursor` is the meaningful one — it is the state written at `:565` and the plan end-position, absent from the CLI's dry run. |
| **#107** | OPEN | **Partially confirmed, partially refuted.** Ceremonial `assert.ok(client)` at `:38` and the deliberation comments at `:42-43`/`:57-58`/`:65` are real. The claimed "shadowed unused `calls`/`fetch` pair" is **wrong** — declared once, both used. |
| **#113** | CLOSED | **Correctly closed.** Verified empirically, both boundaries, plus the exact 00:00–00:59 window the ticket described. See Q1. |

---

## Not filed, and why

- F1 (the `--flag=value` drop) — **not a new issue.** It is the same root cause and
  the same fix as #111; a second ticket would be the duplication this lane exists
  to remove. Evidence added to #111.
- F6, F8 — existing tickets, comments added.
- F9 — cosmetic; recorded here, not worth a ticket.

## Risks / assumptions

- `git status` shows 6 pre-existing modified files under `retailers/_lib/` and
  `test/retailers/` that are **not mine** — I did not touch them and did not
  inspect their diffs.
- Differential runs used fake rosters in a temp dir and the injected seams; no
  retailer API was called and `data/prices.jsonl` was not written. `npm run
  check` / `npm test` were not run — this is a read-only audit lane and no source
  changed.
