import { StatusError, CachedResponse } from '../server.js';
import { selectEffectivePrice } from '../../analytics.js';

// Retailer segment is a lowercase slug (hyphens allowed: jb-hifi). The
// id segment already allowed hyphens (foodstuffs:5010717-ea-000).
const PRODUCT_ID_RE = /^[a-z][a-z0-9-]*:[a-zA-Z0-9_-]+$/;

const RETAILER_DISPLAY = {
  paknsave: "PAK'nSAVE",
  newworld: 'New World',
  woolworths: 'Woolworths',
  freshchoice: 'FreshChoice',
  warehouse: 'The Warehouse',
};

function retailerName(id) {
  return RETAILER_DISPLAY[id] || id;
}

function clamp(v, min, max, def) {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : def;
}

// User queries match % and _ literally: likeEscape() backslash-escapes the
// LIKE wildcards and the escape character itself, and every LIKE that uses an
// escaped pattern carries ESCAPE '\' so SQLite honors it. Without the ESCAPE
// clause the backslash is just a literal character and the escaping is a
// no-op (searches like "50% off" would match nothing).
function likeEscape(s) {
  return s.replace(/[%_\\]/g, '\\$&');
}

const LIKE_ESC = "ESCAPE '\\'";

const TIER_WATCH_PREFERRED = 'watch-preferred';
const TIER_WATCH_OTHER = 'watch-other';
const TIER_ALL = 'all';

// Deal-audit heuristic (ticket #79): implausible-looking deals stay in the
// feed but carry signal.suspect so the UI can highlight and filter them for
// review — the owner explicitly declined a sanity floor that drops data.
// 90%+ drops and sub-50c current prices catch misconfigured upstream
// specials (e.g. 1-cent placeholder prices) without hiding anything.
const AUDIT_DROP_PERCENT = 90;
const AUDIT_CURRENT_CENTS = 50;

function isSuspectDeal(dropPercent, currentCents) {
  return (
    dropPercent >= AUDIT_DROP_PERCENT ||
    (currentCents != null && currentCents < AUDIT_CURRENT_CENTS)
  );
}

