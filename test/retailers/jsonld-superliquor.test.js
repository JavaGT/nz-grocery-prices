import assert from "node:assert/strict";
import { test } from "node:test";
import { JsonLdPdpClient, jsonLdProductSpec, parseJsonLdProducts } from "../../retailers/_lib/jsonld-pdp.js";
import { mapHit } from "../../retailers/super-liquor/index.js";
import { parseObservation } from "../../src/domain/observation.js";

test("jsonLdProductSpec reads offer arrays, AggregateOffer lowPrice, and string prices", () => {
  const array = jsonLdProductSpec({
    name: "Array Offer",
    brand: "Acme",
    offers: [
      { price: "9.99" },
      { price: "7.50", highPrice: "10.00" },
    ],
  });
  assert.equal(array.regularCents, 1000);
  assert.equal(array.promoCents, 750);

  const aggregate = jsonLdProductSpec({
    name: "Agg Offer",
    offers: { "@type": "AggregateOffer", lowPrice: "5.14", highPrice: "6.00" },
  });
  assert.equal(aggregate.regularCents, 600);
  assert.equal(aggregate.promoCents, 514);
});

test("parseJsonLdProducts tolerates a single-object @graph without throwing", () => {
  const html = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":{"@type":"Product","name":"G","offers":{"price":"3.00"}}}</script>`;
  const products = parseJsonLdProducts(html);
  assert.equal(products.length, 1);
  assert.equal(products[0].name, "G");
});

test("parseJsonLdProducts treats non-string input as no products", () => {
  assert.deepEqual(parseJsonLdProducts(undefined), []);
  assert.deepEqual(parseJsonLdProducts(null), []);
});

test("super-liquor mapHit puts the was-price in regular and the current price in promo", () => {
  const spec = mapHit({
    Id: 4242,
    Name: "Sample Bourbon 1L",
    SeName: "sample-bourbon-1l",
    Sku: "9412345678901",
    ProductPrice: { PriceValue: 12.99, OldPriceValue: 14.99 },
  });
  assert.equal(spec.regularCents, 1499);
  assert.equal(spec.promoCents, 1299);

  const plain = mapHit({
    Id: 4243,
    Name: "Plain Vodka 1L",
    ProductPrice: { PriceValue: 20.0, OldPriceValue: null },
  });
  assert.equal(plain.regularCents, 2000);
  assert.equal(plain.promoCents, undefined);
});

test("collectProducts spends its budget on attempted PDP URLs, not only successes (#60)", async () => {
  const pdpCalls = [];
  const sitemap = `<urlset>${["a", "b", "c", "d"]
    .map((s) => `<url><loc>https://example.co.nz/p/${s}</loc></url>`)
    .join("")}</urlset>`;
  const client = new JsonLdPdpClient({
    slug: "example",
    origin: "https://example.co.nz",
    sitemaps: ["https://example.co.nz/sitemap.xml"],
    mapHtml: (html, url) => {
      const [product] = parseJsonLdProducts(html);
      const spec = jsonLdProductSpec(product);
      // Family contract: mapHtml returns the FULL spec minus store fields —
      // every real consumer (officemax, moore-wilsons, commonsense-organics)
      // supplies retailerProductId + url, and buildObservation drops
      // identity-less specs.
      return spec ? { ...spec, retailerProductId: url, url } : undefined;
    },
    fetch: async (url) => {
      if (String(url).endsWith(".xml")) {
        return { ok: true, status: 200, statusText: "OK", text: async () => sitemap };
      }
      pdpCalls.push(String(url));
      if (pdpCalls.length === 2) throw new Error("503 dead URL"); // /b is dead
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        text: async () =>
          `<script type="application/ld+json">${JSON.stringify({
            "@type": "Product",
            name: "Thing",
            offers: { price: "5.00", priceCurrency: "NZD" },
          })}</script>`,
      };
    },
  });
  const observations = await client.collectProducts({
    maxPages: 1,
    pageSize: 2,
    observedAt: "2026-09-06T00:00:00.000Z",
  });
  // Budget of 2 attempts: /a succeeds, /b is dead — /c and /d must never
  // be fetched, otherwise a sitemap full of dead URLs is an unbounded crawl.
  assert.equal(pdpCalls.length, 2);
  assert.equal(observations.length, 1);
  parseObservation(observations[0]);
  assert.equal(observations[0].source.retailerProductId, "https://example.co.nz/p/a");
});
