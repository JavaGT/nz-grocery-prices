#!/usr/bin/env node
//
// Breadth-pilot night gate: how many CONSECUTIVE healthy nights has the
// nightly pilot run logged so far?
//
// Reads the append-only health log written by breadth-pilot-nightly.sh
// (one line per retailer per run: "<LOG_STAMP> <retailer> exit=<code> {json}").
// A run is healthy when every expected retailer has at least one line for
// that run and each retailer's LAST line is exit=0 with healthy:true — the
// nightly's catch-up retry (BREADTH-17) re-runs a bootstrap-aborted banner
// under the same run stamp, so the latest line is the verdict. A "night" is
// the calendar date (NZST or NZDT, derived per stamp) the run belongs to; the
// streak counts consecutive healthy nights backward from the most recent run.
//
// Usage:
//   node scripts/breadth-pilot-gate.js [--health-log <path>] [--target N]
//   env: BREADTH_HEALTH_LOG (default data/logs/nz-grocery-breadth.health.jsonl)
//        BREADTH_TZ_OFFSET_H (NZ offset from UTC; default derived: 12 NZST / 13 NZDT)
//
// Exit code 0 when streak >= target (default 3); 1 otherwise. This lets it
// double as an alerting probe.

import { readFileSync, existsSync } from "node:fs";
import { nzOffsetHours } from "./lib/nz-time-offset.js";

// Health log moved out of volatile /tmp after the 2026-09-07 incident check
// (history vanished with /tmp cleanup); BREADTH_HEALTH_LOG overrides.
const DEFAULT_LOG = "data/logs/nz-grocery-breadth.health.jsonl";
const DEFAULT_TARGET = 3;
// The NZ offset belongs to the stamped instant, not to process start, so
// NZDT transitions are handled mid-run (#113). BREADTH_TZ_OFFSET_H overrides.
function nzOffsetFor(at) {
  return process.env.BREADTH_TZ_OFFSET_H != null
    ? Number(process.env.BREADTH_TZ_OFFSET_H)
    : nzOffsetHours(at);
}
export const EXPECTED_RETAILERS = [
  "paknsave",
  "newworld",
  "freshchoice",
  "warehouse",
  "woolworths",
];

export function parseArgs(argv) {
  const out = { log: DEFAULT_LOG, target: DEFAULT_TARGET };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--health-log") out.log = argv[++i];
    else if (arg === "--target") out.target = Number(argv[++i]);
  }
  return out;
}

/** Parse one health-log line → {stamp, retailer, exit, summary} or null. */
export function parseLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const space = trimmed.indexOf(" ");
  if (space < 0) return null;
  const stamp = trimmed.slice(0, space);
  const rest = trimmed.slice(space + 1);
  const exitMatch = rest.match(/^(\S+)\s+exit=(\d+)\s+(.+)$/);
  if (!exitMatch) return null;
  let summary = null;
  try {
    const start = rest.indexOf("{");
    summary = JSON.parse(rest.slice(start));
  } catch {
    // Unparseable summary (collector crashed without one) → unhealthy.
  }
  return {
    stamp,
    retailer: exitMatch[1],
    exit: Number(exitMatch[2]),
    summary,
    healthy: exitMatch[2] === "0" && summary !== null && summary.healthy === true,
  };
}

/** Group parsed lines into runs keyed by their timestamp. */
export function groupRuns(lines) {
  const runs = new Map();
  for (const line of lines) {
    const entry = parseLine(line);
    if (!entry) continue;
    if (!runs.has(entry.stamp)) runs.set(entry.stamp, []);
    runs.get(entry.stamp).push(entry);
  }
  return runs;
}

