// Shared NZ time-offset derivation (#113): the nightly runner and the
// breadth gate both stamp run ids and gate hours in NZ local time, which is
// UTC+12 (NZST) or UTC+13 (NZDT). A hardcoded 12 stamps manual runs between
// 00:00-00:59 NZDT with the previous date, so the offset is derived from the
// runtime's ICU database (timeZone Pacific/Auckland) instead of duplicating
// the DST rules here. DST 2026: starts 2026-09-27, ends 2027-04-05.
export function nzOffsetHours(at = new Date()) {
  // Accept Date, epoch ms, or ISO stamp — breadth log lines carry strings.
  const instant = at instanceof Date ? at : new Date(at);
  const wall = new Intl.DateTimeFormat("en-NZ", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const p = {};
  for (const { type, value } of wall.formatToParts(instant)) {
    if (type !== "literal") p[type] = value;
  }
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - instant.getTime()) / 3_600_000);
}
