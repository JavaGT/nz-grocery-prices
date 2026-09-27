// The record-low card label must be record-scoped and carry the ACTUAL
// observed bounds (#178): "Lowest observed · <from>–<to>", never "All-time
// low". This renders the real deals view through the shared fake DOM with an
// API-shaped observed_record_low deal, exercising views/deals.js ->
// components/card.js end to end.

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, walk, flush } from './fake-dom.js';

installFakeDom();
const { renderDeals } = await import('../../public/views/deals.js');
const { formatShortDate } = await import('../../public/utils/format.js');

function signalLabels(root) {
  const hits = [];
  walk(root, n => { if (n.classList?.contains('pc-signal')) hits.push(n.textContent); });
  return hits;
}

function deal(kind, observed) {
  return {
    product: { id: 'freshchoice:1', name: 'Cadbury Bar Caramilk 45g', brand: 'Cadbury', category: 'Snacks', imageUrl: null },
    priceContext: { retailerId: 'freshchoice', retailerName: 'FreshChoice', storeId: 'freshchoice:avondale', storeName: 'FreshChoice Avondale' },
    signal: { kind, policy: 'public', dropPercent: 59, baselineCents: 243, currentCents: 100, suspect: false, observed, savingsText: 'Lowest observed' },
    claim: null,
    cents: { regular: null, current: 100 },
    calculatedAt: '2026-09-20T15:30:02.565Z',
  };
}

describe('deals view record-low label (#178)', () => {
  beforeEach(resetFakeDom);

  it('renders "Lowest observed · <from>–<to>" from the signal evidence', async () => {
    const from = '2026-09-05T12:00:00.000Z';
    const to = '2026-09-20T12:00:00.000Z';
    const container = document.createElement('div');
    const api = {
      deals: async () => ({
        historyBacked: [deal('observed_record_low', { sampleCount: 3, from, to })],
        advertised: [],
        archiveFreshness: null,
      }),
    };
    renderDeals(container, api);
    await flush();

    const labels = signalLabels(container);
    assert.equal(labels.length, 1);
    const expected = `Lowest observed \u00b7 ${formatShortDate(from)}\u2013${formatShortDate(to)}`;
    assert.equal(labels[0], expected);
    assert.notEqual(labels[0], 'All-time low');
    // The range is the signal's own evidence, not a fixed string.
    assert.ok(labels[0].includes(formatShortDate(from)));
    assert.ok(labels[0].includes(formatShortDate(to)));
  });

  it('falls back to a bare record-low label without evidence and keeps other kinds', async () => {
    const container = document.createElement('div');
    const api = {
      deals: async () => ({
        historyBacked: [
          deal('observed_record_low', null),
          deal('history_drop', { sampleCount: 4, from: '2026-08-27T12:00:00.000Z', to: '2026-09-20T12:00:00.000Z' }),
        ],
        advertised: [{ ...deal('advertised_only', null), claim: { type: 'SPECIAL', savePercent: 20 } }],
        archiveFreshness: null,
      }),
    };
    renderDeals(container, api);
    await flush();

    const labels = signalLabels(container).sort();
    assert.deepEqual(labels, ['Lowest observed', 'On special', 'Price drop']);
  });
});
