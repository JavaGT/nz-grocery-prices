# Hostile review — `b0d55d1` (#93): nightly health gate must fail on snapshot import failures

- Repo: `/Users/server/Development/nz-grocery-prices`; commit `b0d55d1`
  "fix(collection): nightly health gate fails the night on snapshot import
  failures (#93)".
- Scope: `scripts/retailers-nightly.js` (health predicate + evidence loop),
  `test/retailers-nightly.test.js` (new import-failure case).
- Mode: **read-only**. The only file created is this report. No repo file
  modified/staged/committed; `npm test` not run; the six foreign-dirty files
  under `retailers/_lib/` and `test/retailers/` were not touched.
- Checks run:
  - `node --test test/retailers-nightly.test.js` → **14 pass / 0 fail**.
  - Old-predicate mutant: `git clone --shared … /tmp/…/rv93`,
    `git checkout b0d55d1^`, copy the committed test in, run it → **FAIL**
    on `import failure must fail the night` (non-vacuous).
  - Two read-only probes in `/tmp` against the committed module (streak
    semantics, importer-resolves-0).

## Verdicts

| Lens | Verdict | One-line evidence |
| --- | --- | --- |
| Ticket #93 acceptance | **PASS** | `healthy = okFraction >= opts.minOkFraction && importFailed === 0` (`scripts/retailers-nightly.js:417`); CLI returns `summary.healthy ? 0 : 1` (`:523`); run-log `overall=${healthy ? 0 : 1}` (`:447`). |
| Test honesty | **PASS** (one weak assertion) | New test fails on the pre-fix predicate (proven mutant run) — non-vacuous; but `streak === 0` (`test/retailers-nightly.test.js:157`) only holds because the health log is empty, so it does not exercise the "must not advance the streak" clause with a prior streak. |
| Streak/exit consistency | **MINOR** | Exit code and `overall=` agree with `healthy`; the emitted `summary.streak` disagrees on the newly-reachable unhealthy-import path — probe: healthy run (streak 1) then import-failing run reports `streak: 1` while `streakFromSummaries()` over the written lines is `0` (`:422`). |
| `importFailed` completeness | **MINOR** (latent) | A rejected import throws → counted (`:399-403`). An importer that *resolves 0* is not a failure (probe: `healthy=true, importFailed=0`); unreachable for real `ok` snapshots (`retailers/_lib/runner.js:97-107` writes ≥1 record whenever exit 0) so it is defensive-only. |
| Docs | **FAIL** | The changed file's own docstring still defines health as collect-fraction only (`scripts/retailers-nightly.js:25-27`), as does `docs/agent/command-map.md:82`; neither updated in the commit. |

No BLOCK: the intended fix works on the real path and no passing behavior
regresses.

---

## 1. What the commit changes

```
scripts/retailers-nightly.js:417
-  const healthy = okFraction >= opts.minOkFraction;
+  const healthy = okFraction >= opts.minOkFraction && importFailed === 0;
```

`importFailed` is incremented only when the injected/real `importSlug`
rejects (`:399-403`), and the import loop runs for every attempted slug whose
collect verdict is `ok` or `empty` (`:391-393`). The summary already carried
`importFailed` and the health log already carried per-slug `phase:"import"`
lines with the error (`:398,401`); this commit only folds the flag into the
verdict — a minimal, correct-shaped fix.

## 2. Acceptance verification

- **Not healthy on a rejected import, perfect collect.** `okFraction` is 1
  and `importFailed` is 1 → `healthy=false`. The committed test asserts
  exactly this (`test/retailers-nightly.test.js:153-156`) and passes.
- **Streak does not advance.** Functionally satisfied: `streak =
  streakFromSummaries(prior) + (healthy ? 1 : 0)` (`:422`) adds 0, and the
  next run's `streakFromSummaries` breaks at the unhealthy summary (`:239-253`).
  The *field* is wrong (see §4).
- **LaunchAgent exit nonzero.** `main()` returns `summary.healthy ? 0 : 1`
  (`:523`) and assigns `process.exitCode` (`:530`). The plist runs
  `node scripts/retailers-nightly.js` directly (`ops/nz.grocery-prices.retailers.agent.plist.template:8-11`),
  so launchd sees the nonzero status. The run-log token
  `overall=1` (`:447`, asserted at `test/retailers-nightly.test.js:160`) is a
  1:1 proxy for that exit code.
- **Existing all-ok behavior unchanged.** The success paths in the lane test
  (`:114`), rotation/streak test (`:366`) and catch-up-heal test (`:428`) all
  still assert `healthy=true` and pass; the full file is 14/14.

## 3. Is the new test actually asserting the regression?

Yes. The pre-fix predicate ignores `importFailed`, so with `okFraction === 1`
the old code computes `healthy=true` and the assertion
`assert.equal(summary.healthy, false, …)` fails. Proven by the mutant run:

```
✖ summary health fails the night when a snapshot import throws, even with a perfect collect
  AssertionError [ERR_ASSERTION]: import failure must fail the night, not just collection outcomes
ℹ fail 1
```

The old code would also fail the `streak === 0` line (it would report 1), so
the test discriminates the fix on both clauses. Non-vacuous. ✅

Two coverage weakenesses (not blockers):

- `assert.equal(summary.streak, 0)` is true for the wrong reason: the fresh
  temp health log has no prior summaries, so `prior = 0`. It would pass even
  if the code kept `prior + 0` (which it does, §4). A test that seeds a prior
  healthy summary and asserts the post-run streak is the real non-advance
  proof.
- The test matches the run-log token `done overall=1` rather than the process
  exit code. `main()` is not exported, so this is the practical seam, and the
  token is derived from the same `healthy` boolean; noted for completeness.

## 4. Streak/exit disagreement (MINOR, pre-existing, newly reachable)

`streakFromSummaries` counts consecutive healthy summaries backward from the
newest (`:239-253`). After this run appends its own summary, an unhealthy run
is the newest line and the correct count is **0**. The code approximates the
post-append count as `prior + (healthy ? 1 : 0)` (`:422`), which is correct for
healthy runs but returns the *prior* streak for unhealthy ones. Before this
commit the only way to be unhealthy was a sub-floor collect fraction, so the
bug was latent; `b0d55d1` makes it reachable on every rejected import.

Read-only probe (two runs sharing one health log, second import throws):

```
PROBE1 run1.healthy= true  run1.streak= 1
PROBE1 run2.healthy= false run2.streak= 1
PROBE1 run2.importFailed= 1
PROBE1 true streak-from-summary-lines (after run2) = 0 | summary line streak field = 1 | summary line healthy = false
```

So `/done overall=1 streak=5/3` can be logged on a five-night healthy streak's
first import-failing night. The counter does not advance (acceptance met) and
the next run recomputes 0, so the blast radius is the machine-readable
`summary.streak` field and the misleading run-log suffix — not the exit code.
Fix: report `streakFromSummaries([...priorSummaries, newSummaryLine])`, i.e.
force the field to 0 when `!healthy`; and strengthen the test with a seeded
prior healthy summary.

## 5. Can `importFailed` miss failures?

- **Thrown import → counted** (`:399-403`): covers JSON parse errors (torn
  snapshot), missing snapshot file (ENOENT), append validation `TypeError`
  (`src/repository.js:19-31`), and a torn tail on the combined archive
  (`src/repository.js:576-580`). These are the real "rejected import" modes.
- **Importer resolves 0 → NOT counted** (`:396-398`; `defaultImportSlug`
  returns `0` for an empty file at `:496`). Probe with a perfect collect and
  `importSlug: async () => 0`:

  ```
  PROBE2 (import resolved 0, no throw) healthy= true importFailed= 0 appended= 0
  ```

  This is **not live**: `retailers/_lib/runner.js:97-107` sets `exitCode=1`
  whenever `valid.length === 0`, so a `ok` verdict (exit 0) always implies a
  snapshot with ≥1 record, and `append` then returns ≥1 unless every record
  dedupes (expected, not loss). `empty` verdicts legitimately import nothing.
  It remains a defensive gap: the health gate trusts the *absence of a throw*
  as success rather than asserting `appended > 0` for `ok` slugs. Worth
  considering a follow-up (`ok` slug → `slugAppended === 0` should fail), but
  it is outside #93's acceptance.
- **Non-ok/empty outcomes skipped before import** (`:391-393`): timeout and
  failed collects never import, by design — their `--force` write may be a
  stale/torn snapshot. A night where those dominate is already caught by the
  `okFraction` floor, so skipping does not create a green-night hole.
- **Catch-up healing**: `unhealthy` is computed from the post-collect
  `results` (`:366-369`) and the import loop re-reads the same map after
  retries (`:391-393`), so a healed slug imports and a still-failed slug
  cannot re-enter the import path. No disagreement with the predicate.

## 6. Docs drift (the one must-fix)

The commit updated neither description of the health rule:

- `scripts/retailers-nightly.js:25-27` — "A run is healthy when at least
  --min-ok-fraction (default 0.8) of the attempted slugs collected >= 1 valid
  observation." Now false as a definition: a night can clear 0.8 and still be
  unhealthy.
- `docs/agent/command-map.md:82` — "a run is healthy when >= 80% of slugs
  collect (`--min-ok-fraction`)." Same staleness in the operator-facing
  command map.

Both should add the `importFailed === 0` conjunct (the file's inline comment
at `:414-416` already states it correctly). This is the repo's own maintenance
rule (`AGENTS.md` default workflow step 6; `docs/agent/maintenance.md`).

## 7. Evidence commands (read-only)

- `git show b0d55d1` / `git show --stat` — 2 files, +39/-1.
- `node --test test/retailers-nightly.test.js` → 14 pass / 0 fail.
- `git clone --shared … /tmp/…/rv93 && git checkout b0d55d1^ && cp <committed test> && node --test …` → FAIL (non-vacuous).
- Probes in `/tmp` importing the committed module: streak-after-unhealthy and
  importer-resolves-0 (output quoted in §4/§5).
- `git show b0d55d1^:scripts/retailers-nightly.js | sed -n '405,418p'` —
  pre-change predicate at old line 414.
