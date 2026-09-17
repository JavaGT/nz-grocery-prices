import { test } from "node:test";
import assert from "node:assert/strict";
import { nzOffsetHours } from "../scripts/lib/nz-time-offset.js";

test("nzOffsetHours returns 12 during NZST", () => {
  assert.equal(nzOffsetHours(new Date("2026-06-15T00:00:00Z")), 12);
  assert.equal(nzOffsetHours(new Date("2026-09-13T22:30:00Z")), 12);
});

test("nzOffsetHours returns 13 during NZDT", () => {
  assert.equal(nzOffsetHours(new Date("2026-12-15T00:00:00Z")), 13);
  // 7 days after DST starts (2026-09-27) — the #113 manual-run window.
  assert.equal(nzOffsetHours(new Date("2026-10-04T11:30:00Z")), 13);
});

test("nzOffsetHours flips across the 2026 DST boundary", () => {
  // 2026-09-26 13:59Z = 2026-09-27 01:59 NZST (offset 12).
  assert.equal(nzOffsetHours(new Date("2026-09-26T13:59:00Z")), 12);
  // 2026-09-26 14:30Z = 2026-09-27 03:30 NZDT (offset 13 after the jump).
  assert.equal(nzOffsetHours(new Date("2026-09-26T14:30:00Z")), 13);
});

test("nzOffsetHours accepts no argument and matches the current offset", () => {
  const now = new Date();
  assert.equal(nzOffsetHours(now), nzOffsetHours(new Date(now.getTime() + 60_000)));
});
