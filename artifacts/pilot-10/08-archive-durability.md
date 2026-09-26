# Pilot lane 08 — durability, correctness and performance of the authoritative archive

**Lens:** `src/archive.js`, `src/repository.js`, `src/archive-records.js`, `src/archive-index.js`
**Mode:** READ-ONLY. No repo file was modified. All experiments ran on copies under `/tmp/pilot08/`.
**Date:** 2026-09-27 · Node v26.7.0 · APFS

---

## Verdict

The archive is in **better shape than the brief assumed**. Three of the four
durability claims I was asked to prove hold up under test, and the content-hash
integrity result is the strongest single piece of evidence in this lane:
**0 hash defects across 573,519 real records** in all three archives.

The real exposures are not corruption. They are (1) a hard memory ceiling that
caps how large the authoritative archive can ever become, (2) a lock that wedges
permanently in a case the code comment explicitly claims is safe, and (3) an
identity model that cannot express "seen again today, unchanged" — which makes
the freshness signal the product's honesty rules depend on systematically
understate reality.

Nothing here loses data that is on disk. F1 and F2 are the two that can stop a
night.

---

## Findings by damage

### F1 — The in-memory index is a hard ceiling on the archive's size, and every append pays O(total records)

**Severity: high (scaling blocker). Owner paths: `src/archive-index.js` + `src/repository.js`.**

`JsonlObservationRepository` retains every record in RAM for the whole process
life. `load` streams, so there is no full-file buffer — but the *index* is
resident by design.

MEASURED (`node /tmp/pilot08/mem2.mjs`, `ceiling2.mjs`):

| file | size | records | heap after load | peak RSS | B/record | expansion |
|---|---|---|---|---|---|---|
| `data/prices.jsonl` | 12.0 MB | 18,726 | 50.8 MB | 122 MB | 2,565 | 3.81× |
| `data/breadth-union.jsonl` | 85.2 MB | 144,676 | 168.1 MB | 277 MB | 1,183 | 1.92× |
| `data/non-grocery.jsonl` | **193.5 MB** | **410,117** | **453.4 MB** | **730.4 MB** | 1,146 | 2.32× |

**Answer to "will 200 MB fit?" — yes, comfortably.** `non-grocery.jsonl` loads
in 2.2 s at 730 MB peak RSS. It needs a **512 MB** heap; it **dies at 384 MB**:

```
breadth-union.jsonl  85.2MB  heapLimit=256 -> {"ok":true,"heapMB":"172","rssMB":"291"}
non-grocery.jsonl   193.5MB  heapLimit=384 -> PROCESS DIED (OOM)
non-grocery.jsonl   193.5MB  heapLimit=512 -> {"ok":true,"heapMB":"434","rssMB":"615"}
```

**The ceiling.** This machine's default old-space limit is 4,192 MB. At the
settled 1,111 B/record measured on `non-grocery.jsonl`, that is
`4192 / 1.111 = 3.77M records`, and at the measured 484 B of file per record
that is **≈ 1.8 GB of JSONL**. The authoritative archive cannot exceed ~1.8 GB
before the writer OOMs. `non-grocery.jsonl` is at **11% of that budget**; the
projected grocery ∪ tech archive is roughly 30%.

**The cost that bites first.** `planAppend()` calls `this.draft()` on *every*
append, which shallow-copies the entire container — all revision Maps, every
revision array, and a fresh `Set` per product and per store. Measured on
`non-grocery.jsonl`, an append that adds **zero** records:

```
planAppendEmptyMs: 279      draftOverheadMB: 61.8
```

279 ms and +62 MB of pure copying per `append()` call, scaling linearly with
archive size. `retailers-nightly.js` imports sequentially (`for (const slug of
window)`, line 505) so it is one process, one append per slug — ~250 appends ×
279 ms ≈ **70 s per night of index copying tonight**, and the archive grows
every night, so the total is quadratic in archive age. `compact()` is worse: it
replays every record through `#resetState()` + `applyParsed()`.

This is the one finding I would fix before absorbing the tech corpus, because
it is the only one that gets monotonically worse with no ceiling event to warn
you.

---

### F2 — A lock with no readable `pid` file wedges the archive permanently, and the code comment says the opposite

**Severity: high (unattended hard stop). Owner path: `src/repository.js:685-714`.**

MEASURED (`/tmp/pilot08/t3-compact-lock.mjs`):

| case | lock dir contents | result |
|---|---|---|
| (a) live holder | `pid` = live process | throws (fail-fast) — correct |
| (b) stale holder | `pid` = 999999 (dead) | **reclaimed**, op ran — correct |
| (c) **no `pid` file** | empty dir | **THROWS — wedged** |
| (d) **garbage `pid`** | `pid` = `not-a-pid` | **THROWS — wedged** |
| (e) pid reuse | `pid` = 1 (init, alive) | **THROWS — wedged** |

