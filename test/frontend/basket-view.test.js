// Basket mode on the Ledger (#231). Renders the real browse view: add is a
// row affordance, the panel is not a nav surface, totals are payCents × qty.

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, walk, flush } from './fake-dom.js';
import { formatCents } from '../../public/utils/format.js';

installFakeDom();
globalThis.history = { replaceState() {}, pushState() {} };
globalThis.location = { hash: '' };

const { renderBrowse } = await import('../../public/views/browse.js');

function page(products) {
  return { products, total: products.length, limit: 42, offset: 0 };
}

function product(overrides) {
  return {
    id: 'woolworths:milk',
    name: 'Anchor Milk',
    retailerId: 'woolworths',
    retailerName: 'Woolworths',
    storeName: 'Manukau',
    cents: { current: 350 },
    claim: null,
    ...overrides,
  };
}

const milk = product({});
const bread = product({
  id: 'woolworths:bread',
  name: 'Tip Top',
  cents: { current: 200 },
});
const unpriced = product({
  id: 'woolworths:mystery',
  name: 'Unpriced',
  cents: { current: null },
});
const pak = product({
  id: 'paknsave:value',
  name: 'Value Milk',
  retailerId: 'paknsave',
  retailerName: "PAK'nSAVE",
  storeName: 'Albany',
  cents: { current: 300 },
});

function textOf(node) {
  let out = node.tagName === '#text' ? node.attrs.text || '' : '';
  for (const c of node.children) out += textOf(c);
  return out;
}

function findClass(root, cls) {
  let hit = null;
  walk(root, n => { if (!hit && n.classList?.contains(cls)) hit = n; });
  return hit;
}

function findAria(root, label) {
  let hit = null;
  walk(root, n => { if (!hit && n.getAttribute?.('aria-label') === label) hit = n; });
  return hit;
}

function findButton(root, text) {
  let hit = null;
  walk(root, n => {
    if (n.tagName === 'BUTTON' && textOf(n).includes(text)) hit = n;
  });
  return hit;
}

function findLine(strip, name) {
  let hit = null;
  walk(strip, n => {
    if (!hit && n.classList?.contains('basket-line') && textOf(n).includes(name)) hit = n;
  });
  return hit;
}

function openBasket(root) {
  const toggle = findClass(root, 'basket-toggle');
  assert.ok(toggle, 'basket toggle rendered');
  if (toggle.getAttribute('aria-pressed') !== 'true') toggle.dispatch('click');
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');
  const strip = findClass(root, 'basket-strip');
  assert.ok(strip, 'basket panel open');
  return strip;
}

