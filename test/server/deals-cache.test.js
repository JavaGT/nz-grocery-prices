// Unit tests for the /api/deals memoization (dealUniverse) in
// src/server/handlers/public.js. The computation is canned via an injected
// queryDealSignals counter (the handler maps materialized deal_signals rows
// into the response); deal shaping parity with the analytics is covered by
// test/sqlite/deal-materialization.test.js and the public-api contract tests.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicHandlers } from '../../src/server/handlers/public.js';

const HOUR = 3600_000;
const DAY = 86_400_000;
const NOW = 1_700_000_000_000;

// Materialized deal_signals rows, DB-shaped (what queryDealSignals returns).
function signalRows() {
  return [
    {
      // history-backed: reference_cents is the COMPUTED baseline; there is no
      // typed promotion, so no was-price and no discount (#176/#177).
      signal_kind: 'history_drop',
      reference_cents: 300, regular_cents: 250, promotion_data: null,
      current_cents: 200, drop_percent: 33.33,
      calculated_at: NOW - 1 * HOUR, price_policy: 'public',
      product_id: 'ps:milk-1', product_name: 'Milk 1L', product_brand: 'Anchor',
      product_category: 'dairy', product_image: null,
      retailer_id: 'paknsave', store_id: 'ps-royal-oak', store_name: 'Royal Oak',
    },
    {
      // advertised: the retailer's own claim is carried verbatim.
      signal_kind: 'advertised_only',
      reference_cents: 250, regular_cents: 250,
      promotion_data: JSON.stringify({ type: 'SPECIAL', savePercent: 20, saveCents: 50 }),
      current_cents: 200, drop_percent: 20,
      calculated_at: NOW - 1 * HOUR, price_policy: 'public',
      product_id: 'ww:bread-1', product_name: 'Bread', product_brand: 'Vogel',
      product_category: 'bakery', product_image: null,
      retailer_id: 'woolworths', store_id: 'ww-online', store_name: 'Woolworths Online',
    },
  ];
}

function fakeDb() {
  return {
    prepare: (sql) => ({
      get: () => (sql.includes('price_contexts') ? { total: 5 } : { c: 3 }),
      all: () => [],
    }),
  };
}

function makeHandlers({ dealsCacheTtlMs, dbSignature, rows = signalRows } = {}) {
  let queryCount = 0;
  let now = NOW;
  const handlers = createPublicHandlers({
    getDb: fakeDb,
    clock: () => now,
    queryDealSignals: (db, retailer) => {
      queryCount += 1;
      return rows().filter(r => !retailer || r.retailer_id === retailer);
    },
    dealsCacheTtlMs,
    dbSignature,
  });
  return {
    handlers,
    calls: () => queryCount,
    now: () => now,
    advance: (ms) => { now += ms; },
  };
}

// listDeals returns a CachedResponse for anonymous requests (the transport
// reuses its encoded bytes); unwrap for shape assertions.
const bodyOf = (res) => (res instanceof Object && 'body' in res ? res.body : res);

test('caches the deal computation within the TTL', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 60_000 });
  const first = bodyOf(await h.handlers.listDeals({ query: {}, clock: h.now }));
  const second = bodyOf(await h.handlers.listDeals({ query: {}, clock: h.now }));
  assert.equal(h.calls(), 1, 'second request must not recompute');
  assert.deepEqual(second, first);
  assert.equal(first.historyBacked.length, 1);
  assert.equal(first.advertised.length, 1);
  assert.equal(first.total, 2);
});

test('recomputes after the TTL elapses', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 60_000 });
  await h.handlers.listDeals({ query: {}, clock: h.now });
  h.advance(61_000);
  await h.handlers.listDeals({ query: {}, clock: h.now });
  assert.equal(h.calls(), 2, 'TTL expiry must force a recompute');
});

test('listDeals sources time from the factory clock when ctx carries none (#48)', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 60_000 });
  // No clock on ctx: before #48 this threw on ctx.clock(). The TTL advance
  // also proves the factory clock actually drives the cache window — if the
  // handler read time from anywhere else, the second call would hit cache.
  const first = bodyOf(await h.handlers.listDeals({ query: {} }));
  assert.equal(first.total, 2);
  h.advance(61_000);
  await h.handlers.listDeals({ query: {} });
  assert.equal(h.calls(), 2, 'TTL math must run on the factory clock');
});