The comment at `src/repository.js:704-707` states:

> *"a crash between mkdir and this write leaves no pid file, which the next
> acquirer treats as stale (safe — an unknown holder must prove it is alive to
> block anyone)"*

**The code does the opposite.** `src/repository.js:692`:

```js
if (!holderPid || isProcessAlive(holderPid)) {   // !holderPid === true  ->  THROW
```

`!holderPid` takes the **throw** branch, so an unknown holder *does* block
anyone, permanently. Cases (c) and (d) are measured, not inferred.

The window is wider than "crash between two syscalls". The `writeFile` of the
pid file is wrapped in a swallowing `try {} catch {}` — *"Lock is held
regardless; pid recording is best-effort recovery data."* So **any** transient
failure to write 8 bytes (`ENOSPC`, `EMFILE` under collector load, `EACCES`)
converts a transient condition into a permanent wedge. The only escape is a
human running `rm -rf`, which is precisely the wrong property for a nightly
LaunchAgent.

**Second measured behaviour, for completeness.** Two concurrent writers on one
archive: the loser loses **everything**, with no retry and no queue.

```
A: {"tag":"A","ok":0,"err":"Error: Archive is locked by another writer ..."}
B: {"tag":"B","ok":20,"err":null}
FINAL on-disk records: {"product":9,"store":1,"offer":20} total 30
```

Process A's *first* append threw, its loop broke, and all 20 of its
observations were discarded. This is mitigated in practice: `retailers-nightly.js`
imports sequentially in one process, and an import failure is loud — it writes
a health line, sets `importFailed > 0`, fails the night, and resets the streak
(`scripts/retailers-nightly.js:505-540`). So this only bites when a second
writer (e.g. `archive-daily-local.sh`, which takes the same lock, or a manual
run) overlaps. The noise is loud; the loss is real.

---

### F3 — The archive cannot express "observed again today, unchanged", so freshness is systematically understated and daily listing evidence is absent

**Severity: medium-high (correctness of the claim, not of the data). Owner paths: `src/archive-index.js`, `src/repository.js`.**

The archive is change-only by design (`src/repository.js:229-233`), and the
dedup rule compares an incoming observation against **the immediately preceding
revision at that timestamp** (`revisionAt(revisions, observedAt)?.hash === hash`).
Two consequences, both measured.

**(a) "Last seen" collapses to "last price change."** Product
`freshchoice:66b450e314c2c34eb3feb800`, 6 archived states, newest
2026-09-23 — but the breadth corpus was collected through 2026-09-26:

```
(B) newest observedAt reported by query(): 2026-09-23T15:30:05.453Z
```

Three days of continued observation are invisible. `AGENTS.md` makes freshness
a load-bearing honesty rule ("Freshness is AGE, never coverage"), and this is
the field that would be read to compute it. Nothing here is corrupt — the
archive is faithfully recording *changes* — but a "last seen 3 days ago" verdict
on a product seen yesterday is a false negative in the exact direction the
product promises not to err.

**(b) The breadth archives contain ZERO snapshot records.**

```
data/prices.jsonl         snapshot: 35
data/breadth-union.jsonl  snapshot: 0     <-- the corpus the app now serves
data/non-grocery.jsonl    snapshot: 0
```

Snapshot records are the archive's only carrier of "this offer was still listed
on this day" (`offersHash`, `added`, `removed` — `src/archive-index.js:319-344`).
With none, the archive has **no daily listing evidence whatsoever** for either
corpus the app is being pointed at. The "insufficient data" verdict the product
prides itself on cannot be reached from listing absence, only from price
absence.

**(c) Secondary, same root cause — volatile fields inside the hash.**
`fingerprint()` hashes the whole payload, so a transport-level field that churns
for an unchanged product is archived as a product *revision*. Precise measurement
(compare distinct stored hashes against distinct hashes of the payload with
`.images` removed — no regex heuristics):

```
breadth-union.jsonl  222 products / 245 redundant product records
                     (freshchoice 148, warehouse 97)
non-grocery.jsonl   3948 products / 4549 redundant product records
prices.jsonl         194 products / 199 redundant product records
```

Concrete case, `warehouse:R1974256`, 17 archived product revisions for 2 real
states — the only differing field is `images.primary`, a Demandware URL carrying
a rotating content segment:

```
f60341c95eaf -> .../default/dw5919aefc/images/hi-res/1F/F8/R1974256_4...
b8d91f121dc9 -> .../default/dw579b9bc7/images/hi-res/1F/F8/R1974256_4...
fields IDENTICAL in both: 5   .id, .name, .brand, .gtin, .categories
```

These are **not reclaimable by compaction**: the product dedup key is
`${productId}\0${hash}\0${observedAt}` (`src/repository.js:584`), so differing
`observedAt` defeats it. They are permanent bloat that inflates any
"revision count" or "history depth" readout.

