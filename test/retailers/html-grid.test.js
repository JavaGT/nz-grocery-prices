import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeEntities,
  extractTileSlices,
  parseHtmlTile,
  parseHtmlTiles,
  HtmlGridClient,
} from "../../retailers/_lib/html-grid.js";
import { parseObservation } from "../../src/domain/observation.js";

/** Mirrors the Hunting & Fishing tile profile (retailers/hunting-fishing). */
const HF_PROFILE = {
  tileStart: /<li[^>]*class="[^"]*\bproduct-item\b[^"]*"/g,
  id: [/data-product-id="(\d+)"/],
  name: [/class="product-item-link__name[^"]*">\s*([^<]+?)\s*</],
  linkClass: "product-item-link",
  finalPrice: [
    /data-price-type="finalPrice"[^>]*data-price-amount="([\d.]+)"/,
    /data-price-amount="([\d.]+)"[^>]*data-price-type="finalPrice"/,
  ],
  wasPrice: [
    /data-price-type="oldPrice"[^>]*data-price-amount="([\d.]+)"/,
    /data-price-amount="([\d.]+)"[^>]*data-price-type="oldPrice"/,
  ],
  image: true,
};

/** Mirrors the Animates tile profile: meta-tag SKU and price. */
const ANIMATES_PROFILE = {
  tileStart: /<li[^>]*class="[^"]*\bproduct product-item\b[^"]*"/g,
  id: [/Product SKU\s*-->\s*<meta\s+content="([^"]+)"/],
  name: [/<span class="product-name"\s*>\s*([^<]+?)\s*</],
  linkClass: "product-item-link",
  finalPrice: [
    /<div class="price-box"\s*>\s*<meta\s+content="[^"]*"\s*\/>\s*<meta\s+content="([\d.]+)"/,
  ],
  wasPrice: [],
};

const HF_TILE = `<li class="product-item">
  <a title="Hunters Element Apex Bino Defender" href="https://hf.example/apex-99352690" class="product-item-link">
    <img src="https://hf.example/media/catalog/product/apex.jpg" alt="x">
    <span class="product-item-link__name main"> Hunters Element Apex Bino Defender </span>
  </a>
  <div class="price-box price-final_price" data-role="priceBox" data-product-id="727671">
    <span class="special-price"><span data-price-amount="149.99" data-price-type="finalPrice" class="price-wrapper"><span class="price">$149.99</span></span></span>
    <span class="old-price"><span data-price-amount="229.99" data-price-type="oldPrice" class="price-wrapper"><span class="price">$229.99</span></span></span>
  </div>
</li>`;

const ANIMATES_TILE = `<li class="item product product-item" >
  <div class="product-item-info" >
    <a href="https://ani.example/slicker.html"
       class="product-item-link" >
      <img src="https://ani.example/media/catalog/product/ba510_1.jpg" alt="Yours&#x20;Droolly&#x20;Slicker">
      <span class="product-name" >
        Yours Droolly Slicker
      </span>
    </a>
    <!-- Product SKU -->
    <meta  content="I154007" />
    <!-- Product Price -->
    <div class="price-box"  >
      <meta  content="NZD" />
      <meta  content="37.99" />
      <span class="price">$37.99</span>
    </div>
  </div>
</li>`;

test("decodeEntities handles numeric and named entities", () => {
  assert.equal(decodeEntities("Yours&#x20;Droolly"), "Yours Droolly");
  assert.equal(decodeEntities("&amp;&quot;&#39;"), "&\"'");
});

test("decodeEntities leaves out-of-range code points literal instead of crashing", () => {
  // String.fromCodePoint would RangeError on these; they must stay literal.
  assert.equal(decodeEntities("A&#999999999;B"), "A&#999999999;B");
  assert.equal(decodeEntities("&#x110000;"), "&#x110000;");
  // Boundary sanity: the largest valid code point still decodes.
  assert.equal(decodeEntities("&#x10FFFF;"), "\u{10FFFF}");
});

test("a tile with a garbled numeric entity still parses", () => {
  const garbled = HF_TILE.replaceAll("Apex Bino Defender", "Apex &#999999999; Defender");
  const tiles = parseHtmlTiles(`<div>${garbled}</div>`, HF_PROFILE);
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].name, "Hunters Element Apex &#999999999; Defender");
});

