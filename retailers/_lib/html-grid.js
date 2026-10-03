/**
 * Server-rendered HTML listing-grid adapter (Magento 2 and SFCC themes) for the retailers/
 * campaign.
 *
 * Several NZ Magento storefronts expose no usable GraphQL (empty catalog
 * scope or disabled endpoint) but render category pages as plain HTML
 * product tiles with priceBox data attributes. This module slices those
 * tiles and extracts identity/name/price via per-retailer profiles —
 * Storefront themes differ enough that the tile selectors are configuration,
 * not code.
 */

import { BROWSER_UA, getText, onlineStore } from "./http.js";
import { buildObservation, toCents } from "./observation.js";

/** String.fromCodePoint throws RangeError above U+10FFFF; a garbled tile
 * entity must stay literal instead of killing the whole category walk. */
function codePointEntity(code, fallback) {
  return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
    ? String.fromCodePoint(code)
    : fallback;
}

export function decodeEntities(value = "") {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&rsquo;", "'")
    .replaceAll("&lsquo;", "'")
    .replaceAll("&ldquo;", '"')
    .replaceAll("&rdquo;", '"')
    .replaceAll("&hellip;", "…")
    .replaceAll("&mdash;", "—")
    .replaceAll("&ndash;", "–")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&nbsp;", " ")
    .replace(/&#(\d+);/g, (entity, code) => codePointEntity(Number(code), entity))
    .replace(/&#x([\da-f]+);/gi, (entity, code) => codePointEntity(Number.parseInt(code, 16), entity));
}

/** Slice HTML into tile strings between consecutive tile-start matches. */
export function extractTileSlices(html, tileStart) {
  const starts = [...html.matchAll(tileStart)];
  return starts.map((match, index) =>
    html.slice(match.index, starts[index + 1]?.index ?? html.length),
  );
}

/** First capture group across an ordered list of regex fallbacks.
 * A missing list (e.g. a profile with no `name` regexes relying on the
 * anchor title) matches nothing instead of throwing. */
function firstCapture(slice, patterns) {
  for (const pattern of patterns ?? []) {
    const match = slice.match(pattern);
    if (match) return match[1];
  }
  return undefined;
}

function anchorTag(slice, className) {
  if (!className) return undefined;
  return slice.match(new RegExp(`<a\\b[^>]*class=(?:"[^"]*${className}[^"]*"|'[^']*${className}[^']*')[^>]*>`))?.[0];
}

function attribute(tag, name) {
  return tag?.match(new RegExp(`${name}="([^"]*)"`))?.[1]
    ?? tag?.match(new RegExp(`${name}='([^']*)'`))?.[1];
}

/**
 * Parse one tile slice per `profile`:
 *   {
 *     tileStart: RegExp (global) marking tile boundaries,
 *     id: [regex, ...]         — required retailerProductId,
 *     name: [regex, ...]       — optional extra name fallbacks (entity-encoded ok),
 *     linkClass: string        — anchor class carrying href (+maybe title),
 *     finalPrice: [regex, ...] — current price captures ("37.99" or "$37.99"),
 *     wasPrice: [regex, ...]   — pre-discount price captures, optional,
 *     image?: boolean          — also extract the first <img src>,
 *   }
 */
export function parseHtmlTile(slice, profile) {
  const id = firstCapture(slice, profile.id);
  if (!id) return undefined;
  const link = anchorTag(slice, profile.linkClass);
  const url = attribute(link, "href") ?? firstCapture(slice, profile.url ?? []);
  let name = "";
  if (profile.joinName) {
    // e.g. PB Tech splits the product name across an h2 + h3 pair
    name = [...slice.matchAll(/<h[23] class="np_title[^"]*">([\s\S]{0,400}?)<\/h[23]>/g)]
      .map((m) => decodeEntities(m[1]).replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(" ");
  }
  if (!name) {
    name = decodeEntities(
      firstCapture(slice, profile.name) ?? attribute(link, "title") ?? "",
    ).trim();
  }
  const finalRaw = firstCapture(slice, profile.finalPrice);
  const wasRaw = firstCapture(slice, profile.wasPrice ?? []);
  const memberRaw = firstCapture(slice, profile.memberPrice ?? []);
  const finalCents = toCents(finalRaw);
  const wasCents = toCents(wasRaw);
  const memberCents = toCents(memberRaw);
  if (!name || finalCents === undefined) return undefined;
  return {
    id,
    name,
    url,
    ...(profile.brand ? { brand: decodeEntities(firstCapture(slice, profile.brand) ?? "").trim() || undefined } : {}),
    regularCents: wasCents !== undefined && wasCents > finalCents ? wasCents : finalCents,
    promoCents: wasCents !== undefined && wasCents > finalCents ? finalCents : undefined,
    ...(memberCents !== undefined ? { memberCents } : {}),
    ...(profile.image
      ? {
          // Lazy-loading themes use data-src for the real image; src is
          // often a base64 placeholder — never emit data: URIs.
          image: [
            firstCapture(slice, [/<img[^>]*\bdata-src="([^"]+)"/, /<img[^>]*\bdata-src='([^']+)'/]),
            firstCapture(slice, [/<img[^>]*\ssrc="([^"]+)"/, /<img[^>]*\ssrc='([^']+)'/]),
          ].find((src) => src && !src.startsWith("data:")),
        }
      : {}),
  };
}

export function parseHtmlTiles(html, profile) {
  return extractTileSlices(html, profile.tileStart)
    .map((slice) => parseHtmlTile(slice, profile))
    .filter(Boolean);
}

/**
 * Walks configured category paths (`/category?p=N`) until a page returns
 * no *new* tile ids (repeated products across pages are fine but signal
 * the end when nothing new appears) or maxPages is reached.
 */
export class HtmlGridClient {
  constructor(options = {}) {
    if (!options.origin) throw new TypeError("HtmlGridClient requires origin");
    if (!options.slug) throw new TypeError("HtmlGridClient requires slug");
    if (!Array.isArray(options.categories) || options.categories.length === 0) {
      throw new TypeError("HtmlGridClient requires categories: [\"path\", ...]");
    }
    // Fail fast on a malformed profile: extraction would otherwise throw
    // confusing "not iterable"/matchAll errors mid-walk, once per category.
    if (!options.profile || !Array.isArray(options.profile.id)) {
      throw new TypeError("HtmlGridClient requires profile: { tileStart, id: [regex, ...], ... }");
    }
    if (!(options.profile.tileStart instanceof RegExp) || !options.profile.tileStart.global) {
      throw new TypeError("HtmlGridClient requires profile.tileStart as a global RegExp");
    }
    this.origin = options.origin.replace(/\/$/, "");
    this.slug = options.slug;
    this.scopeId = options.scopeId ?? "online";
    this.scopeName = options.scopeName ?? options.slug;
    this.categories = options.categories;
    this.profile = options.profile;
    this.pageParam = options.pageParam ?? "p";
    // pagination: "page" (?p=N) is the default; "offset" (?start=N&sz=N)
    // fits SFCC-style grids and requires pageSize.
    this.pagination = options.pagination ?? "page";
    this.pageSize = options.pageSize ?? 24;
    // per-client page ceiling; a call-time maxPages (runner --max-pages)
    // still overrides it (#222)
    this.maxPages = options.maxPages ?? 50;
    this.headers = { "user-agent": options.userAgent ?? BROWSER_UA, ...options.headers };
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#timeout = options.timeout ?? 20000;
    this.#retry = options.retry;
    this.store = onlineStore(this);
  }
  #fetch;
  #timeout;
  #retry;

  async listCategoryPage(category, page) {
    // "page" mode (Magento): /category?p=N
    // "offset" mode (SFCC):    /category?start=N&sz=N
    let url;
    if (this.pagination === "offset") {
      const start = (page - 1) * this.pageSize;
      url =
        `${this.origin}/${category.replace(/^\//, "")}` +
        `${category.includes("?") ? "&" : "?"}start=${start}&sz=${this.pageSize}`;
    } else {
      url =
        `${this.origin}/${category.replace(/^\//, "")}` +
        `${category.includes("?") ? "&" : "?"}${this.pageParam}=${page}`;
    }
    const html = await getText(url, {
      fetch: this.#fetch,
      headers: this.headers,
      timeout: this.#timeout,
      retry: this.#retry,
      operation: `grid ${this.slug} ${category} p${page}`,
    });
    return parseHtmlTiles(html, this.profile);
  }

  async collectProducts({ maxPages = this.maxPages, observedAt } = {}) {
    const store = this.store;
    const seen = new Map(); // tile id -> { tile, category label }
    for (const category of this.categories) {
      const label = decodeEntities(
        category.replace(/^\//, "").split("?")[0].split("/").filter(Boolean).pop() ?? "",
      );
      for (let page = 1; page <= maxPages; page += 1) {
        let tiles;
        try {
          tiles = await this.listCategoryPage(category, page);
        } catch (error) {
          // A dead/renamed category must not abort the whole walk; page 1
          // failures skip the category entirely.
          if (page === 1) {
            console.error(`grid ${this.slug}: skipping category ${category}: ${error.message}`);
            break;
          }
          throw error;
        }
        let fresh = 0;
        for (const tile of tiles) {
          if (!seen.has(tile.id)) {
            seen.set(tile.id, { tile, label });
            fresh += 1;
          }
        }
        // Nothing new on a whole page means we've walked past the end of
        // this category's grid.
        if (fresh === 0) break;
      }
    }
    return [...seen.values()].map(({ tile, label }) =>
      buildObservation({
        slug: store.retailer,
        storeId: store.scopeId,
        storeName: store.name,
        origin: store.origin,
        retailerProductId: tile.id,
        url: tile.url
          ? (/^https?:\/\//.test(tile.url)
            ? tile.url
            : `${store.origin}/${tile.url.replace(/^\//, "")}`)
          : this.profile.urlFromId
            ? `${store.origin}${this.profile.urlFromId.replace("{id}", tile.id)}`
            : undefined,
        name: tile.name,
        brand: tile.brand,
        image: tile.image,
        ...(label ? { categories: [label] } : {}),
        regularCents: tile.regularCents,
        promoCents: tile.promoCents,
        memberCents: tile.memberCents,
        observedAt,
      }),
    );
  }
}
