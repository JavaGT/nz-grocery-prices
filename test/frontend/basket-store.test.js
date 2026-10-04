// Basket state (#231). Pure — no DOM, no window. A basket is an intent list:
// pay price and name are snapshotted at add time, totals are payCents × qty
// for one store only. Unit price is never an input.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createBasketStore } from '../../public/utils/basket-store.js';

function memoryStorage(seed = {}) {
  const data = { ...seed };
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key, value) {
      data[key] = String(value);
    },
    dump() {
      return data;
    },
  };
}

function addMilk(basket, payCents = 350) {
  return basket.add({
    storeId: 'woolworths',
    productId: 'woolworths:milk',
    name: 'Anchor Milk',
    payCents,
    label: 'Woolworths',
  });
}

describe('createBasketStore', () => {
  it('adds a line and totals payCents × qty for the active store', () => {
    const basket = createBasketStore({ storage: memoryStorage() });
    const result = addMilk(basket);
    assert.equal(result.ok, true);
    assert.equal(basket.activeStoreId(), 'woolworths');
    assert.equal(basket.label(), 'Woolworths');
    assert.deepEqual(basket.items(), [
      { productId: 'woolworths:milk', name: 'Anchor Milk', payCents: 350, qty: 1 },
    ]);
    assert.equal(basket.totalCents(), 350);
    assert.equal(basket.hasItems(), true);
  });

  it('a second add increments qty and keeps the snapshotted pay price and name', () => {
    const basket = createBasketStore({ storage: memoryStorage() });
    addMilk(basket, 350);
    const again = basket.add({
      storeId: 'woolworths',
      productId: 'woolworths:milk',
      name: 'Anchor Milk 2L',
      payCents: 999,
      label: 'Woolworths',
    });
    assert.equal(again.ok, true);
    assert.equal(basket.items()[0].qty, 2);
    assert.equal(basket.items()[0].payCents, 350, 're-add must not refresh the price');
    assert.equal(basket.items()[0].name, 'Anchor Milk');
    assert.equal(basket.totalCents(), 700);
  });

  it('inc, dec, setQty, remove, and clear stay on payCents × qty', () => {
    const basket = createBasketStore({ storage: memoryStorage() });
    addMilk(basket, 100);
    basket.add({
      storeId: 'woolworths',
      productId: 'woolworths:bread',
      name: 'Tip Top',
      payCents: 250,
      label: 'Woolworths',
    });
    assert.equal(basket.inc('woolworths:bread').ok, true);
    assert.equal(basket.totalCents(), 100 + 500);
    assert.equal(basket.setQty('woolworths:milk', 3).ok, true);
    assert.equal(basket.totalCents(), 300 + 500);
    assert.equal(basket.dec('woolworths:bread').ok, true);
    assert.equal(basket.items().find(i => i.productId === 'woolworths:bread').qty, 1);
    assert.equal(basket.dec('woolworths:bread').ok, true);
    assert.equal(basket.items().some(i => i.productId === 'woolworths:bread'), false);
    assert.equal(basket.remove('woolworths:milk').ok, true);
    assert.deepEqual(basket.items(), []);
    assert.equal(basket.totalCents(), 0);
    addMilk(basket, 100);
    basket.clearStore();
    assert.equal(basket.hasItems(), false);
    assert.equal(basket.totalCents(), 0);
  });

  it('setQty of zero removes the line', () => {
    const basket = createBasketStore({ storage: memoryStorage() });
    addMilk(basket);
    assert.equal(basket.setQty('woolworths:milk', 0).ok, true);
    assert.deepEqual(basket.items(), []);
  });

  it('refuses a null pay price and does not invent a line', () => {
    const basket = createBasketStore({ storage: memoryStorage() });
    const result = basket.add({
      storeId: 'woolworths',
      productId: 'woolworths:mystery',
      name: 'Unpriced',
      payCents: null,
      label: 'Woolworths',
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'no-pay');
    assert.deepEqual(basket.items(), []);
    assert.equal(basket.totalCents(), 0);
  });

  it('keeps each store\'s lines and total separate', () => {
    const basket = createBasketStore({ storage: memoryStorage() });
    addMilk(basket, 350);
    const mixed = basket.add({
      storeId: 'paknsave',
      productId: 'paknsave:bread',
      name: 'Value Bread',
      payCents: 200,
      label: "PAK'nSAVE",
    });
    assert.equal(mixed.ok, false);
    assert.equal(mixed.reason, 'other-store');
    assert.equal(basket.activeStoreId(), 'woolworths');
    assert.equal(basket.items().length, 1);
    assert.equal(basket.totalCents(), 350);

    const refused = basket.switchStore('paknsave', { label: "PAK'nSAVE" });
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, 'confirm');
    assert.equal(basket.activeStoreId(), 'woolworths');
    assert.equal(basket.totalCents(), 350);

    const switched = basket.switchStore('paknsave', { confirm: true, label: "PAK'nSAVE" });
    assert.equal(switched.ok, true);
    assert.equal(basket.activeStoreId(), 'paknsave');
    assert.deepEqual(basket.items(), [], 'switching does not bring the other store\'s lines');
    assert.equal(basket.totalCents(), 0);
    assert.equal(basket.totalCents('woolworths'), 350);

    basket.add({
      storeId: 'paknsave',
      productId: 'paknsave:bread',
      name: 'Value Bread',
      payCents: 200,
      label: "PAK'nSAVE",
    });
    assert.deepEqual(basket.items().map(i => i.productId), ['paknsave:bread']);
    assert.equal(basket.totalCents(), 200);
    assert.equal(basket.totalCents('woolworths'), 350);

    basket.clearStore();
    assert.equal(basket.totalCents(), 0);
    assert.equal(basket.totalCents('woolworths'), 350, 'clearStore does not wipe the other store');
  });

  it('an empty basket switches store without confirm', () => {
    const basket = createBasketStore({ storage: memoryStorage() });
    assert.equal(basket.switchStore('freshchoice', { label: 'FreshChoice' }).ok, true);
    assert.equal(basket.activeStoreId(), 'freshchoice');
    addMilk(basket);
    basket.clearStore();
    assert.equal(basket.hasItems(), false);
    assert.equal(basket.switchStore('warehouse', { label: 'The Warehouse' }).ok, true);
    assert.equal(basket.activeStoreId(), 'warehouse');
  });

  it('round-trips through the injected storage', () => {
    const storage = memoryStorage();
    const first = createBasketStore({ storage });
    addMilk(first, 350);
    first.setQty('woolworths:milk', 2);
    first.switchStore('paknsave', { confirm: true, label: "PAK'nSAVE" });
    first.add({
      storeId: 'paknsave',
      productId: 'paknsave:bread',
      name: 'Value Bread',
      payCents: 200,
      label: "PAK'nSAVE",
    });

    const second = createBasketStore({ storage });
    assert.equal(second.activeStoreId(), 'paknsave');
    assert.equal(second.totalCents(), 200);
    assert.equal(second.items()[0].name, 'Value Bread');
    assert.equal(second.totalCents('woolworths'), 700);
    assert.equal(second.items('woolworths')[0].payCents, 350);
    assert.equal(second.items('woolworths')[0].qty, 2);
  });

  it('a corrupt or throwing storage falls back to an empty basket', () => {
    const corrupt = createBasketStore({
      storage: {
        getItem() { return '{not json'; },
        setItem() {},
      },
    });
    assert.equal(corrupt.totalCents(), 0);
    assert.equal(addMilk(corrupt).ok, true);
    assert.equal(corrupt.totalCents(), 350);

    const throwing = createBasketStore({
      storage: {
        getItem() { throw new Error('denied'); },
        setItem() { throw new Error('quota'); },
      },
    });
    assert.equal(throwing.totalCents(), 0);
    assert.equal(addMilk(throwing).ok, true);
    assert.equal(throwing.totalCents(), 350);
  });

  it('omitted storage does not throw and does not require window', () => {
    // No window stub in this file. The fallback must not touch window.localStorage
    // unless a window is actually present, and must not throw when it is not.
    const basket = createBasketStore();
    assert.equal(addMilk(basket).ok, true);
    assert.equal(basket.totalCents(), 350);
    assert.equal(basket.items()[0].name, 'Anchor Milk');
  });
});