/** NZ local date (YYYY-MM-DD) for a UTC ISO stamp; offset per-stamp by default. */
export function nzDate(stamp, offsetHours) {
  const ms = Date.parse(stamp);
  if (Number.isNaN(ms)) return null;
  // Derive the offset only after the stamp validates: nzOffsetFor feeds it
  // into Intl.formatToParts, which throws RangeError on an invalid Date.
  const off = offsetHours ?? nzOffsetFor(stamp);
  return new Date(ms + off * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Per-night health: date → { healthy, anyRun }. A night is healthy when at
 * least one fully-healthy run happened on that NZ local date.
 */
export function nightHealth(
  runs,
  offsetHours,
  expectedRetailers = EXPECTED_RETAILERS,
) {
  const nights = new Map();
  for (const entries of runs.values()) {
    const stamp = entries[0].stamp;
    const date = nzDate(stamp, offsetHours);
    if (!date) continue;
    if (!nights.has(date)) nights.set(date, { healthy: false, anyRun: false });
    const night = nights.get(date);
    night.anyRun = true;
    // Catch-up retries append a second line for the same retailer under the
    // same run stamp; the last line for a retailer is the verdict.
    const latest = new Map();
    for (const entry of entries) latest.set(entry.retailer, entry);
    const complete =
      latest.size === expectedRetailers.length &&
      expectedRetailers.every((retailer) => latest.has(retailer));
    if (complete && [...latest.values()].every((entry) => entry.healthy)) night.healthy = true;
  }
  return nights;
}

/** The NZ date one day after `day` (both YYYY-MM-DD UTC-pinned). */
function dayAfter(day) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
}

function nightsBetween(fromDay, toDay) {
  return Math.round(
    (Date.parse(`${fromDay}T00:00:00Z`) - Date.parse(`${toDay}T00:00:00Z`)) / 86400000,
  );
}

/**
 * Consecutive healthy nights counting back from the most recent night that
 * has a run. Returns { streak, healthyDates, lastDate, missingSince }.
 * missingSince: the first (oldest) date in the streak run; null if the most
 * recent night itself was unhealthy.
 *
 * With `currentDay` (the gate invocation's NZ date) the walk is
 * date-contiguous (#149): the newest night must be exactly currentDay, and
 * each older step must be exactly one night back. A night whose runner died
 * before writing any line leaves no entry in `nights`, so without the anchor
 * the walk would bridge the hole and a dead pipeline would stay green — the
 * #137/#138 hole the rotation streak already fixed. An absent tail sets
 * missingSince to the day after the newest entry (the first missing night);
 * an absent middle sets it to the first missing night of the hole. A
 * future-dated newest entry (clock skew) breaks the walk without naming a
 * missing night. Without currentDay the legacy chain-walk is kept for
 * callers that only have history.
 */
export function streakFromNights(nights, currentDay = null) {
  const dates = [...nights.keys()].sort().reverse();
  if (dates.length === 0) return { streak: 0, healthyDates: [], lastDate: null, missingSince: null };
  const streak = [];
  let streakBroken = false;
  let missingNight = null;
  if (currentDay !== null) {
    const tailDelta = nightsBetween(currentDay, dates[0]);
    if (tailDelta !== 0) {
      streakBroken = true;
      if (tailDelta > 0) missingNight = dayAfter(dates[0]);
    }
  }
  for (const date of dates) {
    if (streakBroken) break;
    if (currentDay !== null && streak.length > 0) {
      const delta = nightsBetween(streak[streak.length - 1], date);
      if (delta !== 1) {
        streakBroken = true;
        // The hole's first missing night is the day after the older present
        // night (the tail case above is the same rule with no older night,
        // pinned by #149 to the day after the newest entry).
        if (delta > 1) missingNight = dayAfter(date);
        break;
      }
    }
    const night = nights.get(date);
    if (night.healthy) streak.push(date);
    else streakBroken = true;
  }
  return {
    streak: streak.length,
    healthyDates: streak,
    lastDate: dates[0],
    missingSince: streakBroken
      ? (missingNight ?? (streak.length > 0 ? dates[streak.length] : null))
      : null,
  };
}

export function main() {
  const { log, target } = parseArgs(process.argv.slice(2));
  const text = existsSync(log) ? readFileSync(log, "utf8") : "";
  const runs = groupRuns(text.split("\n"));
  const nights = nightHealth(runs);
  const currentDay = nzDate(new Date().toISOString());
  const { streak, healthyDates, lastDate, missingSince } = streakFromNights(nights, currentDay);

  console.log(`streak=${streak}/${target} lastNight=${lastDate ?? "none"}`);
  if (healthyDates.length > 0) {
    console.log(`healthy nights (newest first): ${healthyDates.join(", ")}`);
  }
  if (missingSince) {
    console.log(`streak ends: night ${missingSince} was not fully healthy`);
  }
  return streak >= target ? 0 : 1;
}

// Run directly (not when imported by tests).
if (process.argv[1]?.endsWith("breadth-pilot-gate.js")) {
  process.exitCode = main();
}
