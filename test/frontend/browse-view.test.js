import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, findByText, textOf, walk, flush } from './fake-dom.js';

installFakeDom();
// renderBrowse writes facet state back to the URL on every render; router
// behavior has its own tests — these stubs just keep pushState honest.
globalThis.history = { replaceState() {}, pushState() {} };
globalThis.location = { hash: '' };

const { renderBrowse } = await import('../../public/views/browse.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// A listing page shaped like GET /api/products: `total` rows sliced to the
// page limit, each row carrying the flat fields productToCard reads.
function listingPage(total, offset = 0, limit = 42) {
  const count = Math.max(0, Math.min(limit, total - offset));
  return {
    products: Array.from({ length: count }, (_, i) => ({
      id: `p:${offset + i}`,
      name: `Product ${offset + i}`,
      retailerId: 'test',
      cents: { current: 100 + offset + i },
      claim: null,
    })),
    total,
    limit,
    offset,
  };
}

function findTag(root, tag) {
  let hit = null;
  walk(root, n => { if (!hit && n.tagName === tag) hit = n; });
  return hit;
}

function findClass(root, cls) {
  let hit = null;
  walk(root, n => { if (!hit && n.classList?.contains(cls)) hit = n; });
  return hit;
}

describe('browse view (#199: pagination reachable)', () => {
  beforeEach(resetFakeDom);

  it('renders the Show more button once the first page is below total', async () => {
    const c = document.createElement('div');
    renderBrowse(c, { products: () => Promise.resolve(listingPage(100)) }, {});
    await flush();
    assert.ok(findByText(c, 'Show more (42 of 100)'), 'load-more button present');
  });

  it('Show more appends the next page from the loaded offset', async () => {
    const calls = [];
    const c = document.createElement('div');
    renderBrowse(c, {
      products: (params) => {
        calls.push(params);
        return Promise.resolve(listingPage(100, params.offset));
      },
    }, {});
    await flush();
    findByText(c, 'Show more').dispatch('click');
    await flush();
    assert.deepEqual(calls[1], { limit: 42, offset: 42 });
    assert.ok(findByText(c, 'Show more (84 of 100)'), 'appended page reflected in footer');
  });
});

describe('browse view (#200: search wired)', () => {
  beforeEach(resetFakeDom);

  it('typing in the search box re-queries with the typed text', async () => {
    const calls = [];
    const c = document.createElement('div');
    renderBrowse(c, {
      products: (params) => {
        calls.push(params);
        return Promise.resolve(listingPage(0));
      },
    }, {});
    await flush();
    const input = findTag(c, 'INPUT');
    assert.ok(input, 'search input rendered after the first load resolves');
    input.value = 'milk';
    input.dispatch('input');
    await sleep(350);
    const last = calls.at(-1);
    assert.equal(last.query, 'milk');
    assert.equal(last.offset, 0);
  });

  it('submitting the search form queries immediately with the input value', async () => {
    const calls = [];
    const c = document.createElement('div');
    renderBrowse(c, {
      products: (params) => {
        calls.push(params);
        return Promise.resolve(listingPage(0));
      },
    }, {});
    await flush();
    const input = findTag(c, 'INPUT');
    input.value = 'bread';
    findTag(c, 'FORM').dispatch('submit');
    await flush();
    assert.equal(calls.at(-1).query, 'bread');
  });
});

describe('browse view (review fixes: timer lifecycle)', () => {
  beforeEach(resetFakeDom);

  it('cleanup() cancels a pending debounce — no load after navigating away', async () => {
    const calls = [];
    const c = document.createElement('div');
    const view = renderBrowse(c, {
      products: (params) => {
        calls.push(params);
        return Promise.resolve(listingPage(0));
      },
    }, {});
    await flush();
    const input = findTag(c, 'INPUT');
    input.value = 'milk';
    input.dispatch('input');
    view.cleanup();
    await sleep(350);
    assert.equal(calls.length, 1, 'only the initial load ran');
  });

  it('a query typed during an in-flight load is applied when it settles', async () => {
    const calls = [];
    const c = document.createElement('div');
    renderBrowse(c, {
      products: (params) => {
        calls.push(params);
        // Keep the second load in flight long enough for a fresh debounce
        // to fire against state.loading.
        return calls.length === 2
          ? new Promise(res => setTimeout(() => res(listingPage(0)), 500))
          : Promise.resolve(listingPage(0));
      },
    }, {});
    await flush();
    const input = findTag(c, 'INPUT');
    input.value = 'quick';
    input.dispatch('input');
    await sleep(400); // load #2 (slow) is now in flight
    input.value = 'milk';
    input.dispatch('input');
    await sleep(700); // debounce fires mid-flight, then the follow-up load
    assert.ok(calls.length >= 3, 'follow-up load ran');
    assert.equal(calls.at(-1).query, 'milk', 'latest query wins');
  });

  it('a blocked Show-more click during an in-flight append cannot corrupt the grid (7d2e008 review)', async () => {
    const calls = [];
    const c = document.createElement('div');
    renderBrowse(c, {
      products: (params) => {
        calls.push(params.offset);
        // Keep the first append in flight long enough for a second
        // Show-more click to arrive against state.loading.
        return calls.length === 2
          ? new Promise(res => setTimeout(() => res(listingPage(100, params.offset)), 300))
          : Promise.resolve(listingPage(100, params.offset));
      },
    }, {});
    await flush();
    findByText(c, 'Show more').dispatch('click'); // append in flight
    findByText(c, 'Show more').dispatch('click'); // blocked mid-flight
    await sleep(600);
    // The blocked append must be dropped, not re-driven as a fresh
    // non-append page at the advanced offset (which collapsed the grid to
    // page 2 and re-appended duplicates on the next click).
    assert.deepEqual(calls, [0, 42], 'no third fetch fired');
    assert.ok(findByText(c, 'Product 0'), 'page 1 rows survive');
    assert.ok(findByText(c, 'Product 83'), 'both pages rendered');
  });

  it('submitting does not double-fetch when a debounce is pending', async () => {
    const calls = [];
    const c = document.createElement('div');
    renderBrowse(c, {
      products: (params) => {
        calls.push(params);
        return Promise.resolve(listingPage(0));
      },
    }, {});
    await flush();
    const input = findTag(c, 'INPUT');
    input.value = 'bread';
    input.dispatch('input');
    findTag(c, 'FORM').dispatch('submit');
    await sleep(400);
    assert.equal(calls.length, 2, 'initial load + submit only');
  });
});

describe('browse arrangement (#230: Ledger default, Market toggle)', () => {
  beforeEach(resetFakeDom);

  it('defaults to a ruled ledger table and says insufficient data out loud', async () => {
    const c = document.createElement('div');
    renderBrowse(c, { products: () => Promise.resolve(listingPage(1)) }, {});
    await flush();
    assert.ok(findTag(c, 'TABLE'), 'ledger is a table');
    assert.ok(findByText(c, 'Insufficient data'));
    assert.equal(findClass(c, 'product-card'), null, 'cards are the Market arrangement, not the default');
  });

  it('Market is the same records as image cards, and the choice is written to the hash', async () => {
    const hashes = [];
    globalThis.history.replaceState = (_state, _title, url) => { hashes.push(String(url)); };
    const c = document.createElement('div');
    renderBrowse(c, { products: () => Promise.resolve(listingPage(2)) }, {});
    await flush();
    findByText(c, 'Market').dispatch('click');
    assert.equal(findTag(c, 'TABLE'), null);
    assert.ok(findClass(c, 'product-card'));
    assert.ok(hashes.some(h => h.includes('arrange=market')), 'Market persists in the browse hash');
    findByText(c, 'Ledger').dispatch('click');
    assert.ok(findTag(c, 'TABLE'));
    assert.equal(String(hashes.at(-1)).includes('arrange=market'), false);
  });

  it('opens Market when the hash already asks for it', async () => {
    const c = document.createElement('div');
    renderBrowse(c, { products: () => Promise.resolve(listingPage(1)) }, { arrange: 'market' });
    await flush();
    assert.equal(findTag(c, 'TABLE'), null);
    assert.ok(findClass(c, 'product-card'));
  });
});

describe('browse basket toggle (#231: mode on the Ledger, not a nav item)', () => {
  beforeEach(resetFakeDom);

  it('places a Basket toggle beside the arrangement toggle and does not route to it', async () => {
    const urls = [];
    globalThis.history.replaceState = (_state, _title, url) => { urls.push(String(url)); };
    const c = document.createElement('div');
    renderBrowse(c, { products: () => Promise.resolve(listingPage(1)) }, {});
    await flush();

    const header = findClass(c, 'browse-header');
    const arrange = findClass(header, 'arrange-toggle');
    const toggle = findClass(header, 'basket-toggle');
    assert.ok(arrange);
    assert.ok(toggle, 'Basket toggle is in the browse header');
    assert.equal(toggle.tagName, 'BUTTON');
    assert.match(textOf(toggle), /Basket/);
    assert.equal(toggle.parentNode, header);
    assert.notEqual(toggle.parentNode, arrange, 'beside the arrange toggle, not a third arrangement');
    const arrangeLabels = arrange.children.filter(n => n.tagName === 'BUTTON').map(n => textOf(n));
    assert.deepEqual(arrangeLabels, ['Ledger', 'Market']);

    let basketLink = null;
    walk(c, n => {
      const href = n.getAttribute?.('href') || '';
      if (n.tagName === 'A' && /basket/i.test(href)) basketLink = n;
    });
    assert.equal(basketLink, null, 'basket is not a nav destination in the rendered header');

    toggle.dispatch('click');
    assert.equal(toggle.getAttribute('aria-pressed'), 'true');
    assert.ok(findClass(c, 'basket-strip'), 'toggle reveals the panel');
    assert.ok(urls.length > 0);
    assert.ok(urls.every(url => url.startsWith('#browse') && !url.includes('basket')));
  });
});
