// Imports the REAL public/utils/format.js — this file must never re-implement
// the formatters inline (#250: a copy-paste suite stays green while the module
// drifts). formatRelativeTime's 30-day cliff is the load-bearing case: the
// banner gets worse exactly when data ages past 30 days.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatCents,
  formatDate,
  formatRelativeTime,
  formatShortDate,
  freshnessLevel,
  retailerColor,
  retailerLabel,
} from '../../public/utils/format.js';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

describe('formatCents', () => {
  it('formats 0 as $0.00', () => {
    assert.equal(formatCents(0), '$0.00');
  });
  it('formats 479 as $4.79', () => {
    assert.equal(formatCents(479), '$4.79');
  });
  it('formats 1000 as $10.00', () => {
    assert.equal(formatCents(1000), '$10.00');
  });
  it('formats 9999 as $99.99', () => {
    assert.equal(formatCents(9999), '$99.99');
  });
  it('returns empty string for null and undefined', () => {
    assert.equal(formatCents(null), '');
    assert.equal(formatCents(undefined), '');
  });
});

describe('formatRelativeTime — the 30-day cliff', () => {
  it('returns empty string for falsy input', () => {
    assert.equal(formatRelativeTime(0), '');
    assert.equal(formatRelativeTime(null), '');
  });

  it('buckets ages as just now / m / h / d', () => {
    const now = Date.now();
    assert.equal(formatRelativeTime(now), 'just now');
    assert.equal(formatRelativeTime(now - 5 * MIN), '5m ago');
    assert.equal(formatRelativeTime(now - 3 * HOUR), '3h ago');
    assert.equal(formatRelativeTime(now - 2 * DAY), '2d ago');
  });

  it('still says "29d ago" on the last day under the cliff', () => {
    assert.equal(formatRelativeTime(Date.now() - (29 * DAY + 23 * HOUR)), '29d ago');
  });

  it('crosses the cliff at 30 days: an absolute date, never a day count', () => {
    const out = formatRelativeTime(Date.now() - 30 * DAY);
    assert.notEqual(out, '', '30-day-old data still gets a label');
    assert.equal(out.includes('ago'), false, 'no "30d ago": the formatter must not degrade silently');
    // en-NZ long date shape, e.g. "5 Sept 2026" (pinned by the date tests
    // below — the old tautology file assumed "Sep 5, 2026" and proved
    // nothing about the real module).
    assert.match(out, /^\d{1,2} [A-Z][a-z]{2,4} \d{4}$/);
  });
});

describe('freshnessLevel', () => {
  const now = Date.now();

  it('returns "fresh" under 7 days, including recent hours', () => {
    assert.equal(freshnessLevel(now - 3 * DAY), 'fresh');
    assert.equal(freshnessLevel(now - (6 * DAY + 23 * HOUR)), 'fresh');
    assert.equal(freshnessLevel(now - 5 * HOUR), 'fresh');
  });
  it('returns "stale" between 7 and 14 days', () => {
    assert.equal(freshnessLevel(now - 8 * DAY), 'stale');
    assert.equal(freshnessLevel(now - 13 * DAY), 'stale');
  });
  it('returns "old" past 14 days', () => {
    assert.equal(freshnessLevel(now - 20 * DAY), 'old');
  });
  it('accepts ISO strings', () => {
    assert.equal(freshnessLevel(new Date(now - 2 * DAY).toISOString()), 'fresh');
  });
  it('returns "none" for null and undefined', () => {
    assert.equal(freshnessLevel(null), 'none');
    assert.equal(freshnessLevel(undefined), 'none');
  });
});

describe('date formatters', () => {
  // Constructed at local noon so the civil date round-trips identically in
  // any host timezone.
  const localNoon = new Date(2026, 8, 5, 12, 0, 0).toISOString();

  it('formatDate renders an en-NZ long date', () => {
    assert.equal(formatDate(localNoon), '5 Sept 2026');
  });
  it('formatShortDate renders an en-NZ short date', () => {
    assert.equal(formatShortDate(localNoon), '5 Sept');
  });
  it('both return empty string for falsy input', () => {
    assert.equal(formatDate(null), '');
    assert.equal(formatShortDate(null), '');
  });
});

describe('retailer identity', () => {
  it('retailerColor pins the five chains and a fallback', () => {
    assert.equal(retailerColor('paknsave'), '#125b39');
    assert.equal(retailerColor('newworld'), '#d71920');
    assert.equal(retailerColor('woolworths'), '#0b55a2');
    assert.equal(retailerColor('unknown'), '#637168');
  });
  it('retailerLabel pins the five chains and passes through unknown ids', () => {
    assert.equal(retailerLabel('paknsave'), "PAK'nSAVE");
    assert.equal(retailerLabel('warehouse'), 'The Warehouse');
    assert.equal(retailerLabel('unknown'), 'unknown');
  });
});