describe('basket mode on the Ledger (#231)', () => {
  beforeEach(() => {
    resetFakeDom();
    globalThis.location.hash = '';
  });

  it('adds two pay-priced rows, steps qty, removes, and clears — null pay cannot be added', async () => {
    const urls = [];
    globalThis.history.replaceState = (_s, _t, url) => { urls.push(String(url)); };
    const c = document.createElement('div');
    renderBrowse(c, { products: () => Promise.resolve(page([milk, bread, unpriced])) }, {});
    await flush();

    const addMilk = findAria(c, 'Add Anchor Milk to basket');
    const addBread = findAria(c, 'Add Tip Top to basket');
    const addUnpriced = findAria(c, 'Add Unpriced to basket');
    assert.ok(addMilk);
    assert.ok(addBread);
    assert.equal(addMilk.tagName, 'BUTTON');
    assert.match(textOf(addMilk), /\+/);
    assert.match(textOf(addMilk), /Add/);
    assert.equal(addMilk.classList.contains('hide'), false, 'add is visible, not hover-only');
    assert.ok(addUnpriced.getAttribute('disabled') != null, 'null pay cannot be added');
    assert.match(addUnpriced.getAttribute('title') || '', /pay price/i);
    assert.match(addUnpriced.getAttribute('title') || '', /cannot add/i);

    addUnpriced.dispatch('click');
    addMilk.dispatch('click');
    addBread.dispatch('click');
    const strip = openBasket(c);

    assert.ok(textOf(strip).includes('Anchor Milk'));
    assert.ok(textOf(strip).includes('Tip Top'));
    assert.equal(textOf(strip).includes('Unpriced'), false);
    assert.match(textOf(strip), /Sum of added prices/);
    const total = findClass(strip, 'basket-total');
    assert.ok(total.classList.contains('basket-figure'), 'tabular figure class on the total');
    assert.equal(textOf(total), formatCents(550));

    findAria(strip, 'Increase quantity of Tip Top').dispatch('click');
    const stepped = findClass(c, 'basket-strip');
    assert.equal(textOf(findClass(stepped, 'basket-total')), formatCents(350 + 400));
    assert.equal(textOf(findClass(findLine(stepped, 'Tip Top'), 'basket-qty')), '2');

    findAria(stepped, 'Remove Anchor Milk').dispatch('click');
    const removed = findClass(c, 'basket-strip');
    assert.equal(textOf(removed).includes('Anchor Milk'), false);
    assert.equal(textOf(findClass(removed, 'basket-total')), formatCents(400));

    findAria(removed, 'Clear this store\'s basket').dispatch('click');
    const cleared = findClass(c, 'basket-strip');
    assert.match(textOf(cleared), /No lines yet/);
    assert.equal(findClass(cleared, 'basket-line'), null);
    assert.equal(findClass(cleared, 'basket-total'), null);
    assert.ok(urls.every(url => !url.includes('basket')), 'basket state is not written to the hash');
  });

  it('a non-empty basket does not merge another store\'s lines', async () => {
    const c = document.createElement('div');
    renderBrowse(c, { products: () => Promise.resolve(page([milk, pak])) }, {});
    await flush();
    findAria(c, 'Add Anchor Milk to basket').dispatch('click');
    const strip = openBasket(c);
    assert.equal(textOf(findClass(strip, 'basket-store')), 'Woolworths');
    assert.equal(textOf(findClass(strip, 'basket-total')), formatCents(350));

    const select = findAria(strip, 'Basket store');
    assert.ok(select, 'store selector');
    select.value = 'paknsave';
    select.dispatch('change');

    const pending = findClass(c, 'basket-strip');
    assert.match(textOf(pending), /Totals are not combined/);
    assert.equal(textOf(findClass(pending, 'basket-store')), 'Woolworths');
    assert.ok(textOf(pending).includes('Anchor Milk'));
    assert.equal(findClass(pending, 'basket-line') && textOf(findClass(pending, 'basket-line')).includes('Value Milk'), false);
    assert.equal(textOf(findClass(pending, 'basket-total')), formatCents(350));

    findButton(pending, 'Keep').dispatch('click');
    const kept = findClass(c, 'basket-strip');
    assert.equal(textOf(kept).includes('Totals are not combined'), false);
    assert.equal(textOf(findClass(kept, 'basket-store')), 'Woolworths');

    findAria(c, 'Add Value Milk to basket').dispatch('click');
    const blocked = findClass(c, 'basket-strip');
    assert.match(textOf(blocked), /Totals are not combined/);
    assert.equal(textOf(blocked).includes('Value Milk'), false);
    assert.equal(textOf(findClass(blocked, 'basket-total')), formatCents(350));

    findButton(blocked, 'Switch').dispatch('click');
    const switched = findClass(c, 'basket-strip');
    assert.equal(textOf(findClass(switched, 'basket-store')), "PAK'nSAVE");
    assert.ok(textOf(switched).includes('Value Milk'));
    assert.equal(textOf(switched).includes('Anchor Milk'), false);
    assert.equal(textOf(findClass(switched, 'basket-total')), formatCents(300));
  });

  it('changing the browse retailer filter does not switch the basket', async () => {
    const c = document.createElement('div');
    renderBrowse(c, {
      products: () => Promise.resolve(page([milk, pak])),
    }, {});
    await flush();
    findAria(c, 'Add Anchor Milk to basket').dispatch('click');
    openBasket(c);

    const filter = findAria(c, 'Filter by retailer');
    filter.value = 'paknsave';
    filter.dispatch('change');
    await flush();

    const strip = findClass(c, 'basket-strip');
    assert.equal(textOf(findClass(strip, 'basket-store')), 'Woolworths');
    assert.ok(textOf(strip).includes('Anchor Milk'));
    assert.equal(textOf(strip).includes('Value Milk'), false);
    assert.equal(textOf(findClass(strip, 'basket-total')), formatCents(350));
  });

  it('Market cards do not grow an add affordance', async () => {
    const c = document.createElement('div');
    renderBrowse(c, { products: () => Promise.resolve(page([milk])) }, { arrange: 'market' });
    await flush();
    assert.equal(findClass(c, 'ledger-add'), null);
    assert.equal(findAria(c, 'Add Anchor Milk to basket'), null);
  });
});