> Correction to an intermediate measurement of mine: a first pass used a
> `dw[0-9a-f]{9,}` regex and reported 2,067 grocery records explained by the
> Warehouse `dw` hash. **That number was an over-match and is withdrawn.** The
> precise payload-diff figures above (245 grocery / 4,549 tech) are the correct
> ones.

**(d) What the dedup gets RIGHT, and it is important.** Promotional recurrence
is preserved, because the rule compares against the *previous* revision and not
the whole history. A sale that ends and comes back is archived as a genuine
return to a prior state:

```
freshchoice:66b450e314c2c34eb3feb800 / freshchoice:avondale
  2026-08-27  reg=440 promo=250 SPECIAL save=43.18%  hash=aeb75eaca5
  2026-09-02  reg=440 promo=-                        hash=26096554c0
  2026-09-09  reg=440 promo=370 SPECIAL save=15.91%  hash=4fb68561a9
  2026-09-16  reg=440 promo=-                        hash=26096554c0   <- return
  2026-09-20  reg=440 promo=370 SPECIAL save=15.91%  hash=4fb68561a9   <- return
  2026-09-23  reg=440 promo=340 SPECIAL save=22.73%  hash=97915084d6
```

17,463 of 38,348 grocery offerIds have a repeating stored hash, and inspection
shows these are **genuine A→B→A price/promotion oscillations, not dedup
failures**. The hash is doing the right thing.

---

## What I proved to be correct

### A truncated final line is handled safely — PROVEN

This is the durability property that matters most, and it holds. Constructed a
valid 200-record body plus a truncated tail and loaded it
(`/tmp/pilot08/t1-torn-tail.mjs`):

| case | file | `stats()` | `query()` | `append()` | `compact()` |
|---|---|---|---|---|---|
| 1 control | terminated, valid | 200 records | 99 obs | ok, +0 | ok, 200 |
| 2 **truncated mid-JSON tail** | 199½ lines | **199 records, no throw** | 99 obs | **refused** | **refused** |
| 3 valid record, no trailing `\n` | 200 records | 200 records | 99 obs | ok, +0 | ok, 200 |
| 4 tail that parses to nothing useful | 199½ lines | 199 records | 99 obs | **refused** | **refused** |

```
append : Error: Archive ends in a torn (undecodable) tail; refusing to append.
         Repair first: node scripts/repair-archive.js --file ...
file size unchanged by refused append: 122694 expected 122694
```

The partial record is **dropped, never half-accepted**; queries keep serving the
good body; both writers refuse and point at the repair CLI; the bytes on disk
are untouched. Case 3 is the subtle one and it is also correct: a crash between
`write` and `newline` leaves a *valid* record, and it is recovered rather than
discarded — with `#endsWithNewline = false` so the next append prepends a
separator instead of gluing onto it. Corrupt JSON is never silently accepted on
a terminated line either: that path throws with `file:line`.

### Content-hash integrity is perfect — 0 defects in 573,519 records

```
data/prices.jsonl        18,726 records   hashDefects: 0  (0.000%)
data/breadth-union.jsonl 144,676 records  hashDefects: 0  (0.000%)
data/non-grocery.jsonl   410,117 records  hashDefects: 0  (0.000%)
```

Every stored hash matches a recomputed `fingerprint()` of its payload. The
load-time re-verification is real and it is clean.

### Compact is genuinely atomic — and the original is recoverable

Write-to-temp → `fh.sync()` → `rename` → parent-dir fsync. No `.bak` is left
(`#compactLocked`, `src/repository.js:601-633`); the rename is what makes the
backup unnecessary, so the root AGENTS.md "verify the backup byte-identical
before overwriting" rule is **satisfied by construction** — the original is
never overwritten in place.

```
inode before=144128402 after=144128405 -> DIFFERENT (temp+rename)
```

I SIGKILLed a child mid-compact of a 38 MB archive:

```
child exit: 137
big archive before: {"size":38358064,"sha":"5be08d97e6bd4b51"}
big archive after SIGKILL: {"size":38358064,"sha":"5be08d97e6bd4b51"}
original intact? YES      leftover .compact-*.tmp: []
```

Byte-identical, no orphan temp file. The error path also `rm`s the temp and
calls `#resetState()` so a rename that landed but whose later step threw cannot
leave memory disagreeing with disk.

### The v1 refusal is loud, and mixed files are safe — PROVEN

```
v1-only            THROWS: Legacy v1 archive record at <file>:1;
                          run node scripts/migrate-v1-archive.js --file <file> first
mixed (v1 first)   THROWS: ... at <file>:1 ...
mixed (v1 LAST)    THROWS: ... at <file>:201 ...        <-- the realistic shape
query() after a load failure also throws
```

