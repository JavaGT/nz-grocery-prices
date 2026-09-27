import assert from "node:assert/strict";
import { test } from "node:test";
import { mapDetail, parseShardProductUrls, fetchProductDetail, createClient } from "../../retailers/mitre-10/index.js";
import { buildObservation } from "../../retailers/_lib/observation.js";
import { parseObservation } from "../../src/domain/observation.js";

test("parseShardProductUrls extracts /p/<code> URLs from sitemap XML", () => {
  const xml = `<urlset><url><loc>https://www.mitre10.co.nz/shop/kumho-sinkers-6oz/p/52375</loc></url>
  <url><loc>https://www.mitre10.co.nz/medias/sys_master/root/some-content</loc></url>
  <url><loc>https://www.mitre10.co.nz/shop/senma-line/p/52229</loc></url></urlset>`;
  assert.deepEqual(parseShardProductUrls(xml), [
    "https://www.mitre10.co.nz/shop/kumho-sinkers-6oz/p/52375",
    "https://www.mitre10.co.nz/shop/senma-line/p/52229",
  ]);
});

test("mapDetail maps OCC detail with promo and brand", () => {
  const spec = mapDetail({
    code: "52375",
    name: "Sinkers",
    brandName: "Kumho",
    price: { currencyIso: "NZD", value: 6.98 },
    regularPrice: { currencyIso: "NZD", value: 9.98 },
    canonicalUrl: "/shop/kumho-sinkers-6oz/p/52375",
    images: [{ url: "/medias/sys_master/productimages/x/y/img.jpg" }],
  }, createClient().store);
  const observation = buildObservation({ ...spec, observedAt: "2026-09-06T00:00:00.000Z" });
  parseObservation(observation);
  assert.equal(observation.product.id, "mitre-10:52375");
  assert.equal(observation.product.brand, "Kumho");
  assert.equal(observation.store.id, "mitre-10:online");
  assert.equal(observation.price.regularCents, 998);
  assert.equal(observation.price.promoCents, 698);
  assert.equal(observation.source.url, "https://www.mitre10.co.nz/shop/kumho-sinkers-6oz/p/52375");
  assert.equal(observation.product.images.primary, "https://ccapi.mitre10.co.nz/medias/sys_master/productimages/x/y/img.jpg");
});

test("mitre-10 client store carries the derived online scope (#159)", () => {
  assert.deepEqual(createClient().store, {
    id: "mitre-10:online",
    retailer: "mitre-10",
    scopeId: "online",
    name: "Mitre 10 Online",
    origin: "https://www.mitre10.co.nz",
  });
});

test("mapDetail derives storeId from the store scopeId, never a literal (#159)", () => {
  // The old client hardcoded storeId "online" and dropped scopeId from its
  // store descriptor, so any non-default scope was silently lost.
  const client = createClient({ scopeId: "wellington" });
  assert.equal(client.store.scopeId, "wellington");
  const spec = mapDetail({ code: "9", name: "Widget", price: { value: 5 } }, client.store);
  assert.equal(spec.storeId, "wellington");
  const observation = buildObservation({ ...spec, observedAt: "2026-09-06T00:00:00.000Z" });
  assert.equal(observation.store.id, "mitre-10:wellington");
});

test("mapDetail falls back to price as regular and drops junk", () => {
  const store = createClient().store;
  const plain = mapDetail({
    code: "1",
    name: "Widget",
    price: { currencyIso: "NZD", value: 10 },
    regularPrice: { currencyIso: "NZD", value: 10 },
  }, store);
  assert.equal(plain.regularCents, 1000);
  assert.equal(plain.promoCents, undefined);
  assert.equal(mapDetail({ code: "1", name: "X", price: null }, store), undefined);
  assert.equal(mapDetail({ code: "1", price: { value: 5 } }, store), undefined);
  assert.equal(mapDetail(undefined, store), undefined, "delisted skip flows through as no observation");
});

test("fetchProductDetail returns undefined for sitemap-lagged delistings (404/410)", async () => {
  // 2026-09-13 live: product 84909 answered 410 Gone and aborted every
  // shard walk that reached it.
  for (const status of [404, 410]) {
    const detail = await fetchProductDetail("84909", {
      fetch: async () => ({ ok: false, status, headers: { get: () => undefined } }),
    });
    assert.equal(detail, undefined, `status ${status} must skip, not throw`);
  }
  const detail = await fetchProductDetail("52375", {
    fetch: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({ code: "52375", name: "Sinkers", price: { value: 6.98 } }),
    }),
  });
  assert.equal(detail.code, "52375");
});

test("fetchProductDetail still throws on infrastructure failures (500)", async () => {
  await assert.rejects(
    fetchProductDetail("1", {
      fetch: async () => ({ ok: false, status: 500, headers: { get: () => undefined } }),
      retry: false,
    }),
    /failed: 500/,
  );
});