// Projection JSON columns (`comparative`, `promotion_data`) arrive as text
// written by collectors and older builds we do not control; one malformed
// value must cost its field, never the whole request (#180). Non-string
// input passes through unchanged (callers and tests hand in shaped objects).
function parseJsonOrNull(value) {
  if (!value) return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

// Unit price is Woolworths-only, and ~6,160 projected `comparative.display`
// values are garbage ("$0.00 / null") from the scrape. A comparative is only
// usable when it names a measure AND its display is not garbage; anything else
// is absent (null) rather than a fake zero a client could sort to the top of
// the unit-price column (AGENTS.md known data traps).
function sanitizeComparative(raw) {
  const comparative = parseJsonOrNull(raw);
  const display = comparative?.display;
  if (comparative?.measure == null || !display || String(display).includes('null')) return null;
  return comparative;
}

// The retailer's own typed claim, shaped identically wherever it is served
// (#176/#177): the promotion record is quoted verbatim and `regularCents` is
// the retailer's own regular price, never a computed baseline. Returns null
// when the retailer stated no promotion — then there is no was-price at all.
function claimFromSignal(row) {
  const claim = parseJsonOrNull(row.promotion_data);
  if (!claim) return null;
  return {
    type: claim.type ?? null,
    regularCents: row.regular_cents ?? null,
    memberOnly: claim.memberOnly ?? null,
    saveCents: claim.saveCents ?? null,
    savePercent: claim.savePercent ?? null,
    threshold: claim.threshold ?? null,
    totalCents: claim.totalCents ?? null,
    description: claim.description ?? null,
  };
}

// The record verdict's OWN evidence (#178): the number of prior observations
// that support it and the ACTUAL observed bounds — never a configured floor,
// never "all time". Null when the row carries no observed bounds (advertised).
function observedFromSignal(row) {
  if (row.observed_from == null) return null;
  return {
    sampleCount: row.observed_samples ?? null,
    from: new Date(row.observed_from).toISOString(),
    to: row.observed_to != null ? new Date(row.observed_to).toISOString() : null,
  };
}

// The materialised record verdict as the listing serves it. `baselineCents` is
// the COMPUTED 90-day baseline (a record verdict, never a was-price) and is
// null for advertised rows, which carry no history verdict (#176/#177).
function shapeSignal(row) {
  return {
    kind: row.signal_kind,
    baselineCents: row.signal_kind === 'advertised_only' ? null : (row.reference_cents ?? null),
    dropPercent: row.drop_percent ?? 0,
    // Same predicate the deals grid applies (#179): the flag travels with the
    // verdict it judges, not only on the surface that happened to compute it.
    suspect: isSuspectDeal(row.drop_percent || 0, row.current_cents),
    observed: observedFromSignal(row),
  };
}

const DEFAULT_DEALS_CACHE_TTL_MS = 5 * 60 * 1000;

function defaultDealsCacheTtlMs() {
  const n = Number(process.env.DEALS_CACHE_TTL_MS);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DEALS_CACHE_TTL_MS;
}

export function defaultQueryDealSignals(db, retailer) {
  return db.prepare(`
    SELECT ds.product_id, ds.signal_kind, ds.reference_cents, ds.current_cents,
           ds.drop_percent, ds.calculated_at, ds.price_policy,
           ds.regular_cents, ds.promotion_data,
           ds.observed_samples, ds.observed_from, ds.observed_to,
           p.name AS product_name, p.brand AS product_brand,
           p.category AS product_category, p.image_url AS product_image,
           pc.retailer_id, pc.store_id, pc.store_name
    FROM deal_signals ds
    JOIN products p ON p.id = ds.product_id
    JOIN price_contexts pc ON pc.id = ds.context_id
    ${retailer ? 'WHERE pc.retailer_id = ?' : ''}
  `).all(...(retailer ? [retailer] : []));
}

function formatProduct(row) {
  return {
    id: row.id,
    retailerId: row.retailer_id,
    retailerName: retailerName(row.retailer_id),
    name: row.name,
    brand: row.brand || null,
    category: row.category || null,
    imageUrl: row.image_url || null,
    size: row.size || null,
    sourceId: row.source_id || null,
    gtin: row.gtin || null,
    firstSeenAt: row.first_seen_at ? new Date(row.first_seen_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

export function annotatePageProducts(db, rawRows) {
  // Callers pass either the server's getDb closure or a projection handle,
  // and RAW page rows: formatting and annotation are one pipeline so the
  // listing and the watch-list read cannot drift (#234).
  const handle = typeof db === 'function' ? db() : db;
  const products = rawRows.map(formatProduct);
  if (products.length === 0) return products;

  const ids = products.map(p => p.id);
  const placeholders = ids.map(() => '?').join(',');

  // Every revision for the page's products, newest first. `idx_or_product`
  // (product_id, observed_at DESC) makes each product a range seek; avg
  // depth is ~2.6. Ordering by product_id groups in place.
  const revisions = handle.prepare(`
    SELECT product_id, price_regular_cents, price_promo_cents, price_member_cents,
           comparative, promotion_data, observed_at
    FROM offer_revisions
    WHERE product_id IN (${placeholders})
    ORDER BY product_id, observed_at DESC
  `).all(...ids);

  // Strongest materialised signal per product, mirroring /api/deals' dedup
  // rule: a history-backed verdict (history_drop / observed_record_low) is
  // stronger evidence than an advertised_only claim for the same offer, so
  // it wins regardless of drop; within a class the largest drop wins. Today
  // 0 products span more than one context, so cross-context ties are latent.
  const signals = handle.prepare(`
    SELECT product_id, signal_kind, reference_cents, current_cents, drop_percent,
           regular_cents, promotion_data, observed_samples, observed_from, observed_to
    FROM deal_signals
    WHERE product_id IN (${placeholders})
    ORDER BY product_id, (signal_kind = 'advertised_only') ASC, drop_percent DESC
  `).all(...ids);

  const revisionsByProduct = new Map();
  for (const r of revisions) {
    const list = revisionsByProduct.get(r.product_id);
    if (list) list.push(r);
    else revisionsByProduct.set(r.product_id, [r]);
  }
  const signalByProduct = new Map();
  for (const s of signals) {
    if (!signalByProduct.has(s.product_id)) signalByProduct.set(s.product_id, s);
  }

  for (const p of products) {
    const revs = revisionsByProduct.get(p.id) || [];
    const signal = signalByProduct.get(p.id) || null;

    if (revs.length > 0) {
      const latest = revs[0];
      const promotion = parseJsonOrNull(latest.promotion_data);
      // The pay price is the SAME selectEffectivePrice the history view and
      // the deal materialiser use (#151): one price rule, three surfaces.
      const effective = selectEffectivePrice({
        price: {
          regularCents: latest.price_regular_cents,
          ...(latest.price_promo_cents != null ? { promoCents: latest.price_promo_cents } : {}),
          ...(latest.price_member_cents != null ? { memberCents: latest.price_member_cents } : {}),
        },
        ...(promotion ? { promotion } : {}),
      }, { pricePolicy: 'public', atMs: latest.observed_at });

      p.cents = {
        // The observation's own stated prices. `regular` is NOT a was-price:
        // only a typed claim makes a was-price, and `claim.regularCents`
        // carries that. `current` is the pay price under the public policy.
        regular: latest.price_regular_cents,
        promo: latest.price_promo_cents ?? null,
        member: latest.price_member_cents ?? null,
        current: effective.cents,
      };
      p.priceKind = effective.kind;
      p.comparative = sanitizeComparative(latest.comparative);
      p.observedAt = new Date(latest.observed_at).toISOString();
      // The row's own evidence: how many observations it rests on and the
      // ACTUAL span between them. `revs` is newest-first, so the last is the
      // earliest. One observation is not a trend, and says so below.
      p.observations = {
        count: revs.length,
        from: new Date(revs[revs.length - 1].observed_at).toISOString(),
        to: p.observedAt,
      };
    } else {
      p.cents = { regular: null, promo: null, member: null, current: null };
      p.priceKind = null;
      p.comparative = null;
      p.observedAt = null;
      p.observations = { count: 0, from: null, to: null };
    }

    p.claim = signal ? claimFromSignal(signal) : null;
    p.signal = signal ? shapeSignal(signal) : null;
    p.isOnSpecial = signal != null;
    // The implausible-discount flag, from the SAME predicate and inputs the
    // deals grid uses (#179): an offer flagged on /api/deals must not render
    // plain on browse. No signal => nothing claimed => nothing to suspect.
    p.suspect = signal ? isSuspectDeal(signal.drop_percent || 0, signal.current_cents) : false;
    // The verdict. A materialised signal is a record verdict; otherwise the
    // honest answer is "insufficient data" below two observations (one point
    // cannot tell a sale from a price) or "no discount" when the record is
    // deep enough but nothing qualifies. Never an error state.
    p.verdict = signal
      ? signal.signal_kind
      : (p.observations.count < 2 ? 'insufficient_data' : 'no_discount');
  }

  return products;
}

export function createPublicHandlers({ getDb, appDb, auth, clock, startedAt, queryDealSignals, dealsCacheTtlMs = defaultDealsCacheTtlMs(), dbSignature }) {
  function db() {
    const d = typeof getDb === 'function' ? getDb() : getDb;
    if (!d) throw new StatusError(503, 'SERVICE_UNAVAILABLE', 'Projection database not available');
    return d;
  }

  function resolveUser(ctx) {
    if (!auth || !appDb || !ctx.cookies?.sid) return null;
    return auth.getSessionUser(ctx.cookies.sid);
  }

  function loadUserTiers(ctx) {
    const user = resolveUser(ctx);
    if (!user) return null;

    const watchEntries = appDb.getWatchList(user.id);
    const watchProductIds = new Set();
    const watchCategories = new Set();
    for (const entry of watchEntries) {
      if (entry.target_kind === 'product') watchProductIds.add(entry.target_id);
      else if (entry.target_kind === 'category') {
        const cat = entry.target_id.includes(':')
          ? entry.target_id.split(':').slice(1).join(':')
          : entry.target_id;
        watchCategories.add(cat);
      }
    }

    const prefRows = appDb.getStorePreferences(user.id);
    let preferredStoreIds = new Set();
    if (prefRows.length > 0) {
      const contextIds = prefRows.map(r => r.context_id);
      const placeholders = contextIds.map(() => '?').join(',');
      const rows = db().prepare(
        `SELECT store_id FROM price_contexts WHERE id IN (${placeholders})`
      ).all(...contextIds);
      preferredStoreIds = new Set(rows.map(r => r.store_id));
    }

    return { user, watchProductIds, watchCategories, preferredStoreIds };
  }

  function dealTier(deal, tiers) {
    if (!tiers) return TIER_ALL;
    const isWatched = tiers.watchProductIds.has(deal.product.id) ||
      (deal.product.category && tiers.watchCategories.has(deal.product.category));
    if (!isWatched) return TIER_ALL;
    return tiers.preferredStoreIds.has(deal.priceContext.storeId)
      ? TIER_WATCH_PREFERRED
      : TIER_WATCH_OTHER;
  }

  function productDetail(productId) {
    return db().prepare(`
      SELECT id, retailer_id, name, brand, category, image_url, size,
             source_id, gtin, first_seen_at, updated_at
      FROM products WHERE id = ?
    `).get(productId);
  }

  async function health(ctx) {
    // Reuse the per-request projection snapshot the Server already took for
    // the response envelope instead of re-reading `_meta` a third time. The
    // fallback covers direct handler calls with a bare ctx (unit tests).
    const f = ctx.freshness || { exists: false, fingerprint: null, builtAt: null, recordsImported: 0 };

    return {
      status: f.exists ? 'ok' : 'degraded',
      startedAt: new Date(startedAt).toISOString(),
      uptime: clock() - startedAt,
      projection: {
        exists: f.exists,
        fingerprint: f.fingerprint,
        builtAt: f.builtAt,
        recordsImported: f.recordsImported,
      },
    };
  }

  // Listing evidence (#160): the browse path must carry the three figures the
  // contract defines — the pay price (selectEffectivePrice under `public`), the
  // retailer's typed claim, and the record verdict with its own observed
  // evidence — so a row renders without a per-row follow-up request. The page
  // is already in hand, so this is two page-local indexed probes, never a join
  // over the corpus. Measured on the 38,348-product breadth projection, a
  // 24-row page costs under 0.1ms; the correlated per-context MAX shape
  // (`WHERE observed_at = (SELECT MAX ...)`) measured 12.3ms for the same page
  // and is deliberately not used.
  async function health(ctx) {
    // Reuse the per-request projection snapshot the Server already took for
    // the response envelope instead of re-reading `_meta` a third time. The
    // fallback covers direct handler calls with a bare ctx (unit tests).
    const f = ctx.freshness || { exists: false, fingerprint: null, builtAt: null, recordsImported: 0 };

    return {
      status: f.exists ? 'ok' : 'degraded',
      startedAt: new Date(startedAt).toISOString(),
      uptime: clock() - startedAt,
      projection: {
        exists: f.exists,
        fingerprint: f.fingerprint,
        builtAt: f.builtAt,
        recordsImported: f.recordsImported,
      },
    };
  }

  // Listing evidence (#160): the browse path must carry the three figures the
  // contract defines — the pay price (selectEffectivePrice under `public`), the
  // retailer's typed claim, and the record verdict with its own observed
  // evidence — so a row renders without a per-row follow-up request. The page
  // is already in hand, so this is two page-local indexed probes, never a join
  // over the corpus. Measured on the 38,348-product breadth projection, a
  // 24-row page costs under 0.1ms; the correlated per-context MAX shape
  // (`WHERE observed_at = (SELECT MAX ...)`) measured 12.3ms for the same page
  // and is deliberately not used.
  // Thin closure over the shared module-level join (see #234: the private
  // watch-list read must render the SAME evidence the listing serves).
  function annotateListing(products) {
    return annotatePageProducts(db, products);
  }

  async function listProducts(ctx) {
    db();
    const q = (ctx.query.query || '').trim();
    if (q.length > 200) {
      throw new StatusError(400, 'QUERY_TOO_LONG', 'Search query must be 200 characters or fewer');
    }

    const retailer = (ctx.query.retailer || '').trim();
    const limit = clamp(ctx.query.limit, 1, 200, 42);
    const offset = clamp(ctx.query.offset, 0, Infinity, 0);

    const params = [];
    const where = [];

    if (q) {
      where.push(`name LIKE ? ${LIKE_ESC} COLLATE NOCASE`);
      params.push(`%${likeEscape(q)}%`);
    }

    if (retailer) {
      where.push('retailer_id = ?');
      params.push(retailer);
    }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';
    const orderClause = q
      ? `ORDER BY CASE WHEN name = ? THEN 0 WHEN name LIKE ? ${LIKE_ESC} THEN 1 ELSE 2 END, updated_at DESC`
      : 'ORDER BY updated_at DESC';

    const orderParams = q ? [q, `%${likeEscape(q)}%`] : [];
    // Explicit columns, not SELECT *: formatProduct never reads latest_hash,
    // and at archive scale dragging it across every listing row is pure waste.
    const columns = `
      id, retailer_id, name, brand, category, image_url, size,
      source_id, gtin, first_seen_at, updated_at
    `;

    let total;
    let rows;
    if (whereClause) {
      // Filtered search runs the LIKE scan ONCE: the page query carries the
      // total as a COUNT(*) OVER () window value instead of paying a second
      // full COUNT scan (measured ~0.4 ms of the ~1.2 ms SQL per search at
      // archive scale; identical rows, order, and total — see
      // perf-notes/REPORT-spa.md).
      rows = db().prepare(`
        SELECT ${columns}, COUNT(*) OVER () AS _total
        FROM products ${whereClause} ${orderClause} LIMIT ? OFFSET ?
      `).all(...params, ...orderParams, limit, offset);
      // A page past the end returns no rows and no window value, so that
      // case falls back to the standalone count to keep `total` exact.
      total = rows.length > 0
        ? rows[0]._total
        : (db().prepare(`SELECT COUNT(*) AS c FROM products ${whereClause}`).get(...params)?.c ?? 0);
    } else {
      // Unfiltered listing keeps the separate COUNT(*): the window version
      // would force SQLite to materialize every row before LIMIT, while a
      // plain COUNT(*) rides the covering name index.
      const countRow = db().prepare('SELECT COUNT(*) AS c FROM products').get();
      total = countRow ? countRow.c : 0;
      rows = db().prepare(`
        SELECT ${columns}
        FROM products ${orderClause} LIMIT ? OFFSET ?
      `).all(...params, ...orderParams, limit, offset);
    }

    return { products: annotatePageProducts(db, rows), total, limit, offset };
  }

  async function getProduct(ctx) {
    db();
    const productId = ctx.params.productId;
    if (!PRODUCT_ID_RE.test(productId)) {
      throw new StatusError(400, 'INVALID_PRODUCT_ID', 'Product ID must match pattern retailer:id');
    }

    const productRow = productDetail(productId);
    if (!productRow) {
      throw new StatusError(404, 'PRODUCT_NOT_FOUND', `Product ${productId} not found`);
    }

    // Column audit: promotion_data and source_data are NOT read by the offer
    // mapping below — selecting them materializes large JSON blobs per offer
    // on the product-detail path for nothing. The columns stay in the schema
    // (rebuild/materialization still writes them).
    const offers = db().prepare(`
      SELECT or2.offer_key, or2.context_id, or2.price_regular_cents, or2.price_promo_cents,
             or2.price_member_cents, or2.comparative, or2.observed_at,
             pc.store_id, pc.store_name, pc.scope_kind,
             r.id AS retailer_id, r.name AS retailer_name
      FROM offer_revisions or2
      JOIN price_contexts pc ON pc.id = or2.context_id
      JOIN retailers r ON r.id = pc.retailer_id
      WHERE or2.product_id = ?
        AND or2.observed_at = (
          SELECT MAX(observed_at) FROM offer_revisions
          WHERE product_id = ? AND context_id = or2.context_id
        )
      ORDER BY or2.observed_at DESC
    `).all(productId, productId);

    function retailerFromId(pid) { return pid.split(':')[0]; }

    let matches = [];
    let candidates = [];

    if (appDb) {
      const allPairs = typeof appDb.getMatchesForProduct === 'function'
        ? appDb.getMatchesForProduct(productId)
        : [];
      // One mapper for both shapes (#58): match truth lives in
      // app.db.product_match_pairs, so confirmed matches and fuzzy
      // candidates must never drift apart field by field.
      const toPair = p => ({
        productIdA: p.product_a_id,
        retailerA: retailerFromId(p.product_a_id),
        productIdB: p.product_b_id,
        retailerB: retailerFromId(p.product_b_id),
        method: p.match_method,
        confidence: p.confidence,
        reviewState: p.review_state,
      });
      matches = allPairs.filter(p => p.review_state === 'confirmed').map(toPair);
      candidates = allPairs.filter(p => p.review_state === 'candidate').map(toPair);
    }

    // isOnSpecial mirrors the materialized truth /api/deals serves: the
    // offer's context has a deal_signals row (idx_ds_product keeps this a
    // cheap indexed probe per product detail view).
    const specialContexts = new Set(
      db().prepare('SELECT context_id FROM deal_signals WHERE product_id = ?')
        .all(productId)
        .map(r => r.context_id)
    );

    return {
      product: formatProduct(productRow),
      offers: offers.map(o => ({
        offerKey: o.offer_key,
        priceContext: {
          retailerId: o.retailer_id,
          retailerName: o.retailer_name,
          storeId: o.store_id,
          storeName: o.store_name,
          scopeKind: o.scope_kind,
        },
        cents: {
          regular: o.price_regular_cents,
          promo: o.price_promo_cents,
          member: o.price_member_cents,
        },
        comparative: parseJsonOrNull(o.comparative),
        isOnSpecial: specialContexts.has(o.context_id),
        lastSeenAt: new Date(o.observed_at).toISOString(),
        // Plain per-product history link (#55): the handler serves the
        // cross-store latest-200 history and never reads a context param,
        // so advertising ?context= here promised per-store filtering the
        // API does not deliver.
        historyUrl: `/api/products/${productId}/history`,
      })),
      matches,
      candidates,
    };
  }

  async function getProductHistory(ctx) {
    db();
    const productId = ctx.params.productId;
    if (!PRODUCT_ID_RE.test(productId)) {
      throw new StatusError(400, 'INVALID_PRODUCT_ID', 'Product ID must match pattern retailer:id');
    }

    const productRow = productDetail(productId);
    if (!productRow) {
      throw new StatusError(404, 'PRODUCT_NOT_FOUND', `Product ${productId} not found`);
    }

    // Column audit: source_data is never read by the history mapping — the
    // biggest JSON blob per row, skipped on purpose. The column remains in
    // the schema for the rebuild/materialization path.
    //
    // The JOIN to price_contexts supplies the store label each series needs
    // (#151): points are grouped by context so two stores are never plotted
    // as one line. Today 0 products span more than one context, so the
    // grouping is latent, not visible — but the code is correct either way.
    const rows = db().prepare(`
      SELECT orv.offer_key, orv.context_id, orv.product_id,
             orv.price_regular_cents, orv.price_promo_cents, orv.price_member_cents,
             orv.comparative, orv.promotion_data, orv.observed_at,
             pc.store_id, pc.store_name, pc.retailer_id
      FROM offer_revisions orv
      JOIN price_contexts pc ON pc.id = orv.context_id
      WHERE orv.product_id = ?
      ORDER BY orv.observed_at DESC
      LIMIT 200
    `).all(productId);

    const history = [];
    // context_id -> series. Each point's scalar cents comes from
    // selectEffectivePrice under the `public` policy — the SAME helper the
    // deals path uses, so the history view and the deals view can never
    // disagree about what a price is (#151). Never re-derived by hand.
    const seriesByContext = new Map();

    for (const r of rows) {
      const promotion = parseJsonOrNull(r.promotion_data);
      const comparative = parseJsonOrNull(r.comparative);
      const observedAt = new Date(r.observed_at).toISOString();

      history.push({
        offerKey: r.offer_key,
        contextId: r.context_id,
        cents: { regular: r.price_regular_cents, promo: r.price_promo_cents, member: r.price_member_cents },
        comparative,
        promotion,
        observedAt,
      });

      const effective = selectEffectivePrice({
        price: {
          regularCents: r.price_regular_cents,
          ...(r.price_promo_cents != null ? { promoCents: r.price_promo_cents } : {}),
          ...(r.price_member_cents != null ? { memberCents: r.price_member_cents } : {}),
        },
        ...(promotion ? { promotion } : {}),
      }, { pricePolicy: 'public', atMs: r.observed_at });

      let series = seriesByContext.get(r.context_id);
      if (!series) {
        series = {
          contextId: r.context_id,
          retailerId: r.retailer_id,
          storeId: r.store_id,
          storeName: r.store_name,
          points: [],
        };
        seriesByContext.set(r.context_id, series);
      }
      series.points.push({
        at: observedAt,
        cents: effective.cents,
        kind: effective.kind,
        regularCents: r.price_regular_cents,
        promoCents: r.price_promo_cents,
        memberCents: r.price_member_cents,
        comparative,
        promotion,
      });
    }

    return {
      product: formatProduct(productRow),
      // The raw observed records (unchanged contract): the retailer's typed
      // claim is `cents`, `promotion`, and `comparative`.
      history,
      // The computed series the price-history view draws: one series per store
      // context, each point a scalar effective price with its kind. Sorted by
      // context for a stable order.
      series: [...seriesByContext.values()].sort((a, b) => a.contextId - b.contextId),
    };
  }

  async function listStores(ctx) {
    db();
    const rows = db().prepare(`
      SELECT pc.id, pc.retailer_id, pc.store_id, pc.store_name, pc.scope_kind,
             pc.address, pc.region, r.name AS retailer_name
      FROM price_contexts pc
      JOIN retailers r ON r.id = pc.retailer_id
      ORDER BY r.name, pc.store_name
    `).all();

    return {
      stores: rows.map(r => ({
        id: r.id,
        retailerId: r.retailer_id,
        retailerName: r.retailer_name,
        storeId: r.store_id,
        storeName: r.store_name,
        scopeKind: r.scope_kind,
        address: r.address || null,
        region: r.region || null,
      })),
    };
  }

  // Suggestion index: distinct product names are tiny at archive scale (~9k
  // names, a few hundred KB) and only change when the projection DB is
  // rebuilt, so they are held in memory and invalidated with the same
  // dbSignature probe the deals cache uses. Suggestions fire per keystroke,
  // and the SQL path (full-table DISTINCT + ORDER BY scan) was the slowest
  // endpoint p50 and serialized badly under concurrent typing (bench:
  // ~1,280 rps at 8x concurrency); the in-memory pass removes that scan.
  const suggestionIndex = { sig: undefined, names: null, folded: null };

  function suggestionIndexFor() {
    const sig = typeof dbSignature === 'function' ? dbSignature() : null;
    if (suggestionIndex.names && suggestionIndex.sig === sig) return suggestionIndex;
    // ORDER BY name (BINARY collation, UTF-8 byte order) fixes the row order
    // coming out of SQLite, so the array is already suggestion-ordered and a
    // match scan can stop at LIMIT 10 without sorting.
    const rows = db().prepare('SELECT DISTINCT name FROM products ORDER BY name').all();
    suggestionIndex.names = rows.map(r => r.name).filter(n => typeof n === 'string');
    // Mirror LIKE ... COLLATE NOCASE, which case-folds ASCII A-Z only.
    suggestionIndex.folded = suggestionIndex.names.map(n => n.replace(/[A-Z]/g, c => c.toLowerCase()));
    suggestionIndex.sig = sig;
    return suggestionIndex;
  }

  async function searchSuggestions(ctx) {
    db();
    const q = (ctx.query.query || '').trim();
    if (q.length < 2) {
      throw new StatusError(400, 'QUERY_TOO_SHORT', 'Search query must be at least 2 characters');
    }
    if (q.length > 100) {
      throw new StatusError(400, 'QUERY_TOO_LONG', 'Search query must be 100 characters or fewer');
    }

    // Plain text — the overwhelming case for search-as-you-type — matches
    // against the in-memory index with the exact semantics of the SQL below:
    // `LIKE '%q%' COLLATE NOCASE` on a wildcard-free q is an ASCII-folded
    // substring test, and row order/limit carry over from the sorted index.
    // Queries containing LIKE wildcards (% _ \) keep the SQL path so they are
    // matched literally via ESCAPE — the same semantics the products filter
    // applies through likeEscape().
    if (!/[%_\\]/.test(q)) {
      const idx = suggestionIndexFor();
      const needle = q.replace(/[A-Z]/g, c => c.toLowerCase());
      const out = [];
      for (let i = 0; i < idx.names.length; i++) {
        if (idx.folded[i].includes(needle)) {
          out.push(idx.names[i]);
          if (out.length === 10) break;
        }
      }
      return { suggestions: out };
    }

    const rows = db().prepare(`
      SELECT DISTINCT name FROM products
      WHERE name LIKE ? ${LIKE_ESC} COLLATE NOCASE
      ORDER BY name
      LIMIT 10
    `).all(`%${likeEscape(q)}%`);

    return { suggestions: rows.map(r => r.name) };
  }

  // Deal universe cache: /api/deals re-reads ~90 days of offer revisions and
  // runs two analytics passes per request (~100ms at current archive size).
  // Offer data only changes when the projection DB is rebuilt (nightly), so
  // the computation is memoized per retailer for dealsCacheTtlMs (0 disables)
  // and invalidated early when dbSignature (e.g. the DB file's mtime) changes.
  // Filter, limit, and tier ordering stay per-request; cached deal objects
  // are never mutated (the tier path copies before attaching .tier).
  // Concurrent cache misses are single-flighted: the first caller computes,
  // the rest await the same in-flight promise. The pending entry is removed
  // when the computation settles, so a failure is never sticky — the next
  // request recomputes. If dbSignature changes mid-flight, the stale
  // computation finishes unused and a fresh one starts.
  const dealsCache = new Map();
  // Memory bound for cached universes (#57): each holds ~90 days of shaped
  // deals, so the cache is capped — but the cap must evict the OLDEST
  // universe, not all of them. The old clear-before-set made this Map
  // single-slot: a per-retailer rotation (per-store pages, the nightly
  // retailer sweep) refetched the universe it had just evicted.
  const DEALS_CACHE_MAX_ENTRIES = 4;
  const pendingDealsCompute = new Map();

  async function computeDealsUniverse(retailer, key, now, sig) {
    const rows = typeof queryDealSignals === 'function'
      ? await queryDealSignals(db(), retailer)
      : defaultQueryDealSignals(db(), retailer);

    const historyBacked = [];
    const advertised = [];

    for (const r of rows) {
      const dropPercent = r.drop_percent || 0;
      const isAdvertised = r.signal_kind === 'advertised_only';
      // The retailer's own typed promotion, verbatim from the materialised
      // row. Null when the retailer stated none: then there is no was-price
      // and no discount — never a fabricated number (#176/#177). Same shaper
      // the listing uses, so the two surfaces cannot drift (#160).
      const claim = claimFromSignal(r);
      const claimSavePercent = claim?.savePercent ?? null;
      // The record verdict's OWN evidence (#178): supporting observation count
      // and the ACTUAL observed bounds. Null for advertised rows, which carry
      // no history verdict. This is what lets the UI say
      // "Lowest observed · Aug 27–Sep 26" instead of an unearnable "all-time".
      const observed = observedFromSignal(r);
      const deal = {
        product: {
          id: r.product_id,
          name: r.product_name || null,
          brand: r.product_brand || null,
          category: r.product_category || null,
          imageUrl: r.product_image || null,
        },
        priceContext: {
          retailerId: r.retailer_id,
          retailerName: retailerName(r.retailer_id),
          storeId: r.store_id,
          storeName: r.store_name,
        },
        signal: {
          kind: r.signal_kind,
          policy: r.price_policy || 'public',
          dropPercent,
          // The COMPUTED 90-day baseline (a record verdict, never a
          // was-price). Advertised-only rows carry no baseline.
          baselineCents: isAdvertised ? null : (r.reference_cents ?? null),
          currentCents: r.current_cents,
          suspect: isSuspectDeal(dropPercent, r.current_cents),
          observed,
          savingsText: isAdvertised
            ? (claimSavePercent != null && claimSavePercent > 0
                ? `${Math.round(claimSavePercent)}% off`
                : 'On special')
            : (dropPercent > 0 ? `${Math.round(dropPercent)}% below baseline` : 'Lowest observed'),
        },
        claim,
        // `cents.regular` is the struck was-price and is populated ONLY from a
        // typed claim. Without one it stays null and the UI shows an em-dash.
        cents: {
          regular: claim ? (r.regular_cents ?? null) : null,
          current: r.current_cents,
        },
        calculatedAt: r.calculated_at != null ? new Date(r.calculated_at).toISOString() : null,
      };
      if (isAdvertised) advertised.push(deal);
      else historyBacked.push(deal);
    }

    // Deduplicate: if the same product+store offer appears in both, keep
    // history-backed (it has stronger evidence) and remove from advertised.
    if (historyBacked.length > 0 && advertised.length > 0) {
      const historyKey = new Set(
        historyBacked.map(d => `${d.product.id}\x00${d.priceContext.storeId}`)
      );
      for (let i = advertised.length - 1; i >= 0; i--) {
        const adKey = `${advertised[i].product.id}\x00${advertised[i].priceContext.storeId}`;
        if (historyKey.has(adKey)) {
          advertised.splice(i, 1);
        }
      }
    }

    // Ordering: history-backed (sorted by drop descending), then advertised.
    historyBacked.sort((a, b) => (b.signal.dropPercent || 0) - (a.signal.dropPercent || 0));
    advertised.sort((a, b) => (b.signal.dropPercent || 0) - (a.signal.dropPercent || 0));

    const suspectCount = historyBacked.filter(d => d.signal.suspect).length +
      advertised.filter(d => d.signal.suspect).length;

    const storeCounts = db().prepare('SELECT COUNT(DISTINCT id) AS total FROM price_contexts').get();
    const storesWithOffers = db().prepare('SELECT COUNT(DISTINCT context_id) AS c FROM offer_revisions').get();

    const entry = {
      computedAt: now,
      sig,
      historyBacked, advertised,
      suspectCount,
      archiveFreshness: { totalStores: storeCounts?.total || 0, storesWithData: storesWithOffers?.c || 0 },
    };
    // Store without evicting other fresh universes (#57): prune expired
    // entries, then the oldest universes past the cap. TTL-0 (disabled)
    // still never serves a hit — the prune drops entries immediately.
    dealsCache.set(key, entry);
    for (const [k, hit] of dealsCache) {
      if (now - hit.computedAt >= dealsCacheTtlMs) dealsCache.delete(k);
    }
    while (dealsCache.size > DEALS_CACHE_MAX_ENTRIES) {
      let oldestKey = null;
      let oldestAt = Infinity;
      for (const [k, hit] of dealsCache) {
        if (hit.computedAt < oldestAt) {
          oldestAt = hit.computedAt;
          oldestKey = k;
        }
      }
      dealsCache.delete(oldestKey);
    }
    return entry;
  }

  // Returns a promise for the deal universe entry for `retailer`, serving a
  // fresh cache hit directly and otherwise joining (or starting) the
  // in-flight computation for that key.
  function dealUniverse(retailer, now) {
    const key = retailer || '*';
    const sig = typeof dbSignature === 'function' ? dbSignature() : undefined;
    const hit = dealsCache.get(key);
    if (hit && sig === hit.sig && now - hit.computedAt < dealsCacheTtlMs) return Promise.resolve(hit);

    const inflight = pendingDealsCompute.get(key);
    if (inflight && inflight.sig === sig) return inflight.promise;

    const pending = { sig, promise: null };
    pending.promise = computeDealsUniverse(retailer, key, now, sig).finally(() => {
      if (pendingDealsCompute.get(key) === pending) pendingDealsCompute.delete(key);
    });
    pendingDealsCompute.set(key, pending);
    return pending.promise;
  }

  async function listDeals(ctx) {
    db();
    const filter = ctx.query.filter || 'all';
    const limit = clamp(ctx.query.limit, 1, 200, 120);
    const offset = clamp(ctx.query.offset, 0, Infinity, 0);
    const retailer = (ctx.query.retailer || '').trim();
    const suspect = ctx.query.suspect || 'include';

    if (!['history-backed', 'advertised', 'all'].includes(filter)) {
      throw new StatusError(400, 'INVALID_FILTER', 'Filter must be history-backed, advertised, or all');
    }
    if (!['include', 'only', 'hide'].includes(suspect)) {
      throw new StatusError(400, 'INVALID_SUSPECT', 'suspect must be include, only, or hide');
    }

    // Time comes from the factory-injected clock (same one all wiring passes
    // to the Server), not ctx: keeps the bare-ctx fallback below real and
    // gives the handlers one time source (#48).
    const now = clock();
    const universe = await dealUniverse(retailer, now);
    let historyBacked = universe.historyBacked;
    let advertised = universe.advertised;

    if (filter === 'history-backed') {
      advertised = [];
    } else if (filter === 'advertised') {
      historyBacked = [];
    }
    if (suspect === 'only') {
      historyBacked = historyBacked.filter(d => d.signal.suspect);
      advertised = advertised.filter(d => d.signal.suspect);
    } else if (suspect === 'hide') {
      historyBacked = historyBacked.filter(d => !d.signal.suspect);
      advertised = advertised.filter(d => !d.signal.suspect);
    }

    const totalCount = historyBacked.length + advertised.length;
    const combined = [...historyBacked, ...advertised];

    // Feed prioritization: partition into tiers for authenticated users.
    // Tier 1: watch-list products at preferred stores (highest visibility)
    // Tier 2: watch-list products at other stores
    // Tier 3: all other deals
    // Each tier sorted by discount magnitude descending.
    const tiers = loadUserTiers(ctx);
    let ordered = combined;
    let tierSummary = null;
    if (tiers) {
      const bucket = {
        [TIER_WATCH_PREFERRED]: [],
        [TIER_WATCH_OTHER]: [],
        [TIER_ALL]: [],
      };
      for (const deal of combined) {
        const t = dealTier(deal, tiers);
        bucket[t].push({ ...deal, tier: t });
      }
      ordered = [...bucket[TIER_WATCH_PREFERRED], ...bucket[TIER_WATCH_OTHER], ...bucket[TIER_ALL]];
      tierSummary = {
        watchPreferred: bucket[TIER_WATCH_PREFERRED].length,
        watchOther: bucket[TIER_WATCH_OTHER].length,
        all: bucket[TIER_ALL].length,
      };
    }

    // Page across BOTH tiers: the ordering is history-backed then advertised,
    // so a page that is all history-backed is correct — offset is what makes
    // the advertised tier reachable (#162). `hasMore` and `total` keep a short
    // page honest instead of silently looking complete.
    const page = ordered.slice(offset, offset + limit);
    const resultHistory = page.filter(d => d.signal.kind !== 'advertised_only');
    const resultAdvertised = page.filter(d => d.signal.kind === 'advertised_only');

    const body = {
      // No `stale` field (#58): it was a hardcoded false nothing could ever
      // flip — staleness is signalled truthfully via archiveFreshness.
      historyBacked: resultHistory, advertised: resultAdvertised,
      archiveFreshness: universe.archiveFreshness,
      suspectCount: universe.suspectCount,
      total: totalCount, limit, offset,
      hasMore: offset + page.length < totalCount,
    };
    if (tierSummary) body.tiers = tierSummary;
    // Anonymous responses are byte-stable for the TTL window, so the Server
    // can reuse serialized+compressed bytes (CachedResponse). Tiered
    // responses are user-specific and stay plain. The token rotates exactly
    // when the payload does: retailer, projection signature, compute
    // generation, filter, suspect, limit — AND offset. Omitting offset made
    // ?offset=200 collide with page 1 and serve the wrong cached rows.
    if (!tiers) {
      return new CachedResponse({
        token: `${retailer || '*'}|${universe.sig}|${universe.computedAt}|${filter}|${suspect}|${limit}|${offset}`,
        body,
        maxAgeMs: dealsCacheTtlMs,
      });
    }
    return body;
  }

  return { health, listProducts, getProduct, getProductHistory, listStores, searchSuggestions, listDeals };
}