A v1 line and v2 lines **can** coexist on disk — the archive does not enforce a
format boundary — but any v1 line poisons the whole file, with the exact line
number and the exact migrator command. It cannot be silently reinterpreted, and
`#load()`'s failure path calls `#resetState()` so no half-applied index
survives. This is exactly right for a cutover.

### There is NO unpinned sort at any hash site — the hash-drift risk is not present

Grepped `localeCompare` and `.sort(` across `src/`:

- The **only** `localeCompare` in `src/` is `src/archive-records.js:26`, and it
  **is pinned**: `left.localeCompare(right, "en")`. That is the single sort that
  feeds `fingerprint()`, so the one place that could drift is pinned.
- Every other `.sort(` in `src/` has **no comparator**, which is UTF-16
  code-unit order — fully specified by ECMA-262 and therefore **identical on
  every machine and every Node/ICU version**. That includes the three that feed
  a hash, in `#planSnapshotRecord` (`src/archive-index.js:322-324`, whose sorted
  `[offerId, hash]` pairs are what `offersHash` digests). These are safe, though
  they are easy to misread as risky.
- The `localeCompare` calls in `scripts/freshchoice-breadth.js:428`,
  `src/adapters/freshchoice.js:134` and `scripts/foodstuffs-mobile-breadth.js:905`
  are `"en-NZ"`-pinned and are display ordering, not hashing.

Residual risk from the `"en"` pin being ICU-version-dependent: I bounded it by
checking every object key in the live corpus. **0 non-ASCII keys across 144,676
records.** For ASCII keys the code comment's byte-parity claim
(`src/archive-records.js:37-42`) holds, so the pin is not load-bearing today.
It becomes load-bearing the day a producer emits a key outside ASCII — worth a
comment, not a fix.

### Locking is a real cross-process lock, not a sentinel file

`mkdir` is atomic, so exactly one writer wins. It is fail-fast by design
(DECISIONLOG 2026-08-23) and correctness comes from re-stat-and-reload under the
lock (`#reloadIfChanged`, `src/repository.js:391-396`), not from waiting. The
signature check (`mtimeMs` + `size` + `ino`) is the right triple. The only real
defect is F2(c/d).

---

## Compliance with the two binding lessons

**Lesson 1 — insert/lookup must derive identity from the same source.** The v2
format removes the seam entirely: `productId`/`storeId`/`offerId` are envelope
fields, and `ArchiveIndex.#validateRecord` *asserts* they match the payload
(`record.data.id !== record.productId` throws, `src/archive-index.js:159-164`;
same for store, and offer requires both ids). A record whose envelope and
payload disagree cannot enter the index, so the 2026-08-24 class of bug has no
path in. Offer identity is derived once, in `offerId(observation)`
(`src/archive-index.js:43-45`), and used by both the planner and the materializer.
**Compliant.**

**Lesson 2 — "count as imported" must mean "verifiably projected."**
`planAppend` is pure and returns the record list; `#appendLocked` persists
durably and only then applies to memory and returns `additions.length`
(`src/repository.js:534-553`). A persist failure calls `#resetState()` and
rethrows rather than counting. The returned number is therefore
records-actually-on-disk, and `getLoadDefects()` independently re-verifies every
stored hash on the next load — the measurement above is that check returning
clean on 573,519 records. **Compliant.** One caveat worth noting for the
campaign scripts: `#appendLocked` returns the *deduped additions*, so a caller
that treats the return as "observations collected" will under-report (20
observations with 9 changed products returns 11, not 20). That is correct
behaviour, but the two numbers should not be conflated in a health line.

---

## Not measured / out of scope

- **Single-machine crash consistency under real power loss.** All durability
  claims are process-level (SIGKILL). The code documents the APFS caveat itself:
  `fh.sync()` is `fsync(2)`, not `F_FULLFSYNC` (`src/repository.js:242-244`), so
  this buys crash-atomicity, not power-loss durability. Not testable here.
- **Windows / non-APFS rename and fsync semantics.** macOS only.
- **Multi-host concurrency.** The lock is correct for one machine; nothing
  claims otherwise.
- **The `snapshot` path under corruption.** `offersHash` is deliberately not
  recomputed on load (`src/repository.js:38-41`, DECISIONLOG 2026-08-23) — a
  design trade I accept, but I did not test mid-archive snapshot corruption.

## Reproducing

Every command above is a script under `/tmp/pilot08/`:
`t1-torn-tail.mjs`, `t2-v1-and-dedup.mjs`, `t3-compact-lock.mjs`, `mem.mjs`,
`mem2.mjs`, `ceiling2.mjs`, `churn2.mjs`, `offer-dup.mjs`, `show-osc.mjs`,
`integrity.mjs`, `final-checks.mjs`. All read the repo's `data/` archives
read-only; all writes are under `/tmp/pilot08/`.
