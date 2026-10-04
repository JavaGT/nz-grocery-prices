// Watch list rows are Ledger rows (#234). The view feeds listing-shaped
// evidence through productToLedgerRow and the real ledger table — it does
// not invent a second price grammar. A row with no evidence stays visible
// as an explicit missing state (words + glyph), with Remove still on the row.

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, flush, walk, textOf } from './fake-dom.js';
import { formatCents } from '../../public/utils/format.js';

installFakeDom();
const { renderWatchlist } = await import('../../public/views/watchlist.js');

const EM = '\u2014';
const MISSING_GLYPH = '\u2205';

function buttons(root, text) {
  const hits = [];
  walk(root, n => {
    if (n.tagName === 'BUTTON' && textOf(n) === text) hits.push(n);
  });
  return hits;
}

function byClass(root, name) {
  const hits = [];
  walk(root, n => { if (n.classList?.contains(name)) hits.push(n); });
  return hits;
}

const EVIDENCE = {
  id: 'woolworths:1',
  name: 'Anchor Milk',
  retailerId: 'woolworths',
  retailerName: 'Woolworths',
  cents: { current: 350, regular: 499, promo: 350, member: null },
  claim: { type: 'SPECIAL', regularCents: 499, savePercent: 29.8, saveCents: 149, memberOnly: false },
  signal: { kind: 'history_drop', baselineCents: 499, dropPercent: 29.8, observed: null },
  verdict: 'history_drop',
  observations: {
    count: 4,
    from: '2026-08-27T00:00:00.000Z',
    to: '2026-09-26T00:00:00.000Z',
  },
  observedAt: '2026-09-26T00:00:00.000Z',
  comparative: null,
  suspect: false,
};

describe('watchlist view (#234)', () => {
  beforeEach(resetFakeDom);

  it('renders listing evidence as a ledger row, and a missing row as words plus a glyph', async () => {
    const c = document.createElement('div');
    const entries = [
      {
        id: 7,
        label: 'Anchor Milk',
        created_at: '2026-09-02T00:00:00Z',
        target_kind: 'product',
        target_id: 'woolworths:1',
        evidence: EVIDENCE,
      },
      {
        id: 3,
        label: 'Gone Milk',
        created_at: '2026-08-01T00:00:00Z',
        target_kind: 'product',
        target_id: 'woolworths:gone',
        evidence: null,
      },
    ];
    renderWatchlist(c, { watchlist: async () => entries, removeWatch: async () => {} });
    await flush();

    assert.equal(byClass(c, 'ledger').length, 1, 'one ledger table, not a copied card list');
    const text = textOf(c);
    assert.match(text, /Price drop/, 'verdict words from the ledger row');
    assert.match(text, /4 obs/, 'observation count');
    assert.ok(text.includes(formatCents(350)), 'pay price');
    assert.match(text, /Missing from record/, 'null evidence is an explicit missing state');
    assert.ok(text.includes(MISSING_GLYPH), 'missing state has a glyph, not colour alone');
    assert.ok(text.includes('Gone Milk'), 'the missing watch stays visible');
    assert.equal(buttons(c, 'Remove').length, 2, 'Remove on every row');
    assert.equal(text.includes('Shelf'), false);
    assert.ok(text.includes(EM) || text.includes('Missing from record'));
  });

  it('renders no Add column — the watchlist has no basket wiring to promise (#249)', async () => {
    const c = document.createElement('div');
    const entries = [{
      id: 7,
      label: 'Anchor Milk',
      created_at: '2026-09-02T00:00:00Z',
      target_kind: 'product',
      target_id: 'woolworths:1',
      evidence: EVIDENCE,
    }];
    renderWatchlist(c, { watchlist: async () => entries, removeWatch: async () => {} });
    await flush();

    assert.equal(buttons(c, '+ Add').length, 0, 'no dead add button on watchlist rows');
    assert.equal(buttons(c, 'No price').length, 0, 'no disabled no-price button either');
    const headers = [];
    walk(c, n => { if (n.tagName === 'TH') headers.push(textOf(n)); });
    assert.equal(headers.includes('Add'), false, 'the header column is gone too');
  });
});