test('dealsCacheTtlMs 0 disables caching', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 0 });
  await h.handlers.listDeals({ query: {}, clock: h.now });
  await h.handlers.listDeals({ query: {}, clock: h.now });
  assert.equal(h.calls(), 2);
});

test('dbSignature change invalidates within the TTL', async () => {
  let sig = 1000;
  const h = makeHandlers({ dealsCacheTtlMs: 600_000, dbSignature: () => sig });
  await h.handlers.listDeals({ query: {}, clock: h.now });
  await h.handlers.listDeals({ query: {}, clock: h.now });
  assert.equal(h.calls(), 1, 'stable signature still caches');
  sig = 2000; // projection DB replaced on disk
  await h.handlers.listDeals({ query: {}, clock: h.now });
  assert.equal(h.calls(), 2, 'signature change must recompute immediately');
});

test('absent dbSignature keeps TTL-only behavior', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 600_000 });
  await h.handlers.listDeals({ query: {}, clock: h.now });
  await h.handlers.listDeals({ query: {}, clock: h.now });
  assert.equal(h.calls(), 1);
});

test('caches per retailer', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 60_000 });
  const pn1 = await h.handlers.listDeals({ query: { retailer: 'paknsave' }, clock: h.now });
  const pn2 = await h.handlers.listDeals({ query: { retailer: 'paknsave' }, clock: h.now });
  const ww = await h.handlers.listDeals({ query: { retailer: 'woolworths' }, clock: h.now });
  assert.equal(h.calls(), 2, 'paknsave hit, woolworths computed');
  assert.deepEqual(bodyOf(pn2), bodyOf(pn1));
  assert.equal(bodyOf(pn1).historyBacked.length, 1);
  assert.equal(bodyOf(pn1).advertised.length, 0);
  assert.deepEqual(bodyOf(ww).advertised.map(d => d.priceContext.retailerId), ['woolworths']);
});

test('a second retailer computation does not evict the first universe (#57)', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 60_000 });
  await h.handlers.listDeals({ query: { retailer: 'paknsave' }, clock: h.now });
  await h.handlers.listDeals({ query: { retailer: 'woolworths' }, clock: h.now });
  await h.handlers.listDeals({ query: { retailer: 'paknsave' }, clock: h.now });
  assert.equal(h.calls(), 2, 'returning to paknsave must hit the still-fresh universe');
});

test('cache stays bounded: the oldest universe is evicted past the cap', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 600_000 });
  for (const retailer of ['a', 'b', 'c', 'd', 'e', 'f']) {
    await h.handlers.listDeals({ query: { retailer }, clock: h.now });
    h.advance(1);
  }
  // Six universes computed; the cap keeps the freshest four. Re-requesting
  // the two oldest must recompute; the two most recent must still hit.
  const callsAfterFill = h.calls();
  assert.equal(callsAfterFill, 6);
  await h.handlers.listDeals({ query: { retailer: 'a' }, clock: h.now });
  await h.handlers.listDeals({ query: { retailer: 'b' }, clock: h.now });
  assert.equal(h.calls(), 8, 'a and b were evicted (oldest) and recompute');
  await h.handlers.listDeals({ query: { retailer: 'e' }, clock: h.now });
  await h.handlers.listDeals({ query: { retailer: 'f' }, clock: h.now });
  assert.equal(h.calls(), 8, 'e and f are the freshest and still cached');
});

test('filter and limit still apply to cached results', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 60_000 });
  const all = bodyOf(await h.handlers.listDeals({ query: {}, clock: h.now }));
  const ads = bodyOf(await h.handlers.listDeals({ query: { filter: 'advertised' }, clock: h.now }));
  const capped = bodyOf(await h.handlers.listDeals({ query: { limit: '1' }, clock: h.now }));
  assert.equal(h.calls(), 1, 'all three served from one computation');
  assert.equal(ads.total, 1);
  assert.equal(ads.advertised.length, 1);
  assert.equal(ads.historyBacked.length, 0);
  assert.equal(capped.total, all.total, 'limit caps the page, not the total');
  assert.equal(capped.historyBacked.length + capped.advertised.length, 1);
});

