/**
 * Shared HTTP plumbing for the retailers/ campaign adapters.
 *
 * Reuses the hardened fetchWithRetry/parseJsonResponse seams from
 * src/adapters (timeouts, retry with backoff, WAF-context errors, body cap)
 * so every campaign client inherits the same failure semantics.
 */

import { fetchWithRetry, parseJsonResponse, readBodyText } from "../../src/adapters/fetch-with-retry.js";

export const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

/**
 * Per-origin request pacing. Campaign hosts are ordinary storefronts, but
 * some platforms throttle per client IP across ALL their stores (Shopify's
 * shared edge in particular): one fast sweep over many Shopify hosts reads
 * as one abusive client and 429s the rest of the batch. Adapters on the
 * default global fetch therefore space their requests per origin; an
 * injected fetch (tests, offline fixtures, curl transports) skips pacing
 * unless it opts in with `pace: true`.
 */
export const DEFAULT_REQUEST_GAP_MS = 500;
const defaultClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)) };
const originChains = new Map();

/**
 * Serialize per origin — or per `chainKey` when given, so one process can
 * share a chain across many origins of the same platform (Shopify's shared
 * edge throttles per client IP across all its stores). `clock` is
 * injectable for tests.
 */
export async function paceOrigin(origin, gapMs = DEFAULT_REQUEST_GAP_MS, clock = defaultClock, chainKey) {
  if (!gapMs || gapMs <= 0) return;
  const key = chainKey ?? origin;
  let state = originChains.get(key);
  if (!state) {
    state = { lastAt: 0, chain: Promise.resolve() };
    originChains.set(key, state);
  }
  const run = state.chain.then(async () => {
    const wait = state.lastAt + gapMs - clock.now();
    if (wait > 0) await clock.sleep(wait);
    state.lastAt = clock.now();
  });
  state.chain = run.catch(() => {});
  await run;
}

/**
 * Origin pacing applies to the real network transport and is skipped for
 * test seams unless explicitly opted into. Clients materialize the default
 * fetch (`options.fetch ?? globalThis.fetch`), so a materialized
 * globalThis.fetch must still pace — only a genuinely injected transport
 * (fixture, curl) counts as a seam.
 */
export function shouldPace(options) {
  if (options.pace !== undefined) return options.pace;
  return options.fetch === undefined || options.fetch === globalThis.fetch;
}

/**
 * Internal only (#159): used by `getJson`/`getText` below, never imported by
 * a client. Kept un-exported so the pacing seam does not advertise a public
 * helper with no callers.
 */
function assertOk(response, operation) {
  if (response.ok) return response;
  throw new Error(`${operation} failed: ${response.status} ${response.statusText}`);
}

/** Drop undefined header values so fetch never sends literal "undefined". */
function cleanHeaders(headers) {
  return Object.fromEntries(Object.entries(headers ?? {}).filter(([, v]) => v !== undefined));
}

/** Origin of a URL object or string, or null when unparseable. */
function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * GET a URL and parse the body as JSON, with retries and hard errors that
 * name the operation. `options`: { fetch, headers, timeout, retry, signal,
 * pace, gapMs, paceKey, allowedStatus } — statuses listed in allowedStatus (e.g.
 * 404/410 for sitemap-lagged delistings) return undefined instead of
 * throwing, letting callers skip dead items without aborting a walk.
 */
export async function getJson(url, options = {}) {
  const { fetch, headers, timeout, retry, signal, gapMs, allowedStatus, paceKey } = options;
  if (shouldPace(options)) {
    await paceOrigin(originOf(url), gapMs, defaultClock, paceKey);
  }
  const response = await fetchWithRetry(url, {
    fetch,
    headers: cleanHeaders({ accept: "application/json", ...headers }),
    timeout,
    retry,
    signal,
  });
  if (Array.isArray(allowedStatus) && allowedStatus.includes(response.status)) {
    return undefined;
  }
  assertOk(response, options.operation ?? url.toString());
  return parseJsonResponse(response, options.operation ?? url.toString());
}

/** GET a URL as text (HTML grids, JSONP, anything not-quite-JSON).
 * `options`: { fetch, headers, timeout, retry, signal, pace, gapMs }. */
export async function getText(url, options = {}) {
  const { fetch, headers, timeout, retry, signal, gapMs, paceKey } = options;
  if (shouldPace(options)) {
    await paceOrigin(originOf(url), gapMs, defaultClock, paceKey);
  }
  const response = await fetchWithRetry(url, {
    fetch,
    // No application/json here: CS-Cart and friends switch to their AJAX
    // renderer when the request advertises JSON support.
    headers: cleanHeaders({ accept: "text/html,application/xhtml+xml,*/*;q=0.8", ...headers }),
    timeout,
    retry,
    signal,
  });
  assertOk(response, options.operation ?? url.toString());
  return readBodyText(response, { label: options.operation ?? url.toString() });
}

/**
 * The single store-descriptor authority for the campaign (#159).
 *
 * Every client derives its store scope here so `scopeId` cannot be silently
 * dropped by a hand-rolled copy: `id` is `"{slug}:{scopeId}"`, and mappers
 * read `store.scopeId` to populate `storeId` on the observation. Callers may
 * pass the client itself (`onlineStore(client)`) because a campaign client
 * exposes `slug`, `scopeId`, `scopeName`, `origin` and `region`.
 *
 * `region` is an optional store field supported by `buildObservation`
 * (observation.js:119) and carried by the foodstuffs/warehouse adapters; no
 * campaign retailer sets it today. It lives here once rather than duplicated
 * into shopify's copy, which is the drift #159 called out.
 */
export function onlineStore({ slug, scopeId = "online", scopeName, origin, region }) {
  return {
    id: `${slug}:${scopeId}`,
    retailer: slug,
    scopeId,
    name: scopeName ?? `${slug} online`,
    ...(region ? { region } : {}),
    ...(origin ? { origin } : {}),
  };
}