test("H&F profile extracts sale pricing into regular+promo", () => {
  const tiles = parseHtmlTiles(`<div>${HF_TILE}</div>`, HF_PROFILE);
  assert.equal(tiles.length, 1);
  const tile = tiles[0];
  assert.equal(tile.id, "727671");
  assert.equal(tile.name, "Hunters Element Apex Bino Defender");
  assert.equal(tile.url, "https://hf.example/apex-99352690");
  assert.equal(tile.regularCents, 22999);
  assert.equal(tile.promoCents, 14999);
  assert.equal(tile.image, "https://hf.example/media/catalog/product/apex.jpg");
});

test("Animates profile reads SKU ids and meta-tag prices", () => {
  const tiles = parseHtmlTiles(`<div>${ANIMATES_TILE}</div>`, ANIMATES_PROFILE);
  assert.equal(tiles.length, 1);
  const tile = tiles[0];
  assert.equal(tile.id, "I154007");
  assert.equal(tile.name, "Yours Droolly Slicker");
  assert.equal(tile.regularCents, 3799);
  assert.equal(tile.promoCents, undefined);
});

test("parseHtmlTile drops tiles missing identity, name, or price", () => {
  assert.equal(parseHtmlTile("<li>no data</li>", HF_PROFILE), undefined);
  assert.equal(parseHtmlTile(HF_TILE.replace(/data-price-amount="[\d.]+"/g, 'data-price-amount=""'), HF_PROFILE), undefined);
});

test("collectProducts keeps absolute tile URLs and labels leading-slash categories", async () => {
  const tile = `<li class="product-item">
    <a title="Abs Product" href="https://hf.example/abs-1" class="product-item-link">
      <img src="https://hf.example/media/abs.jpg" alt="x">
      <span class="product-item-link__name main">Abs Product</span>
    </a>
    <div class="price-box" data-product-id="880001">
      <span><span data-price-amount="20.00" data-price-type="finalPrice"><span class="price">$20.00</span></span></span>
    </div>
  </li>`;
  const client = new HtmlGridClient({
    slug: "hfexample",
    origin: "https://hf.example",
    categories: ["/shop/art-craft"],
    profile: HF_PROFILE,
    fetch: async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      headers: { get: () => undefined },
      body: { getReader: undefined },
      text: async () => tile,
    }),
  });
  const observations = await client.collectProducts({ maxPages: 1, observedAt: "2026-09-06T00:00:00.000Z" });
  assert.equal(observations.length, 1);
  for (const observation of observations) parseObservation(observation);
  assert.equal(observations[0].source.url, "https://hf.example/abs-1");
  assert.deepEqual(observations[0].product.categories, ["art-craft"]);
});

test("parseHtmlTile tolerates single-quoted anchors and rejects data: placeholder images", () => {
  const single = `<li class="product-item">
    <a title='Single Quote' href='https://hf.example/sq-1' class='product-item-link'>
      <img data-src='https://hf.example/media/sq.jpg' src='data:image/gif;base64,AAA' alt="x">
      <span class="product-item-link__name main">Single Quote</span>
    </a>
    <div class="price-box" data-product-id="880002">
      <span><span data-price-amount="9.99" data-price-type="finalPrice"><span class="price">$9.99</span></span></span>
    </div>
  </li>`;
  const tiles = parseHtmlTiles(`<div>${single}</div>`, { ...HF_PROFILE, image: true });
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].url, "https://hf.example/sq-1");
  assert.equal(tiles[0].name, "Single Quote");
  assert.equal(tiles[0].image, "https://hf.example/media/sq.jpg");
});

