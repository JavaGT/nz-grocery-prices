import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, docListeners, findById, findByText, flush } from './fake-dom.js';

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
const api = {
  productHistory: async () => ({
    points: [
      { at: '2026-08-01T00:00:00Z', cents: 549 },
      { at: '2026-08-05T00:00:00Z', cents: 499 },
    ],
  }),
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

describe('detail-dialog memory (synthetic DOM)', () => {
  beforeEach(resetFakeDom);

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
