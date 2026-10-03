import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseShopifyProducts,
  toShopifyObservations,
  ShopifyCatalogClient,
} from "../../retailers/_lib/shopify.js";
import { parseObservation } from "../../src/domain/observation.js";

const STORE = {
  origin: "https://shop.example",
  retailer: "shopexample",
  scopeId: "online",
  name: "Shop Example Online",
};

function productFixture(overrides = {}) {
  return {
    id: 111,
    handle: "test-powder",
    title: "Test Powder 500g",
    vendor: "TestBrand",
    product_type: "Supplements",
    tags: ["vegan", "sale"],
    images: [{ src: "https://cdn.example/powder.jpg" }],
    variants: [
      {
        id: 9001,
        price: "29.90",
        compare_at_price: null,
        barcode: "9412345678901",
      },
    ],
    ...overrides,
  };
}

test("parseShopifyProducts extracts the products array and tolerates junk", () => {
  assert.deepEqual(parseShopifyProducts({ products: [productFixture()] }).length, 1);
  assert.deepEqual(parseShopifyProducts({}), []);
  assert.deepEqual(parseShopifyProducts(undefined), []);
  assert.deepEqual(parseShopifyProducts({ products: "nope" }), []);
});

test("a 6-digit stock code is not promoted to gtin (#218)", () => {
  const [short] = toShopifyObservations(
    productFixture({ variants: [{ id: 9005, price: "10.00", compare_at_price: null, barcode: "123456" }] }),
    STORE,
    { observedAt: "2026-09-06T00:00:00.000Z" },
  );
  assert.equal(short.product.gtin, undefined);
  const [gtin8] = toShopifyObservations(
    productFixture({ variants: [{ id: 9006, price: "10.00", compare_at_price: null, barcode: "12345678" }] }),
    STORE,
    { observedAt: "2026-09-06T00:00:00.000Z" },
  );
  assert.equal(gtin8.product.gtin, "12345678");
});

test("toShopifyObservations maps a simple variant to a valid observation", () => {
  const [observation] = toShopifyObservations(productFixture(), STORE, {
    observedAt: "2026-09-06T00:00:00.000Z",
  });
  parseObservation(observation); // throws on contract violations
  assert.equal(observation.product.id, "shopexample:9001");
  assert.equal(observation.product.name, "Test Powder 500g");
  assert.equal(observation.product.brand, "TestBrand");
  assert.equal(observation.product.gtin, "9412345678901");
  assert.deepEqual(observation.product.categories, ["Supplements", "vegan", "sale"]);
  assert.equal(observation.price.regularCents, 2990);
  assert.equal(observation.price.promoCents, undefined);
  assert.equal(observation.store.id, "shopexample:online");
  assert.equal(observation.store.retailer, "shopexample");
  assert.equal(observation.source.adapter, "shopexample");
  assert.equal(observation.source.url, "https://shop.example/products/test-powder");
});

test("compare_at_price produces a promo observation with derived savings", () => {
  const [observation] = toShopifyObservations(
    productFixture({
      variants: [{ id: 9002, price: "19.90", compare_at_price: "29.90", barcode: null }],
    }),
    STORE,
  );
  parseObservation(observation);
  assert.equal(observation.price.regularCents, 2990);
  assert.equal(observation.price.promoCents, 1990);
  assert.equal(observation.promotion.saveCents, 1000);
  assert.equal(observation.promotion.savePercent, 33.44);
});

test("zero-priced and junk variants are skipped; valid siblings survive", () => {
  const observations = toShopifyObservations(
    productFixture({
      variants: [
        { id: 1, price: "0.00", compare_at_price: null },
        { id: 2, price: "10.00", compare_at_price: null },
      ],
    }),
    STORE,
  );
  assert.deepEqual(observations.map((o) => o.product.id), ["shopexample:2"]);
});

test("multi-variant products emit one observation per variant", () => {
  const observations = toShopifyObservations(
    productFixture({
      variants: [
        { id: 1, price: "10.00", compare_at_price: null },
        { id: 2, price: "12.00", compare_at_price: "15.00" },
      ],
    }),
    STORE,
  );
  assert.equal(observations.length, 2);
  for (const observation of observations) parseObservation(observation);
});

test("inverted compare_at is ignored: regular stays at the live price", () => {
  const [observation] = toShopifyObservations(
    productFixture({
      variants: [{ id: 9003, price: "29.90", compare_at_price: "19.90", barcode: null }],
    }),
    STORE,
  );
  parseObservation(observation);
  assert.equal(observation.price.regularCents, 2990);
  assert.equal(observation.price.promoCents, undefined);
  assert.equal(observation.promotion, undefined);
});

test("junk compare_at falls back to the live price instead of dropping the variant", () => {
  const [observation] = toShopifyObservations(
    productFixture({
      variants: [{ id: 9004, price: "10.00", compare_at_price: "free", barcode: null }],
    }),
    STORE,
  );
  parseObservation(observation);
  assert.equal(observation.price.regularCents, 1000);
  assert.equal(observation.price.promoCents, undefined);
});

test("collectProducts walks until a short page and dedupes by product id", async () => {
  const pages = [
    [productFixture(), productFixture({ id: 222, handle: "b", variants: [{ id: 3002, price: "5.00" }] })],
    // duplicate product id 222 must not double-emit; 333 has no variants
    [productFixture({ id: 222, handle: "b", variants: [{ id: 3002, price: "5.00" }] }),
      productFixture({ id: 333, handle: "c", variants: [] })],
  ];
  const client = new ShopifyCatalogClient({
    slug: "shopexample",
    origin: "https://shop.example",
    fetch: async (url) => {
      const page = Number(new URL(url).searchParams.get("page"));
      return {
        ok: true,
        status: 200,
        headers: { get: () => undefined },
        json: async () => ({ products: pages[page - 1] ?? [] }),
      };
    },
  });
  const observations = await client.collectProducts({ pageSize: 2 });
  const ids = observations.map((o) => o.product.id).sort();
  assert.deepEqual(ids, ["shopexample:3002", "shopexample:9001"].sort());
});

test("the client paces the default transport through the shared platform chain", async () => {
  // No fetch injected: the client materializes globalThis.fetch, which the
  // #82 review requires to ride the platform:shopify chain, not skip pacing.
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    return {
      ok: true,
      status: 200,
      headers: { get: () => undefined },
      json: async () => ({ products: [] }),
    };
  };
  try {
    const a = new ShopifyCatalogClient({ slug: "chain-a", origin: "https://chain-a.example" });
    const b = new ShopifyCatalogClient({ slug: "chain-b", origin: "https://chain-b.example" });
    const started = Date.now();
    await a.listProducts();
    const first = Date.now() - started;
    const startedSecond = Date.now();
    await b.listProducts();
    const second = Date.now() - startedSecond;
    assert.equal(seen.length, 2);
    assert.ok(first < 250, `first call on a fresh chain waited ${first}ms`);
    assert.ok(
      second >= 400,
      `second origin waited only ${second}ms — origins are not sharing the platform chain`,
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});