test("HtmlGridClient walks categories, stops on no-new-tiles, emits valid observations", async () => {
  const pages = {
    "/hunting?p=1": HF_TILE + HF_TILE.replace(/727671/g, "727672"),
    "/hunting?p=2": HF_TILE.replace(/727671/g, "727672"), // all duplicates -> stop
    "/fishing?p=1": HF_TILE.replace(/727671/g, "727673"),
    "/fishing?p=2": "<div>no tiles</div>", // empty page -> stop
  };
  const client = new HtmlGridClient({
    slug: "hfexample",
    origin: "https://hf.example",
    categories: ["hunting", "fishing"],
    profile: HF_PROFILE,
    fetch: async (url) => {
      const path = new URL(url).pathname + "?" + new URL(url).searchParams.toString();
      const html = pages[path];
      if (!html) throw new Error(`unexpected fetch: ${path}`);
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        headers: { get: () => undefined },
        body: { getReader: undefined },
        text: async () => html,
      };
    },
  });
  const observations = await client.collectProducts({ observedAt: "2026-09-06T00:00:00.000Z" });
  assert.equal(observations.length, 3);
  for (const observation of observations) parseObservation(observation);
  const byCategory = Object.fromEntries(observations.map((o) => [o.product.id, o.product.categories]));
  assert.deepEqual(byCategory["hfexample:727671"], ["hunting"]);
  assert.deepEqual(byCategory["hfexample:727673"], ["fishing"]);
  const sale = observations.find((o) => o.product.id === "hfexample:727671");
  assert.equal(sale.price.regularCents, 22999);
  assert.equal(sale.price.promoCents, 14999);
  assert.equal(sale.promotion.savePercent, 34.78);
});

test("a profile without name regexes falls back to the anchor title; without finalPrice drops tiles", () => {
  const titleOnly = { ...HF_PROFILE, name: undefined };
  const tiles = parseHtmlTiles(`<div>${HF_TILE}</div>`, titleOnly);
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].name, "Hunters Element Apex Bino Defender");
  const noPrice = { ...HF_PROFILE, finalPrice: undefined };
  assert.equal(parseHtmlTiles(`<div>${HF_TILE}</div>`, noPrice).length, 0);
});

/** Mirrors the Supercheap Auto SFCC tile pricing block (live markup 2026-09-13):
 * the was-price span carries a title attribute, and both price spans nest
 * the-price inside sp-nowrap with a ^ superscript after the amount. */
const SCCA_PROFILE = {
  tileStart: /<div[^>]*class="product-tile[ "]/g,
  id: [/\/p\/[a-z0-9%.-]+\/(\d+)\.html/],
  name: [/class="name-link"[^>]*title="([^"]+)"/],
  linkClass: "thumb-link",
  finalPrice: [
    /class="product-sales-price[^"]*"[^>]*>[\s\S]{0,250}?class="the-price">\s*\$([\d,.]+)/,
  ],
  wasPrice: [
    /class="product-standard-price[^"]*"[^>]*>[\s\S]{0,250}?class="the-price">\s*\$([\d,.]+)/,
  ],
  image: false,
};

const SCCA_TILE = `<div class="product-tile " data-itemid="532895">
  <a class="thumb-link" title="Nulon Long Life Red Coolant 5L" href="/p/nulon-long-life-red-coolant-5l/532895.html">
    <span class="name-link" title="Nulon Long Life Red Coolant 5L">Nulon Long Life Red Coolant 5L</span>
  </a>
  <div class="product-pricing">
    <span class="product-sales-price has-standard-price" title="Sale Price">
      <span class="sp-nowrap"><span class="the-price">$71.49</span><sup>^</sup></span>
    </span>
    <span class="product-standard-price" title="Standard Price">
      <span class="sp-nowrap"><span class="the-price">$129.99</span><sup>^</sup></span>
    </span>
  </div>
</div>`;

test("SFCC was-price span with a title attribute still yields regular+promo", () => {
  const tiles = parseHtmlTiles(`<div>${SCCA_TILE}</div>`, SCCA_PROFILE);
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].id, "532895");
  assert.equal(tiles[0].regularCents, 12999);
  assert.equal(tiles[0].promoCents, 7149);
});

test("HtmlGridClient rejects a malformed profile at construction, not mid-walk", () => {
  const base = { slug: "hfexample", origin: "https://hf.example", categories: ["hunting"] };
  assert.throws(
    () => new HtmlGridClient({ ...base, profile: { ...HF_PROFILE, tileStart: /li/ } }),
    /global RegExp/,
  );
  assert.throws(
    () => new HtmlGridClient({ ...base, profile: { ...HF_PROFILE, id: undefined } }),
    /profile/,
  );
  assert.throws(() => new HtmlGridClient({ ...base, profile: undefined }), /profile/);
});
