import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseLine,
  groupRuns,
  nightHealth,
  nzDate,
  streakFromNights,
} from "../scripts/breadth-pilot-gate.js";

// ---- fixture helpers -----------------------------------------------------

function line(stamp, retailer, exit, healthy) {
  return `${stamp} ${retailer} exit=${exit} ${JSON.stringify({ healthy })}`;
}

/** Full five-retailer run at a given UTC stamp. */
function run(stamp, healthy) {
  const exit = healthy ? 0 : 1;
  return [
    line(stamp, "paknsave", exit, healthy),
    line(stamp, "newworld", exit, healthy),
    line(stamp, "freshchoice", exit, healthy),
    line(stamp, "warehouse", exit, healthy),
    line(stamp, "woolworths", exit, healthy),
  ];
}

// ---- parseLine -----------------------------------------------------------

describe("parseLine", () => {
  it("parses a healthy line", () => {
    const entry = parseLine('2026-08-28T15:30:04Z paknsave exit=0 {"healthy":true}');
    assert.equal(entry.stamp, "2026-08-28T15:30:04Z");
    assert.equal(entry.retailer, "paknsave");
    assert.equal(entry.exit, 0);
    assert.equal(entry.healthy, true);
  });

  it("marks a non-zero exit as unhealthy even if a summary exists", () => {
    const entry = parseLine('2026-08-28T15:30:04Z newworld exit=1 {"healthy":true}');
    assert.equal(entry.healthy, false);
  });

  it("marks an unparseable summary as unhealthy", () => {
    const entry = parseLine("2026-08-28T15:30:04Z newworld exit=1 stack trace…");
    assert.equal(entry.healthy, false);
    assert.equal(entry.summary, null);
  });

  it("ignores blank lines", () => {
    assert.equal(parseLine("   "), null);
  });
});

// ---- night grouping and streak -------------------------------------------

describe("nightHealth + streakFromNights", () => {
  it("counts consecutive healthy nights from the most recent", () => {
    const lines = [
      ...run("2026-08-27T15:30:04Z", false), // night 1 (Aug 28 NZ): broken
      ...run("2026-08-28T15:30:04Z", true), // night 2 (Aug 29 NZ)
      ...run("2026-08-29T15:30:04Z", true), // night 3 (Aug 30 NZ)
    ];
    const nights = nightHealth(groupRuns(lines));
    const result = streakFromNights(nights);
    assert.equal(result.streak, 2);
    assert.deepEqual(result.healthyDates, ["2026-08-30", "2026-08-29"]);
    assert.equal(result.missingSince, "2026-08-28");
  });

  it("an all-healthy week yields the full streak", () => {
    const lines = [];
    for (let i = 27; i <= 30; i++) lines.push(...run(`2026-08-${i}T15:30:04Z`, true));
    const nights = nightHealth(groupRuns(lines));
    assert.equal(streakFromNights(nights).streak, 4);
  });

  it("a single partially-healthy run does not count", () => {
    const lines = [
      line("2026-08-28T15:30:04Z", "paknsave", 0, true),
      line("2026-08-28T15:30:04Z", "newworld", 1, false),
      line("2026-08-28T15:30:04Z", "freshchoice", 0, true),
      line("2026-08-28T15:30:04Z", "warehouse", 0, true),
      line("2026-08-28T15:30:04Z", "woolworths", 0, true),
    ];
    const nights = nightHealth(groupRuns(lines));
    assert.equal(nights.get("2026-08-29").healthy, false);
    assert.equal(streakFromNights(nights).streak, 0);
  });

  it("does not count a run missing one retailer", () => {
    const lines = run("2026-08-28T15:30:04Z", true).slice(0, 4);
    const nights = nightHealth(groupRuns(lines));
    assert.equal(nights.get("2026-08-29").healthy, false);
    assert.equal(streakFromNights(nights).streak, 0);
  });

  it("groups multiple runs on the same NZ night together", () => {
    // Two manual test runs earlier in the day both failed; the scheduled
    // 3:30am run later that UTC day succeeded. NZ date = UTC + 12h, so the
    // 15:30Z run is the next NZ morning.
    const lines = [
      ...run("2026-08-27T06:14:23Z", false),
      ...run("2026-08-27T10:30:04Z", false),
      ...run("2026-08-27T15:30:04Z", true),
    ];
    const nights = nightHealth(groupRuns(lines));
    assert.equal(nights.get("2026-08-27").healthy, false);
    assert.equal(nights.get("2026-08-28").healthy, true);
    assert.equal(streakFromNights(nights).streak, 1);
  });
});

// ---- anchored walk (#149: absent night must break the streak) --------------

