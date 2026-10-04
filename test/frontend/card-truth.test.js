// The card's price markup must be truthful (#176/#177): the struck was-price
// exists ONLY when a typed promotion gives a claim, and its value is the
// retailer's own regular price. A computed baseline is labelled as our 90-day
// average and is never struck through; a full-price product shows no was-price.

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, walk } from './fake-dom.js';

installFakeDom();
const { createProductCard } = await import('../../public/components/card.js');

function byClass(root, cls) {
  const hits = [];
  walk(root, n => { if (n.classList?.contains(cls)) hits.push(n); });
  return hits;
}

const BASE = {
  productId: 'paknsave:1',
  productName: 'Butter',
  retailer: 'paknsave',
  storeName: 'Royal Oak',
  currentCents: 400,
  observedAt: new Date().toISOString(),
};

describe('product card price truth (#176/#177)', () => {
  beforeEach(resetFakeDom);

  it("renders the retailer's regular as the struck was-price only with a claim", () => {
    const card = createProductCard({
      ...BASE,
      regularCents: 500,
      claim: { type: 'SPECIAL', regularCents: 500, saveCents: 100, savePercent: 20 },
    });
    const was = byClass(card, 'pc-was');
    assert.equal(was.length, 1);
    assert.equal(was[0].textContent, '$5.00');
    assert.equal(byClass(card, 'pc-was--none').length, 0, 'a claimed deal has a real was-price');
    assert.equal(byClass(card, 'pc-save')[0].textContent, '\u221220%', "quotes the retailer's savePercent");
    assert.equal(byClass(card, 'pc-baseline').length, 0, 'advertised deals carry no computed baseline');
  });

  it('shows an em-dash and a labelled baseline when the retailer made no claim', () => {
    const card = createProductCard({
      ...BASE,
      regularCents: null,
      claim: null,
      baselineCents: 500,
    });
    const none = byClass(card, 'pc-was--none');
    assert.equal(none.length, 1);
    assert.equal(none[0].textContent, '\u2014');
    assert.equal(byClass(card, 'pc-save').length, 0, 'no discount without a typed promotion');
    const baseline = byClass(card, 'pc-baseline');
    assert.equal(baseline.length, 1);
    assert.equal(baseline[0].textContent, '90-day avg $5.00');
    // The only pc-was element is the em-dash placeholder — nothing struck.
    assert.deepEqual(byClass(card, 'pc-was'), none);
  });

  it('a full-price product shows no was-price, no discount and no baseline', () => {
    const card = createProductCard({
      ...BASE,
      currentCents: 500,
      regularCents: null,
      claim: null,
      baselineCents: null,
    });
    assert.equal(byClass(card, 'pc-now')[0].textContent, '$5.00');
    assert.equal(byClass(card, 'pc-was--none').length, 1);
    assert.equal(byClass(card, 'pc-save').length, 0);
    assert.equal(byClass(card, 'pc-baseline').length, 0);
  });

  it('an offer with no claim key at all renders the em-dash contract (#251)', () => {
    // Key-less was the legacy branch's precondition: it used to strike the
    // plain regularCents and emit a subtraction-derived -20%. The unified
    // contract has exactly one rendering — no typed promotion, no was-price.
    const card = createProductCard({ ...BASE, regularCents: 500 });
    const was = byClass(card, 'pc-was');
    assert.equal(was.length, 1);
    assert.equal(was[0].textContent, '\u2014');
    assert.equal(byClass(card, 'pc-save').length, 0, 'no discount without a typed promotion');
  });
});
