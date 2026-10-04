// Ledger row model (#230). Imports the real module — not a file-content
// tautology. The server owns default listing order; unit-price order is a
// client helper over already-built rows and must pin garbage comparatives
// below rankable ones.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { formatCents, formatShortDate } from '../../public/utils/format.js';
import { productToLedgerRow, orderLedgerRows } from '../../public/views/ledger.js';

const EM = '\u2014';

function wire(overrides = {}) {
  return {
    id: 'woolworths:1',
    name: 'Anchor Milk',
    retailerId: 'woolworths',
    retailerName: 'Woolworths',
    storeName: 'Manukau',
    cents: { current: 350, regular: 350, promo: null, member: null },
    claim: null,
    signal: null,
    verdict: 'insufficient_data',
    observations: {
      count: 1,
      from: '2026-09-20T00:00:00.000Z',
      to: '2026-09-20T00:00:00.000Z',
    },
    observedAt: '2026-09-20T00:00:00.000Z',
    comparative: null,
    suspect: false,
    ...overrides,
  };
}

describe('productToLedgerRow', () => {
  it('maps verdict, observations, and comparative from the wire', () => {
    const comparative = { cents: 199, measure: '1ea', display: '$1.99 / 1ea' };
    const observations = {
      count: 4,
      from: '2026-08-27T00:00:00.000Z',
      to: '2026-09-26T00:00:00.000Z',
    };
    const product = wire({
      verdict: 'observed_record_low',
      observations,
      comparative,
      signal: { kind: 'observed_record_low', observed: observations },
    });
    const row = productToLedgerRow(product);
    assert.equal(row.verdict, 'observed_record_low');
    assert.deepEqual(row.observations, observations);
    assert.equal(row.comparative, comparative);
    assert.equal(row.unit.rankable, true);
    assert.equal(row.unit.cents, 199);
    assert.equal(row.unit.label, '$1.99 / 1ea');
  });

  it('renders insufficient data as an explicit verdict, not a blank', () => {
    const row = productToLedgerRow(wire());
    assert.equal(row.verdict, 'insufficient_data');
    assert.equal(row.verdictLabel, 'Insufficient data');
    assert.ok(row.verdictGlyph, 'a glyph accompanies the words');
    assert.notEqual(row.verdictLabel.trim(), '');
  });

  it('a row with no typed claim yields an em-dash, not a was-price number', () => {
    const row = productToLedgerRow(wire({
      cents: { current: 500, regular: 650, promo: null, member: null },
      claim: null,
    }));
    assert.equal(row.wasPrice, EM);
    assert.equal(row.wasStruck, false);
    assert.equal(row.claimLabel, EM);
    assert.doesNotMatch(row.wasPrice, /6\.50|650/);
    assert.equal(JSON.stringify(row).toLowerCase().includes('shelf'), false);
  });

  it("quotes the retailer's type and savePercent verbatim when a claim exists", () => {
    const claim = { type: 'SPECIAL', regularCents: 280, saveCents: 180, savePercent: 64.29 };
    const row = productToLedgerRow(wire({
      cents: { current: 100, regular: 280, promo: 100, member: null },
      claim,
      verdict: 'advertised_only',
      signal: { kind: 'advertised_only', observed: null },
    }));
    assert.equal(row.claim, claim);
    assert.equal(row.claimLabel, 'SPECIAL · 64.29%');
    assert.equal(row.wasPrice, formatCents(280));
    assert.equal(row.wasStruck, true);
    assert.doesNotMatch(row.claimLabel, /64%/);
  });

  it('marks a garbage comparative ("$0.00 / null", cents 0) unrankable and not a zero', () => {
    const comparative = { cents: 0, measure: null, display: '$0.00 / null' };
    const row = productToLedgerRow(wire({ comparative }));
    assert.equal(row.comparative, comparative, 'the wire value is mapped, not dropped');
    assert.equal(row.unit.rankable, false);
    assert.equal(row.unit.cents, null, 'a fake zero must not be a sort key');
    assert.equal(row.unit.label, 'Unrankable');
    assert.equal(row.unit.reason, 'garbage');
  });

  it('a missing comparative is blank, not a fabricated unit price', () => {
    const row = productToLedgerRow(wire({ comparative: null }));
    assert.equal(row.comparative, null);
    assert.equal(row.unit.rankable, false);
    assert.equal(row.unit.label, EM);
    assert.equal(row.unit.reason, 'missing');
  });

  it('never attaches a trend arrow to a single observation', () => {
    const one = productToLedgerRow(wire());
    assert.equal(one.observations.count, 1);
    assert.equal(one.trendArrow, null);
    assert.equal(one.evidence.span, EM);
    assert.match(one.evidence.label, /1 obs/);
    assert.doesNotMatch(one.verdictGlyph, /[↓▼▾↘↑▲]/);

    const forged = productToLedgerRow(wire({
      verdict: 'history_drop',
      signal: { kind: 'history_drop' },
    }));
    assert.equal(forged.trendArrow, null);
    assert.doesNotMatch(forged.verdictGlyph, /[↓▼▾↘↑▲]/);
  });

  it('a record-low label quotes observed bounds and never says all-time', () => {
    const observed = {
      sampleCount: 3,
      from: '2026-08-27T00:00:00.000Z',
      to: '2026-09-26T00:00:00.000Z',
    };
    const row = productToLedgerRow(wire({
      verdict: 'observed_record_low',
      observations: { count: 4, from: observed.from, to: observed.to },
      signal: { kind: 'observed_record_low', observed },
    }));
    const from = formatShortDate(observed.from);
    const to = formatShortDate(observed.to);
    assert.match(row.verdictLabel, /^Lowest observed/);
    assert.match(row.verdictLabel, new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(row.verdictLabel, new RegExp(to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.doesNotMatch(row.verdictLabel, /all[- ]time/i);
    assert.doesNotMatch(row.verdictLabel, /90-day/);
    assert.equal(row.trendArrow, 'down');
  });

  it('keeps a flagged row — flagged is not removed', () => {
    const row = productToLedgerRow(wire({
      suspect: true,
      verdict: 'advertised_only',
      claim: { type: 'SPECIAL', regularCents: 500, savePercent: 90 },
      cents: { current: 50, regular: 500, promo: 50, member: null },
    }));
    assert.equal(row.suspect, true);
    assert.equal(orderLedgerRows([row], 'unit').length, 1);
    assert.equal(orderLedgerRows([row], 'unit')[0].suspect, true);
  });
});

describe('orderLedgerRows', () => {
  it('pins unrankable unit prices below rankable ones, cheapest rankable first', () => {
    const garbage = productToLedgerRow(wire({
      id: 'g',
      comparative: { cents: 0, measure: null, display: '$0.00 / null' },
    }));
    const dear = productToLedgerRow(wire({
      id: 'dear',
      comparative: { cents: 250, measure: '100g', display: '$2.50 / 100g' },
    }));
    const missing = productToLedgerRow(wire({ id: 'missing', comparative: null }));
    const cheap = productToLedgerRow(wire({
      id: 'cheap',
      comparative: { cents: 99, measure: '100g', display: '$0.99 / 100g' },
    }));
    const input = [garbage, dear, missing, cheap];
    const ordered = orderLedgerRows(input, 'unit');
    assert.deepEqual(ordered.map(r => r.productId), ['cheap', 'dear', 'g', 'missing']);
    assert.equal(input[0].productId, 'g', 'input order is not mutated');
  });

  it('preserves server order unless the explicit unit sort is asked for', () => {
    const a = productToLedgerRow(wire({ id: 'a', comparative: null }));
    const b = productToLedgerRow(wire({
      id: 'b',
      comparative: { cents: 10, measure: '1ea', display: '$0.10 / 1ea' },
    }));
    assert.deepEqual(orderLedgerRows([a, b]).map(r => r.productId), ['a', 'b']);
    assert.deepEqual(orderLedgerRows([a, b], 'server').map(r => r.productId), ['a', 'b']);
  });
});