test('the response token includes offset so pages cannot collide (#162)', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 60_000 });
  const page1 = await h.handlers.listDeals({ query: { limit: '1' }, clock: h.now });
  const page2 = await h.handlers.listDeals({ query: { limit: '1', offset: '1' }, clock: h.now });

  // Both pages come from the SAME cached universe — offset is slicing, not a
  // separate computation — yet the byte cache must treat them as distinct
  // payloads. Without offset in the token, ?offset=1 would be served page 1.
  assert.equal(h.calls(), 1, 'offset paging reuses the universe computation');
  assert.match(page1.token, /\|1\|0$/, 'token ends with limit|offset');
  assert.match(page2.token, /\|1\|1$/);
  assert.notEqual(page1.token, page2.token, 'different offsets must not share a token');

  const ids = (res) => [...res.body.historyBacked, ...res.body.advertised].map(d => d.product.id);
  assert.deepEqual(ids(page1), ['ps:milk-1']);
  assert.deepEqual(ids(page2), ['ww:bread-1']);
  assert.equal(page1.body.offset, 0);
  assert.equal(page2.body.offset, 1);
  assert.equal(page1.body.hasMore, true);
  assert.equal(page2.body.hasMore, false);
});

test('tiered requests do not mutate cached deal objects', async () => {
  const tiers = { getSessionUser: () => ({ id: 'u1' }) };
  const appDb = {
    getWatchList: () => [{ target_kind: 'product', target_id: 'ps:milk-1' }],
    getStorePreferences: () => [],
  };
  const authedCtx = { query: {}, clock: () => NOW, cookies: { sid: 's1' } };
  const plainCtx = { query: {}, clock: () => NOW };

  const handlers = createPublicHandlers({
    getDb: fakeDb,
    appDb,
    auth: tiers,
    clock: () => NOW,
    queryDealSignals: () => signalRows(),
    dealsCacheTtlMs: 60_000,
  });

  const tiered = bodyOf(await handlers.listDeals(authedCtx));
  const milk = tiered.historyBacked.find(d => d.product.id === 'ps:milk-1');
  assert.ok(milk, 'watched product present');
  assert.equal(milk.tier, 'watch-other', 'watched product at non-preferred store tiers as watch-other');

  const plain = bodyOf(await handlers.listDeals(plainCtx));
  for (const deal of [...plain.historyBacked, ...plain.advertised]) {
    assert.equal(deal.tier, undefined, 'cached objects must not leak tier into other requests');
  }

  const tieredAgain = bodyOf(await handlers.listDeals(authedCtx));
  assert.equal(tieredAgain.historyBacked.find(d => d.product.id === 'ps:milk-1')?.tier, 'watch-other');
});

test('mapped deals expose the signal contract the SPA expects', async () => {
  const h = makeHandlers({ dealsCacheTtlMs: 60_000 });
  const body = bodyOf(await h.handlers.listDeals({ query: {}, clock: h.now }));
  const milk = body.historyBacked[0];
  assert.deepEqual(
    Object.keys(milk).sort(),
    ['calculatedAt', 'cents', 'claim', 'priceContext', 'product', 'signal'],
  );
  assert.equal(milk.signal.kind, 'history_drop');
  assert.equal(milk.signal.policy, 'public');
  assert.equal(milk.signal.dropPercent, 33.33);
  // The computed baseline is its own field, labelled as a baseline — it is
  // never served as `cents.regular` (#176).
  assert.equal(milk.signal.baselineCents, 300);
  assert.equal(milk.signal.currentCents, 200);
  assert.equal(milk.signal.savingsText, '33% below baseline');
  // No typed promotion: no was-price (cents.regular null), no claim.
  assert.equal(milk.cents.regular, null);
  assert.equal(milk.cents.current, 200);
  assert.equal(milk.claim, null);
  assert.equal(milk.priceContext.retailerName, "PAK'nSAVE");
  assert.equal(new Date(milk.calculatedAt).getTime(), NOW - 1 * HOUR);

  // Advertised: the was-price is the retailer's own regular, and the claim is
  // the retailer's typed promotion, quoted verbatim.
  const bread = body.advertised[0];
  assert.equal(bread.signal.kind, 'advertised_only');
  assert.equal(bread.signal.baselineCents, null);
  assert.equal(bread.cents.regular, 250);
  assert.equal(bread.claim.type, 'SPECIAL');
  assert.equal(bread.claim.savePercent, 20);
  assert.equal(bread.claim.saveCents, 50);
});

