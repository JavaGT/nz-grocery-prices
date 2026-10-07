// The deals empty state must not claim "collection in progress" off a
// `stale` field — the server deleted it (#58, #274). Staleness is signalled
// truthfully by the archiveFreshness banner, so a payload that still carries
// `stale: true` must be ignored, and zero deals always renders the plain
// filter empty state.

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, walk, flush } from './fake-dom.js';

installFakeDom();
const { renderDeals } = await import('../../public/views/deals.js');

function headings(root) {
  const hits = [];
  walk(root, n => { if (/^H[1-6]$/.test(n.tagName || '')) hits.push(n.textContent); });
  return hits;
}

describe('deals view empty state (#274)', () => {
  beforeEach(resetFakeDom);

  it('renders the plain filter empty state when zero deals, ignoring a legacy stale flag', async () => {
    const container = document.createElement('div');
    const api = {
      deals: async () => ({
        historyBacked: [],
        advertised: [],
        archiveFreshness: null,
        stale: true, // deleted server-side in #58 — must not resurrect the dead branch
      }),
    };
    renderDeals(container, api);
    await flush();

    const text = [];
    walk(container, n => { if (n.textContent) text.push(n.textContent); });
    const all = text.join(' ');
    assert.ok(all.includes('No deals match your filters'), 'plain empty state renders');
    assert.ok(!all.includes('collection in progress'), 'dead stale branch never renders');
    assert.ok(headings(container).includes('No current deals'));
  });
});