describe("streakFromNights with a currentDay anchor", () => {
  it("counts a contiguous run of healthy nights ending today", () => {
    const lines = [
      ...run("2026-08-28T15:30:04Z", true), // night 2026-08-29 NZ
      ...run("2026-08-29T15:30:04Z", true), // night 2026-08-30 NZ
      ...run("2026-08-30T15:30:04Z", true), // night 2026-08-31 NZ
    ];
    const nights = nightHealth(groupRuns(lines));
    const result = streakFromNights(nights, "2026-08-31");
    assert.equal(result.streak, 3);
    assert.equal(result.missingSince, null);
  });

  it("an absent middle night breaks the walk at the hole", () => {
    const lines = [
      ...run("2026-08-27T15:30:04Z", true), // night 2026-08-28 NZ
      // night 2026-08-29 NZ never wrote a line: its runner died pre-log
      ...run("2026-08-29T15:30:04Z", true), // night 2026-08-30 NZ
      ...run("2026-08-30T15:30:04Z", true), // night 2026-08-31 NZ
    ];
    const nights = nightHealth(groupRuns(lines));
    const result = streakFromNights(nights, "2026-08-31");
    assert.equal(result.streak, 2);
    assert.equal(result.missingSince, "2026-08-29");
  });

  it("an absent tail (stale log, dead pipeline) breaks with the day after the newest entry", () => {
    const lines = [
      ...run("2026-08-28T15:30:04Z", true), // night 2026-08-29 NZ
      ...run("2026-08-29T15:30:04Z", true), // night 2026-08-30 NZ
    ];
    const nights = nightHealth(groupRuns(lines));
    const result = streakFromNights(nights, "2026-08-31"); // gate runs one night late
    assert.equal(result.streak, 0);
    assert.deepEqual(result.healthyDates, []);
    assert.equal(result.missingSince, "2026-08-31"); // today: the first night with no run
    assert.equal(result.lastDate, "2026-08-30");
  });

  it("a newest night of yesterday (today's run has not happened) is already broken", () => {
    const lines = [...run("2026-08-30T15:30:04Z", true)]; // night 2026-08-31 NZ
    const nights = nightHealth(groupRuns(lines));
    const result = streakFromNights(nights, "2026-09-01");
    assert.equal(result.streak, 0);
    assert.equal(result.missingSince, "2026-09-01");
  });

  it("an unhealthy tonight keeps the existing missingSince contract (null)", () => {
    const lines = [...run("2026-08-30T15:30:04Z", false)]; // night 2026-08-31 NZ
    const nights = nightHealth(groupRuns(lines));
    const result = streakFromNights(nights, "2026-08-31");
    assert.equal(result.streak, 0);
    assert.equal(result.missingSince, null);
  });
});

// ---- stamp validation (11088ca review pin) ---------------------------------

describe("nzDate", () => {
  it("returns null for a malformed stamp instead of throwing", () => {
    // The offset must be derived only after the stamp validates: feeding an
    // invalid Date into Intl.formatToParts throws RangeError before the NaN
    // guard could speak (51c71f9 FIX-FIRST finding).
    assert.equal(nzDate("not-a-date"), null);
  });

  it("maps a valid stamp onto its NZ local date via the per-stamp offset", () => {
    assert.equal(nzDate("2026-09-18T22:08:05Z"), "2026-09-19");
  });
});

// ---- catch-up retry semantics (BREADTH-17) --------------------------------

describe("nightHealth with catch-up retry lines", () => {
  const stamp = "2026-09-10T15:30:00Z"; // Sep 11 NZST

  it("a same-stamp catch-up retry heals the night (last line per retailer wins)", () => {
    const lines = [
      ...run(stamp, true).slice(0, 1), // paknsave healthy
      line(stamp, "newworld", 1, false), // bootstrap abort
      ...run(stamp, true).slice(2), // freshchoice, warehouse, woolworths
      line(stamp, "newworld", 0, true), // catch-up retry healed
    ];
    const nights = nightHealth(groupRuns(lines));
    assert.equal(nights.get("2026-09-11").healthy, true);
  });

  it("a retry that fails again keeps the night unhealthy", () => {
    const lines = [
      ...run(stamp, true),
      line(stamp, "newworld", 1, false), // original abort
      line(stamp, "newworld", 1, false), // retry failed too
    ];
    const nights = nightHealth(groupRuns(lines));
    assert.equal(nights.get("2026-09-11").healthy, false);
  });

  it("an unexpected extra retailer still blocks the night", () => {
    const lines = [...run(stamp, true), line(stamp, "mystery", 0, true)];
    const nights = nightHealth(groupRuns(lines));
    assert.equal(nights.get("2026-09-11").healthy, false);
  });
});
