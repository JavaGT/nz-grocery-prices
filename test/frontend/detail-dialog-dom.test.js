import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, docListeners, findById, findByText, flush, walk } from './fake-dom.js';

installFakeDom();
const { openDetailDialog } = await import('../../public/components/detail-dialog.js');

const OFFER = {
  productId: 'paknsave:1',
  productName: 'Test Butter',
  retailer: 'paknsave',
  storeName: 'Test store',
  currentCents: 549,
  regularCents: 699,
  observedAt: '2026-09-01T00:00:00Z',
};

// The history endpoint returns `series` (one per store context), each point a
// scalar effective price — NOT the flat `points` this view used to read (#151).
let historyResponse = {
  series: [{
    contextId: 1, retailerId: 'paknsave', storeId: 'paknsave:royaloak', storeName: 'Royal Oak',
    points: [
      { at: '2026-08-01T00:00:00Z', cents: 549, kind: 'regular', promotion: null, comparative: null },
      { at: '2026-08-05T00:00:00Z', cents: 499, kind: 'promo', promotion: { type: 'SPECIAL', savePercent: 9 }, comparative: null },
    ],
  }],
};

const api = {
  productHistory: async () => historyResponse,
};

function openDetail() {
  openDetailDialog({ ...OFFER }, api);
  return findById(document.body, 'detail-dialog');
}
async function openHistory() {
  const dialog = openDetail();
  const btn = findByText(dialog, 'View price history');
  btn.dispatch('click');
  await flush(); // detail close event + history fetch + render
  return findById(document.body, 'history-dialog');
}

/** Every raw innerHTML string in the dialog subtree (svg, table header). */
function innerHtmlStrings(root) {
  const out = [];
  walk(root, n => { if (n.innerHTML) out.push(n.innerHTML); });
  return out;
}

describe('detail-dialog memory (synthetic DOM)', () => {
  beforeEach(() => {
    resetFakeDom();
    historyResponse = {
      series: [{
        contextId: 1, retailerId: 'paknsave', storeId: 'paknsave:royaloak', storeName: 'Royal Oak',
        points: [
          { at: '2026-08-01T00:00:00Z', cents: 549, kind: 'regular', promotion: null, comparative: null },
          { at: '2026-08-05T00:00:00Z', cents: 499, kind: 'promo', promotion: { type: 'SPECIAL', savePercent: 9 }, comparative: null },
        ],
      }],
    };
  });

  it('history dialog removes itself from the DOM when closed', async () => {
    const history = await openHistory();
    assert.ok(history, 'history dialog opened');
    assert.equal(findById(document.body, 'history-dialog'), history);
    history.close();
    await flush();
    assert.equal(findById(document.body, 'history-dialog'), null,
      'closed history dialog must not stay attached to <body>');
  });

  it('opening a second history dialog retires the first without dropping the second', async () => {
    const first = await openHistory();
    const second = await openHistory(); // loadHistory closes `first` on the way in
    await flush(); // first's late close event
    assert.equal(findById(document.body, 'history-dialog'), second,
      'the second dialog must still be in the DOM');
    assert.notEqual(first, second);
    second.close();
    await flush();
    assert.equal(findById(document.body, 'history-dialog'), null);
  });

  it('opening a detail dialog over an existing one tears down the old keydown listener', async () => {
    const first = openDetail();
    assert.equal((docListeners.get('keydown') || []).length, 1);
    const second = openDetail(); // existing.close() + remove()
    await flush();
    assert.equal(findById(document.body, 'detail-dialog'), second);
    assert.equal((docListeners.get('keydown') || []).length, 1,
      'exactly one document keydown listener must survive');
    assert.equal(first.parentNode, null);
  });

  it('escape closes the detail dialog and leaves zero keydown listeners', async () => {
    openDetail();
    for (const fn of [...(docListeners.get('keydown') || [])]) {
      fn({ key: 'Escape' });
    }
    await flush();
    assert.equal(findById(document.body, 'detail-dialog'), null);
    assert.equal((docListeners.get('keydown') || []).length, 0);
  });
});

describe('history view renders the series the API actually returns (#151)', () => {
  beforeEach(resetFakeDom);

  it('draws a real sparkline for two or more observations', async () => {
    const history = await openHistory();
    const svgs = innerHtmlStrings(history).filter(h => h.includes('<svg'));
    assert.equal(svgs.length, 1, 'one series => one sparkline');
    assert.match(svgs[0], /<polyline points="/, 'polyline geometry is emitted');
    assert.equal(svgs[0].includes('NaN'), false, 'sparkline geometry must never be NaN');
    // The retailer's claim is surfaced verbatim, never re-derived.
    assert.ok(findByText(history, 'SPECIAL'), 'typed promotion quoted');
    // A single table row per observation.
    const rows = [];
    walk(history, n => { if (n.tagName === 'TR') rows.push(n); });
    assert.equal(rows.length, 2, 'both observations listed');
  });

  it('renders an honest "one observation, no trend" instead of a NaN sparkline', async () => {
    historyResponse = {
      series: [{
        contextId: 1, retailerId: 'paknsave', storeId: 'paknsave:royaloak', storeName: 'Royal Oak',
        points: [{ at: '2026-08-01T00:00:00Z', cents: 549, kind: 'regular', promotion: null, comparative: null }],
      }],
    };
    const history = await openHistory();
    const html = innerHtmlStrings(history);
    assert.equal(html.some(h => h.includes('<svg')), false, 'no broken chart for one point');
    assert.equal(html.some(h => h.includes('NaN')), false, 'no NaN anywhere in the render');
    assert.ok(findByText(history, 'no trend yet'), 'the honest verdict is shown');
    assert.ok(findByText(history, 'One observation'), 'says why there is no trend');
    // The lone observation is still listed.
    const rows = [];
    walk(history, n => { if (n.tagName === 'TR') rows.push(n); });
    assert.equal(rows.length, 1);
  });

  it('never merges two store contexts into one line', async () => {
    historyResponse = {
      series: [
        {
          contextId: 1, retailerId: 'paknsave', storeId: 'paknsave:royaloak', storeName: 'Royal Oak',
          points: [
            { at: '2026-08-01T00:00:00Z', cents: 549, kind: 'regular', promotion: null, comparative: null },
            { at: '2026-08-05T00:00:00Z', cents: 499, kind: 'promo', promotion: null, comparative: null },
          ],
        },
        {
          contextId: 2, retailerId: 'woolworths', storeId: 'woolworths:online', storeName: 'Woolworths Online',
          points: [
            { at: '2026-08-02T00:00:00Z', cents: 399, kind: 'regular', promotion: null, comparative: null },
            { at: '2026-08-06T00:00:00Z', cents: 379, kind: 'promo', promotion: null, comparative: null },
          ],
        },
      ],
    };
    const history = await openHistory();
    const svgs = innerHtmlStrings(history).filter(h => h.includes('<svg'));
    assert.equal(svgs.length, 2, 'each store is its own series');
    assert.ok(findByText(history, 'Royal Oak'), 'first store labelled');
    assert.ok(findByText(history, 'Woolworths Online'), 'second store labelled');
  });

  it('renders the empty state only when the API returns no series', async () => {
    historyResponse = { series: [] };
    const history = await openHistory();
    assert.ok(findByText(history, 'No price history available yet'), 'empty state shown');
    assert.equal(innerHtmlStrings(history).some(h => h.includes('<svg')), false);
  });
});
