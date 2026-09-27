import assert from "node:assert/strict";
import { test } from "node:test";
import { mapPdpHtml, parseProductLinks, createClient } from "../../retailers/unity-books/index.js";
import { buildObservation } from "../../retailers/_lib/observation.js";
import { parseObservation } from "../../src/domain/observation.js";

const PDP = `<html><head><title>Deep Work - Unity Books</title></head>
<body><span class="font-bold">$38.00</span></body></html>`;

test("parseProductLinks extracts unique /products/<handle> links", () => {
  const html = `<a href="/products/deep-work">a</a>
  <a href="/products/deep-work">dup</a>
  <a href="/collections/new">nope</a>`;
  assert.deepEqual(parseProductLinks(html), ["/products/deep-work"]);
});

test("unity-books client store carries the derived online scope (#159)", () => {
  const client = createClient();
  assert.deepEqual(client.store, {
    id: "unity-books:online",
    retailer: "unity-books",
    scopeId: "online",
    name: "Unity Books Online",
    origin: "https://www.unitybooks.co.nz",
  });
});

test("mapPdpHtml derives storeId from the store scopeId, never a literal (#159)", () => {
  // The old client hardcoded storeId "online" and dropped scopeId from its
  // store descriptor, so any non-default scope was silently lost.
  const client = createClient({ scopeId: "auckland" });
  assert.equal(client.store.scopeId, "auckland");
  const spec = mapPdpHtml(PDP, "/products/deep-work", client.store);
  const observation = buildObservation({ ...spec, observedAt: "2026-09-06T00:00:00.000Z" });
  parseObservation(observation);
  assert.equal(observation.store.id, "unity-books:auckland");
  assert.equal(observation.product.id, "unity-books:products/deep-work");
  assert.equal(observation.price.regularCents, 3800);
  assert.equal(observation.product.name, "Deep Work");
});