test('anonymous responses are CachedResponse; tiered responses stay plain', async () => {
  const { CachedResponse } = await import('../../src/server/server.js');
  const h = makeHandlers({ dealsCacheTtlMs: 60_000 });
  const plain = await h.handlers.listDeals({ query: {}, clock: h.now });
  assert.ok(plain instanceof CachedResponse, 'anonymous path returns CachedResponse');
  assert.equal(plain.maxAgeMs, 60_000);
  assert.match(plain.token, /^\*\|undefined\|/);
  assert.equal(plain.body.total, 2);

  const handlers = createPublicHandlers({
    getDb: fakeDb,
    appDb: {
      getWatchList: () => [{ target_kind: 'product', target_id: 'ps:milk-1' }],
      getStorePreferences: () => [],
    },
    auth: { getSessionUser: () => ({ id: 'u1' }) },
    clock: () => NOW,
    queryDealSignals: () => signalRows(),
    dealsCacheTtlMs: 60_000,
  });
  const tiered = await handlers.listDeals({ query: {}, clock: () => NOW, cookies: { sid: 's1' } });
  assert.ok(!(tiered instanceof CachedResponse), 'tiered path must stay a plain body');
  assert.ok(tiered.tiers, 'tiered response carries tier summary');
});

// Single-flight harness: queryDealSignals returns promises the test
// resolves manually, so concurrent cold requests overlap for real.
function deferredHandlers() {
  let startCount = 0;
  const resolvers = [];
  const handlers = createPublicHandlers({
    getDb: fakeDb,
    clock: () => NOW,
    queryDealSignals: () => new Promise(resolve => {
      startCount += 1;
      resolvers.push(() => resolve(signalRows()));
    }),
    dealsCacheTtlMs: 60_000,
  });
  return {
    handlers,
    starts: () => startCount,
    resolveAll: () => { while (resolvers.length) resolvers.shift()(); },
  };
}

test('concurrent cold requests share one computation', async () => {
  const h = deferredHandlers();
  const pending = Array.from({ length: 8 }, () =>
    h.handlers.listDeals({ query: {}, clock: () => NOW }));
  assert.equal(h.starts(), 1, 'only the first caller starts a computation');
  h.resolveAll();
  const results = await Promise.all(pending);
  assert.equal(h.starts(), 1, 'still one computation after all resolve');
  const bodies = results.map(bodyOf);
  for (const body of bodies) assert.deepEqual(body, bodies[0]);
  assert.equal(bodies[0].total, 2);
});

test('a failed computation does not stick; the next request recomputes', async () => {
  let startCount = 0;
  let fail = true;
  const handlers = createPublicHandlers({
    getDb: fakeDb,
    clock: () => NOW,
    queryDealSignals: () => {
      startCount += 1;
      return fail
        ? Promise.reject(new Error('signal query failed'))
        : Promise.resolve(signalRows());
    },
    dealsCacheTtlMs: 60_000,
  });
  await assert.rejects(
    handlers.listDeals({ query: {}, clock: () => NOW }),
    /signal query failed/,
  );
  fail = false;
  const body = bodyOf(await handlers.listDeals({ query: {}, clock: () => NOW }));
  assert.equal(startCount, 2, 'rejection must be evicted from the pending slot');
  assert.equal(body.total, 2, 'the retry succeeds and serves deals');
});

test('concurrent requests for different retailers compute independently', async () => {
  const h = deferredHandlers();
  const pn = h.handlers.listDeals({ query: { retailer: 'paknsave' }, clock: () => NOW });
  const ww = h.handlers.listDeals({ query: { retailer: 'woolworths' }, clock: () => NOW });
  assert.equal(h.starts(), 2, 'each retailer key runs its own computation');
  h.resolveAll();
  const [pnBody, wwBody] = await Promise.all([pn, ww]);
  assert.equal(bodyOf(pnBody).historyBacked[0].priceContext.retailerId, 'paknsave');
  assert.equal(bodyOf(wwBody).advertised[0].priceContext.retailerId, 'woolworths');
});
