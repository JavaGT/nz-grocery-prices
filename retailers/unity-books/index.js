/**
 * Unity Books — NZ's leading independent bookshop (Wellington + Auckland).
 *
 * Platform: Shopify Hydrogen headless (Oxygen). Product pages are
 * server-rendered but embed the price with a React comment break
 * (`$<!-- -->38.00`), and there is no product sitemap — product URLs are
 * discovered from the homepage/collection page links and fetched
 * one-by-one. Verified live 2026-09-06 (see README.md).
 */

import { getText, onlineStore } from "../_lib/http.js";
import { buildObservation, toCents } from "../_lib/observation.js";

export const RETAILER = {
  slug: "unity-books",
  name: "Unity Books",
  origin: "https://www.unitybooks.co.nz",
  platform: "hydrogen-pdp",
};

export const HOME_URL = "https://www.unitybooks.co.nz/";

/** Pure: extract /products/<handle> links from a Unity page. */
export function parseProductLinks(html) {
  return [...new Set(
    [...html.matchAll(/href="(\/products\/[a-z0-9-]+)"/g)].map((m) => m[1]),
  )];
}

/** Pure: map a PDP HTML to a buildObservation spec. `store` is the client's
 * single store descriptor (#159) — `scopeId` is read from it rather than
 * hardcoded so a non-default scope cannot be silently dropped. */
export function mapPdpHtml(html, productPath, store) {
  // React renders the price as `$<!-- -->38.00`; the comment form must be
  // matched on the RAW html — comments are stripped below, and a bare
  // "first $ in the page" fallback grabs nav/banner prices instead (#221).
  // Ordering: the price-element class anchor outranks the bare comment form,
  // because nav banners can carry comment-form prices too.
  const flat = html.replace(/<!--[\s\S]*?-->/g, "");
  const priceMatch =
    html.match(/class="[^"]*font-bold[^"]*"[^>]*>\s*\$<!--\s*-->\s*([\d,.]+)/) ??
    flat.match(/class="[^"]*font-bold[^"]*"[^>]*>\s*\$([\d,.]+)/) ??
    html.match(/\$<!--\s*-->([\d,.]+)/);
  const regularCents = priceMatch ? toCents(priceMatch[1]) : undefined;
  const rawTitle = flat.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? "";
  // strip the trailing " - Unity Books" site suffix
  const name = rawTitle.replace(/\s*[-|\u2013]\s*Unity Books.*$/i, "").trim();
  if (!name || regularCents === undefined || regularCents <= 0) return undefined;
  const handle = productPath.replace(/^\//, "");
  return {
    slug: store.retailer,
    storeId: store.scopeId,
    storeName: store.name,
    origin: store.origin,
    retailerProductId: handle,
    url: `${RETAILER.origin}${productPath}`,
    name,
    regularCents,
  };
}

export class UnityBooksClient {
  constructor(options = {}) {
    this.slug = options.slug ?? RETAILER.slug;
    this.origin = options.origin ?? RETAILER.origin;
    this.scopeId = options.scopeId ?? "online";
    this.scopeName = options.scopeName ?? "Unity Books Online";
    this.userAgent = options.userAgent;
    this.headers = { "user-agent": options.userAgent ?? undefined, ...options.headers };
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#timeout = options.timeout ?? 25000;
    this.store = onlineStore(this);
  }
  #fetch;
  #timeout;

  /** Collect /products/<handle> links from the homepage. */
  async listProductLinks() {
    const html = await getText(HOME_URL, {
      fetch: this.#fetch,
      headers: this.headers,
      timeout: this.#timeout,
      operation: "unity-books home",
    });
    return parseProductLinks(html);
  }

  /** Fetch one PDP and map it to a validated spec. */
  async fetchProduct(productPath) {
    const html = await getText(`${RETAILER.origin}${productPath}`, {
      fetch: this.#fetch,
      headers: this.headers,
      timeout: this.#timeout,
      operation: `unity-books ${productPath}`,
    });
    return mapPdpHtml(html, productPath, this.store);
  }

  /**
   * Crawl the homepage product links, then fetch each PDP. Speaking the
   * shared runner contract: --page-size bounds the number of PDP fetches
   * (one request per book — the real cost).
   */
  async collectProducts({ pageSize = 20, observedAt } = {}) {
    const store = this.store;
    const links = (await this.listProductLinks()).slice(0, pageSize);
    const observations = [];
    for (const link of links) {
      try {
        const html = await getText(`${RETAILER.origin}${link}`, {
          fetch: this.#fetch,
          headers: this.headers,
          timeout: this.#timeout,
          operation: `unity-books ${link}`,
        });
        const spec = mapPdpHtml(html, link, store);
        const observation = spec
          ? buildObservation({ ...spec, observedAt })
          : undefined;
        if (observation) observations.push(observation);
      } catch (error) {
        console.error(`unity-books: skipping ${link}: ${error.message}`);
      }
    }
    return observations;
  }
}

export function createClient(options = {}) {
  return new UnityBooksClient(options);
}
