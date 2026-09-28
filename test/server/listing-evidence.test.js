// The browse Ledger listing must carry the three figures the contract defines
// per row (#160) — the pay price, the retailer's typed claim, and the record
// verdict with its own observed evidence — so a row renders without a
// follow-up request. Assertions use literal expected values: they fail if a
// shaper silently returns undefined (test-honesty review, #112/#173).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, productRec, storeRec, offerRec, daysAgo } from './server-helpers.js';

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const body = await res.json();
  return { status: res.status, body };
}

async function listingRow(srv, query, id) {
  const { status, body } = await fetchJson(`${srv.baseUrl}/api/products?query=${encodeURIComponent(query)}`);
  assert.equal(status, 200);
  const row = body.products.find(p => p.id === id);
  assert.ok(row, `listing returned ${id}`);
  return row;
}

describe('GET /api/products listing evidence (#160)', () => {
  it("a listed row carries the pay price and the retailer's typed claim", async () => {
    const srv = await createTestServer({
      records: [
        productRec('freshchoice:claim', { data: { name: 'Claimed Special' } }),
        storeRec('freshchoice:avondale'),
        offerRec('freshchoice:claim', 'freshchoice:avondale',
          { regularCents: 280, promoCents: 100 },
          {
            observedAt: daysAgo(1),
            promotion: { type: 'SPECIAL', memberOnly: false, saveCents: 180, savePercent: 64.29 },
          }),
      ],
    });
    try {
      const row = await listingRow(srv, 'Claimed', 'freshchoice:claim');
      // Pay price is the lower promo, chosen by selectEffectivePrice.
      assert.equal(row.cents.current, 100);
      assert.equal(row.cents.regular, 280);
      assert.equal(row.cents.promo, 100);
      assert.equal(row.cents.member, null);
      assert.equal(row.priceKind, 'promo');
      // The retailer's claim is quoted verbatim; the was-price is its own.
      assert.equal(row.claim.type, 'SPECIAL');
      assert.equal(row.claim.regularCents, 280);
      assert.equal(row.claim.saveCents, 180);
      assert.equal(row.claim.savePercent, 64.29);
      assert.equal(row.claim.memberOnly, false);
      // The materialised verdict is advertised_only, with no computed baseline.
      assert.equal(row.signal.kind, 'advertised_only');
      assert.equal(row.signal.baselineCents, null);
      assert.equal(row.signal.observed, null);
      assert.equal(row.verdict, 'advertised_only');
      assert.equal(row.isOnSpecial, true);
      assert.equal(row.suspect, false, 'a plausible claim is not flagged');
      assert.equal(row.observations.count, 1);
    } finally {
      await srv.close();
    }
  });

  it('a one-observation product with no claim says insufficient_data', async () => {
    const srv = await createTestServer({
      records: [
        productRec('foodstuffs:thin', { data: { name: 'Thin Product' } }),
        storeRec('foodstuffs:thin-store'),
        offerRec('foodstuffs:thin', 'foodstuffs:thin-store', { regularCents: 500 },
          { observedAt: daysAgo(1) }),
      ],
    });
    try {
      const row = await listingRow(srv, 'Thin Product', 'foodstuffs:thin');
      assert.equal(row.cents.current, 500);
      assert.equal(row.cents.promo, null);
      assert.equal(row.priceKind, 'regular');
      assert.equal(row.claim, null, 'no typed promotion => no claim, no was-price');
      assert.equal(row.signal, null);
      assert.equal(row.verdict, 'insufficient_data');
      assert.equal(row.observations.count, 1);
      assert.equal(row.observations.from, row.observations.to);
      assert.equal(row.isOnSpecial, false);
    } finally {
      await srv.close();
    }
  });

  it('a multi-observation row carries the record verdict and its own evidence', async () => {
    const srv = await createTestServer({
      records: [
        productRec('paknsave:drop', { data: { name: 'Record Drop' } }),
        storeRec('paknsave:royaloak'),
        ...[60, 45, 30].map(d => offerRec('paknsave:drop', 'paknsave:royaloak',
          { regularCents: 599 }, { observedAt: daysAgo(d) })),
        offerRec('paknsave:drop', 'paknsave:royaloak', { regularCents: 499 },
          { observedAt: daysAgo(1) }),
      ],
    });
    try {
      const row = await listingRow(srv, 'Record Drop', 'paknsave:drop');
      assert.equal(row.cents.current, 499);
      assert.equal(row.claim, null);
      assert.equal(row.signal.kind, 'observed_record_low');
      // The baseline is the computed 90-day mean, never a was-price.
      assert.equal(row.signal.baselineCents, 599);
      assert.equal(row.signal.observed.sampleCount, 3);
      // Three prior observations plus the current one.
      assert.equal(row.observations.count, 4);
      assert.ok(row.observations.from < row.observations.to);
      assert.equal(row.verdict, 'observed_record_low');
    } finally {
      await srv.close();
    }
  });

  it('an implausible discount carries the audit flag the deals grid uses (#179)', async () => {
    const srv = await createTestServer({
      records: [
        productRec('woolworths:wild', { data: { name: 'Wild Discount' } }),
        storeRec('woolworths:mt-albert'),
        offerRec('woolworths:wild', 'woolworths:mt-albert',
          { regularCents: 1000, promoCents: 5 },
          {
            observedAt: daysAgo(1),
            promotion: { type: 'SPECIAL', memberOnly: false, saveCents: 995, savePercent: 99.5 },
          }),
      ],
    });
    try {
      const row = await listingRow(srv, 'Wild Discount', 'woolworths:wild');
      // The deals grid flags this drop (>= 90%); browse must not render the
      // same offer plain — flagged is labelled and kept, on every surface.
      assert.equal(row.suspect, true);
      assert.equal(row.signal.suspect, true);
    } finally {
      await srv.close();
    }
  });

  it('a malformed projection column costs its field, never the page (#180)', async () => {
    const srv = await createTestServer({
      records: [
        productRec('freshchoice:bad', { data: { name: 'Poisoned Row' } }),
        storeRec('freshchoice:avondale'),
        offerRec('freshchoice:bad', 'freshchoice:avondale',
          { regularCents: 280, promoCents: 100 },
          {
            observedAt: daysAgo(1),
            promotion: { type: 'SPECIAL', memberOnly: false, saveCents: 180, savePercent: 64.29 },
          }),
      ],
      // Poison all three parse surfaces the request path reads: the
      // revision's unit price, the revision's typed promotion, and the
      // materialised signal's claim. Pre-#180 any one of these 500'd the
      // whole /api/products request.
      sql: [
        "UPDATE offer_revisions SET comparative = '{\"measure\":' WHERE product_id = 'freshchoice:bad'",
        "UPDATE offer_revisions SET promotion_data = 'not-json' WHERE product_id = 'freshchoice:bad'",
        "UPDATE deal_signals SET promotion_data = '{-bad' WHERE product_id = 'freshchoice:bad'",
      ],
    });
    try {
      const row = await listingRow(srv, 'Poisoned', 'freshchoice:bad');
      // The pay price is the observation's own stated promo; an unreadable
      // claim cannot invent a was-price, so the card's regular falls away.
      assert.equal(row.cents.current, 100);
      assert.equal(row.cents.regular, 280);
      assert.equal(row.priceKind, 'promo');
      assert.equal(row.claim, null, 'malformed promotion_data is absent, never a fabricated claim');
      assert.equal(row.comparative, null, 'malformed comparative is absent');
      // The materialised verdict survives; only the unreadable claim is lost.
      assert.equal(row.signal.kind, 'advertised_only');
      assert.equal(row.verdict, 'advertised_only');
      assert.equal(row.observations.count, 1);
    } finally {
      await srv.close();
    }
  });

  it('surfaces the unit price only when comparative.measure is present', async () => {
    const srv = await createTestServer({
      records: [
        productRec('woolworths:unit', { data: { name: 'Unit Priced' } }),
        productRec('woolworths:nounit', { data: { name: 'No Unit' } }),
        storeRec('woolworths:online'),
        offerRec('woolworths:unit', 'woolworths:online',
          { regularCents: 199, comparative: { cents: 199, measure: '1ea', display: '$1.99 / 1ea' } },
          { observedAt: daysAgo(1) }),
        // The garbage Woolworths shape: a fake $0.00 a client could sort on.
        offerRec('woolworths:nounit', 'woolworths:online',
          { regularCents: 500, comparative: { cents: 0, measure: null, display: '$0.00 / null' } },
          { observedAt: daysAgo(1) }),
      ],
    });
    try {
      const withUnit = await listingRow(srv, 'Unit Priced', 'woolworths:unit');
      assert.equal(withUnit.comparative.display, '$1.99 / 1ea');
      assert.equal(withUnit.comparative.measure, '1ea');

      const garbage = await listingRow(srv, 'No Unit', 'woolworths:nounit');
      assert.equal(garbage.comparative, null, 'garbage comparative is absent, never a fake zero');
    } finally {
      await srv.close();
    }
  });

  it('the three surfaces agree on pay price, claim and baseline for one product', async () => {
    const srv = await createTestServer({
      records: [
        productRec('paknsave:agree', { data: { name: 'Agreement Product' } }),
        storeRec('paknsave:royaloak'),
        ...[60, 45, 30].map(d => offerRec('paknsave:agree', 'paknsave:royaloak',
          { regularCents: 599 }, { observedAt: daysAgo(d) })),
        offerRec('paknsave:agree', 'paknsave:royaloak', { regularCents: 499 },
          { observedAt: daysAgo(1) }),
      ],
    });
    try {
      const row = await listingRow(srv, 'Agreement', 'paknsave:agree');

      const deals = (await fetchJson(`${srv.baseUrl}/api/deals`)).body;
      const deal = [...deals.historyBacked, ...deals.advertised]
        .find(d => d.product.id === 'paknsave:agree');
      assert.ok(deal, 'the product is a deal');

      const history = (await fetchJson(`${srv.baseUrl}/api/products/paknsave:agree/history`)).body;
      const points = history.series.flatMap(s => s.points);
      assert.ok(points.length >= 1);

      // One price rule, three surfaces: listing pay price, the materialised
      // deal's current price, and the newest history point must be identical.
      assert.equal(row.cents.current, 499);
      assert.equal(row.cents.current, deal.signal.currentCents);
      assert.equal(row.cents.current, points[0].cents);
      assert.equal(row.priceKind, 'regular');

      // Claim and baseline agree too (both null / 599 here).
      assert.deepEqual(row.claim, deal.claim);
      assert.equal(row.signal.baselineCents, deal.signal.baselineCents);
      assert.equal(row.signal.baselineCents, 599);
      assert.deepEqual(row.signal.observed, deal.signal.observed);
    } finally {
      await srv.close();
    }
  });

  it('prefers the history-backed verdict over an advertised claim for the same offer', async () => {
    // The live corpus case (#160): the Cadbury product carries BOTH an
    // advertised_only claim (drop 64.29) and a history-backed record-low
    // (drop 58.9). The listing must surface the stronger history verdict, as
    // /api/deals' dedup does — a max-drop pick would wrongly show advertised.
    const srv = await createTestServer({
      records: [
        productRec('freshchoice:mixed', { data: { name: 'Mixed Verdict' } }),
        storeRec('freshchoice:avondale'),
        ...[60, 45, 30].map(d => offerRec('freshchoice:mixed', 'freshchoice:avondale',
          { regularCents: 599 }, { observedAt: daysAgo(d) })),
        offerRec('freshchoice:mixed', 'freshchoice:avondale',
          { regularCents: 599, promoCents: 499 },
          { observedAt: daysAgo(1), promotion: { type: 'SPECIAL', savePercent: 17 } }),
      ],
    });
    try {
      const row = await listingRow(srv, 'Mixed Verdict', 'freshchoice:mixed');
      assert.equal(row.verdict, 'observed_record_low');
      assert.equal(row.signal.kind, 'observed_record_low');
      assert.equal(row.signal.baselineCents, 599);
      assert.ok(row.signal.observed, 'history verdict carries its own evidence');
      // The pay price is still the promo, and the claim is still quoted.
      assert.equal(row.cents.current, 499);
      assert.equal(row.claim.type, 'SPECIAL');

      const deals = (await fetchJson(`${srv.baseUrl}/api/deals`)).body;
      const deal = [...deals.historyBacked, ...deals.advertised]
        .find(d => d.product.id === 'freshchoice:mixed');
      assert.equal(deal.signal.kind, 'observed_record_low');
      assert.equal(row.signal.baselineCents, deal.signal.baselineCents);
      assert.deepEqual(row.claim, deal.claim);
    } finally {
      await srv.close();
    }
  });
});
