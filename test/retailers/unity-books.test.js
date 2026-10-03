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

test("mapPdpHtml reads the React comment-break price, not the first $ in the page (#221)", () => {
  // The nav banner carries a price BEFORE the product price: the live page
  // renders `$<!-- -->38.00`, so the extractor must match the comment form on
  // the raw HTML instead of grabbing the first dollar figure anywhere.
  const html = `<html><head><title>Deep Work - Unity Books</title></head>
<body><nav>New releases from $5.00</nav>
<span class="font-bold">$<!-- -->38.00</span></body></html>`;
  const spec = mapPdpHtml(html, "/products/deep-work", createClient().store);
  const observation = buildObservation({ ...spec, observedAt: "2026-09-06T00:00:00.000Z" });
  assert.equal(observation.price.regularCents, 3800);
});

test("mapPdpHtml comment-free fallback stays anchored to the price element (#221)", () => {
  // When a page ships without the React comment, the stripped-text fallback
  // must anchor to the price element class — never the first $ in the page.
  const html = `<html><head><title>Deep Work - Unity Books</title></head>
<body><nav>Sale $5.00</nav><span class="font-bold">$38.00</span></body></html>`;
  const spec = mapPdpHtml(html, "/products/deep-work", createClient().store);
  const observation = buildObservation({ ...spec, observedAt: "2026-09-06T00:00:00.000Z" });
  assert.equal(observation.price.regularCents, 3800);
});

test("mapPdpHtml class anchor outranks a bare comment-form price anywhere (#221)", () => {
  // The nav price uses the React comment form; the product price carries the
  // class but no comment. A class anchor is stronger evidence than the bare
  // comment form, so the anchored match must win regardless of page order.
  const html = `<html><head><title>Deep Work - Unity Books</title></head>
<body><nav>From $<!-- -->5.00</nav>
<span class="font-bold">$38.00</span></body></html>`;
  const spec = mapPdpHtml(html, "/products/deep-work", createClient().store);
  const observation = buildObservation({ ...spec, observedAt: "2026-09-06T00:00:00.000Z" });
  assert.equal(observation.price.regularCents, 3800);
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
