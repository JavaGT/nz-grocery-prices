import assert from "node:assert/strict";
import { test } from "node:test";
import { mapDetail, parseShardProductUrls, fetchProductDetail } from "../../retailers/mitre-10/index.js";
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
  });
  const observation = buildObservation({ ...spec, observedAt: "2026-09-06T00:00:00.000Z" });
  parseObservation(observation);
  assert.equal(observation.product.id, "mitre-10:52375");
  assert.equal(observation.product.brand, "Kumho");
  assert.equal(observation.price.regularCents, 998);
  assert.equal(observation.price.promoCents, 698);
  assert.equal(observation.source.url, "https://www.mitre10.co.nz/shop/kumho-sinkers-6oz/p/52375");
  assert.equal(observation.product.images.primary, "https://ccapi.mitre10.co.nz/medias/sys_master/productimages/x/y/img.jpg");
});

test("mapDetail falls back to price as regular and drops junk", () => {
  const plain = mapDetail({
    code: "1",
    name: "Widget",
    price: { currencyIso: "NZD", value: 10 },
    regularPrice: { currencyIso: "NZD", value: 10 },
  });
  assert.equal(plain.regularCents, 1000);
  assert.equal(plain.promoCents, undefined);
  assert.equal(mapDetail({ code: "1", name: "X", price: null }), undefined);
  assert.equal(mapDetail({ code: "1", price: { value: 5 } }), undefined);
  assert.equal(mapDetail(undefined), undefined, "delisted skip flows through as no observation");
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
