import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, findByText, flush } from './fake-dom.js';

installFakeDom();
const { renderWatchlist } = await import('../../public/views/watchlist.js');
const { renderSaved } = await import('../../public/views/saved.js');

const ENTRY = { id: 'w1', label: 'Butter', targetKind: 'product', currentPrice: 549, productId: 'p:1' };
const SEARCH = { id: 's1', name: 'Butter', queryText: 'butter', createdAt: '2026-09-01T00:00:00Z' };

const boom = () => { const e = new Error('500'); throw e; };
const unauthorized = () => { const e = new Error('401'); e.isAuthError = true; throw e; };

describe('failed destructive row actions (#28)', () => {
  beforeEach(resetFakeDom);

  it('watchlist Remove: a failed remove keeps the row and shows visible feedback', async () => {
    const c = document.createElement('div');    renderWatchlist(c, { watchlist: async () => [ENTRY], removeWatch: boom });
    await flush();
    findByText(c, 'Remove').dispatch('click');
    await flush();
    assert.ok(findByText(c, 'Remove'), 'row must survive a failed remove');
    assert.ok(findByText(c, 'Couldn\u2019t remove'), 'failure message visible');
  });

  it('watchlist Remove: success still removes the row', async () => {
    const c = document.createElement('div');
    renderWatchlist(c, { watchlist: async () => [ENTRY], removeWatch: async () => {} });
    await flush();
    findByText(c, 'Remove').dispatch('click');
    await flush();
    assert.equal(findByText(c, 'Remove'), null, 'row removed on success');
  });

  it('watchlist Remove: a 401 adds no row error (global sign-in flow takes over)', async () => {
    const c = document.createElement('div');
    renderWatchlist(c, { watchlist: async () => [ENTRY], removeWatch: unauthorized });
    await flush();
    findByText(c, 'Remove').dispatch('click');
    await flush();
    assert.equal(findByText(c, 'Couldn\u2019t remove'), null);
  });

  it('saved Delete: a failed delete keeps the row and shows visible feedback', async () => {
    const c = document.createElement('div');
    renderSaved(c, { savedSearches: async () => [SEARCH], deleteSearch: boom });
    await flush();
    findByText(c, 'Delete').dispatch('click');
    await flush();
    assert.ok(findByText(c, 'Delete'), 'row must survive a failed delete');
    assert.ok(findByText(c, 'Couldn\u2019t delete'), 'failure message visible');
  });

  it('saved Delete: success still removes the row', async () => {
    const c = document.createElement('div');
    renderSaved(c, { savedSearches: async () => [SEARCH], deleteSearch: async () => {} });
    await flush();
    findByText(c, 'Delete').dispatch('click');
    await flush();
    assert.equal(findByText(c, 'Delete'), null, 'row removed on success');
  });
});
