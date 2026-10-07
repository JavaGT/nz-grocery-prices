// Freshness is AGE of the OBSERVATION, never of the verdict calculation
// (#259). The deals view used to map observedAt from deal.calculatedAt — the
// materialisation instant — so a stale observation freshly re-judged showed a
// green "Fresh" dot. The card must derive freshness from signal.observed.to
// (the last observation the verdict judged); advertised-only rows carry no
// observation stamp and must show the honest "Unknown", not the calc time.

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, walk, flush } from './fake-dom.js';

installFakeDom();
const { renderDeals } = await import('../../public/views/deals.js');

const NOW = Date.now();
const daysAgo = d => new Date(NOW - d * 86400000).toISOString();

function deal({ observedTo, calculatedAt }) {
  return {
    product: { id: 'p:1', name: 'Corner-brand butter 500g', brand: null, category: null, imageUrl: null },
    priceContext: { retailerId: 'newworld', retailerName: 'New World', storeId: 'nw:1', storeName: 'New World Test' },
    signal: {
      kind: 'history_drop', policy: 'public', dropPercent: 18, baselineCents: 500,
      currentCents: 410, suspect: false,
      observed: observedTo ? { sampleCount: 4, from: daysAgo(20), to: observedTo } : null,
      savingsText: '18% below baseline',
    },
    claim: null,
    cents: { regular: 500, current: 410 },
    calculatedAt,
  };
}

function titles(root) {
  const hits = [];
  // The fake DOM stores attributes in attrs — no property reflection — so
  // the freshness label is read via getAttribute, never `.title`.
  walk(root, n => { if (n.classList?.contains('pc-freshness-dot')) hits.push(n.getAttribute('title')); });
  return hits;
}

describe('deals freshness is observation age, not calc age (#259)', () => {
  beforeEach(resetFakeDom);

  it('a stale observation freshly re-judged shows >14d old, not Fresh', async () => {
    const container = document.createElement('div');
    const api = {
      deals: async () => ({
        historyBacked: [deal({ observedTo: daysAgo(20), calculatedAt: daysAgo(0.2) })],
        advertised: [],
        archiveFreshness: null,
      }),
    };
    renderDeals(container, api);
    await flush();

    const labels = titles(container);
    assert.equal(labels.length, 1);
    assert.equal(labels[0], '>14d old',
      'freshness must come from signal.observed.to, never calculatedAt');
  });

  it('an advertised-only row with no observation stamp shows Unknown, not the calc time', async () => {
    const container = document.createElement('div');
    const api = {
      deals: async () => ({
        historyBacked: [],
        advertised: [deal({ observedTo: null, calculatedAt: daysAgo(0.1) })],
        archiveFreshness: null,
      }),
    };
    renderDeals(container, api);
    await flush();

    const labels = titles(container);
    assert.equal(labels.length, 1);
    assert.equal(labels[0], 'Unknown',
      'no observation stamp means no freshness claim');
  });
});
