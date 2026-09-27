import { calculateSales, calculateOngoingSales } from '../analytics.js';

// Pre-materialization of deal signals (DECISIONLOG 2026-09-06, owner-approved):
// the rebuild runs the SAME analytics the runtime /api/deals path used, with
// the SAME parameter set, and stores one row per surviving offer signal.
// Row semantics: calculated_at is the CURRENT OBSERVATION's epoch (exposed as
// calculatedAt by the response); reference_cents is the COMPUTED 90-day
// baseline (a record verdict — never a was-price); regular_cents is the
// retailer's OWN regular price and promotion_data is its typed claim verbatim
// (#176/#177). /api/deals serves these rows directly (landed e58303b);
// DEAL_SIGNAL_PARAMS are pinned by the parity test
// test/sqlite/deal-materialization.test.js — change them only with the test.
//
// calc version 2 (was 1): the row gained the retailer's claim columns
// (regular_cents, promotion_data) and the advertised drop_percent is now the
// retailer's own savePercent, quoted verbatim rather than re-derived.
export const DEAL_SIGNALS_CALC_VERSION = '2';

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEAL_SIGNAL_PARAMS = {
  windowDays: 90,
  freshWithinDays: 7,
  baselineDays: 90,
  minSamples: 3,
  minDropPercent: 0,
  pricePolicy: 'public',
};

// Observation-shaped feed over the projection's 90-day deal window — the
// single source both the runtime analytics pass and the rebuild-time
// materialization consume. Returns the mapped observations plus a
// (productId, storeId) -> price_contexts.id map for signal rows.
export function queryDealObservations(db, fromMs, toMs) {
  const rows = db.prepare(`
    SELECT or2.product_id, or2.price_regular_cents, or2.price_promo_cents,
           or2.price_member_cents, or2.comparative, or2.promotion_data, or2.observed_at,
           p.name AS product_name, p.brand AS product_brand,
           p.category AS product_category, p.image_url AS product_image,
           pc.id AS context_id, pc.retailer_id, pc.store_id, pc.store_name
    FROM offer_revisions or2
    JOIN products p ON p.id = or2.product_id
    JOIN price_contexts pc ON pc.id = or2.context_id
    WHERE or2.observed_at >= ? AND or2.observed_at <= ?
    ORDER BY or2.observed_at
  `).all(fromMs, toMs);

  const contextByKey = new Map();
  const observations = rows.map(r => {
    contextByKey.set(`${r.product_id}\u0000${r.store_id}`, r.context_id);
    const isAdvertisedDeal = r.price_promo_cents != null && r.price_promo_cents < r.price_regular_cents;
    const isMemberDeal = r.price_member_cents != null && r.price_member_cents < r.price_regular_cents;
    const hasReduction = isAdvertisedDeal || isMemberDeal;
    // A typed promotion is a retailer claim in its own right even without a
    // per-unit reduction (e.g. MULTIBUY "2 for $10"), so it is attached
    // whenever present — the old `hasReduction &&` gate silently discarded
    // 4,679 reduction-free claims (#177) and the whole record is lost.
    const hasPromotion = r.promotion_data != null;
    const observedAtIso = new Date(r.observed_at).toISOString();
    const observation = {
      product: {
        id: r.product_id,
        name: r.product_name,
        brand: r.product_brand,
        categories: r.product_category ? [r.product_category] : [],
        images: r.product_image ? [r.product_image] : [],
      },
      store: {
        id: r.store_id,
        name: r.store_name,
        retailer: r.retailer_id,
      },
      price: {
        regularCents: r.price_regular_cents,
        promoCents: r.price_promo_cents ?? undefined,
        memberCents: r.price_member_cents ?? undefined,
        comparative: r.comparative ? JSON.parse(r.comparative) : undefined,
      },
      observedAt: observedAtIso,
      lastSeenAt: observedAtIso,
      isOnSpecial: hasReduction || hasPromotion,
    };
    if (hasPromotion) observation.promotion = JSON.parse(r.promotion_data);
    return observation;
  });

  return { observations, contextByKey };
}

export function materializeDealSignals(db, { now }) {
  const fromMs = now - DEAL_SIGNAL_PARAMS.windowDays * DAY_MS;
  const { observations, contextByKey } = queryDealObservations(db, fromMs, now);

  const at = new Date(now).toISOString();
  const base = {
    calc_version: DEAL_SIGNALS_CALC_VERSION,
    baseline_window_days: DEAL_SIGNAL_PARAMS.baselineDays,
    min_samples: DEAL_SIGNAL_PARAMS.minSamples,
    price_policy: DEAL_SIGNAL_PARAMS.pricePolicy,
  };
  const signals = [];

  for (const sale of calculateSales(observations, {
    at,
    freshWithinDays: DEAL_SIGNAL_PARAMS.freshWithinDays,
    baselineDays: DEAL_SIGNAL_PARAMS.baselineDays,
    minSamples: DEAL_SIGNAL_PARAMS.minSamples,
    minDropPercent: DEAL_SIGNAL_PARAMS.minDropPercent,
    includeAllTimeLows: true,
    pricePolicy: DEAL_SIGNAL_PARAMS.pricePolicy,
  })) {
    const dropPercent = sale.dropPercent || 0;
    if (dropPercent <= 0 && !sale.isAllTimeLow) continue;
    signals.push({
      ...base,
      product_id: sale.product.id,
      context_id: contextByKey.get(`${sale.product.id}\u0000${sale.store.id}`),
      signal_kind: sale.isAllTimeLow ? 'all_time_low' : 'history_drop',
      // The computed 90-day baseline is the RECORD VERDICT, not a was-price:
      // the API exposes it as signal.baselineCents and the UI labels it as an
      // average. The retailer's own figures ride alongside in regular_cents /
      // promotion_data.
      reference_cents: sale.baseline?.averageCents || sale.current?.cents || 0,
      regular_cents: sale.regularCents ?? null,
      promotion_data: sale.promotion ? JSON.stringify(sale.promotion) : null,
      current_cents: sale.current?.cents || 0,
      drop_percent: dropPercent,
      calculated_at: Date.parse(sale.current?.observedAt || at),
    });
  }

  for (const sale of calculateOngoingSales(observations, {
    at,
    freshWithinDays: DEAL_SIGNAL_PARAMS.freshWithinDays,
    pricePolicy: DEAL_SIGNAL_PARAMS.pricePolicy,
  })) {
    const claim = sale.promotion;
    const hasReduction = sale.current?.cents != null && sale.regularCents > sale.current.cents;
    // Mirror the analytics gate: a member-only claim the active policy does not
    // admit is not a public deal (#178 owns the member path).
    const memberOnly = claim?.memberOnly === true || claim?.type === 'MEMBER_PRICE';
    const claimAdmissible = DEAL_SIGNAL_PARAMS.pricePolicy === 'member' || !memberOnly;
    const hasStatedClaim = claimAdmissible && claim != null && (
      (claim.savePercent != null && claim.savePercent > 0) ||
      (claim.saveCents != null && claim.saveCents > 0) ||
      claim.threshold != null
    );
    // Keep a row when the retailer actually reduced the price, or when a typed
    // promotion states a saving on its own (MULTIBUY "2 for $10"). A promotion
    // with no reduction and no stated saving ("new price" noise) is not a deal.
    if (!hasReduction && !hasStatedClaim) continue;
    // The discount we publish is the retailer's OWN claim, verbatim (#177):
    // promotion.savePercent where stated; the arithmetic fallback only covers
    // the residual reduction whose promotion omitted a percent.
    const dropPercent = claim?.savePercent ?? sale.savePercent ?? 0;
    signals.push({
      ...base,
      product_id: sale.product.id,
      context_id: contextByKey.get(`${sale.product.id}\u0000${sale.store.id}`),
      signal_kind: 'advertised_only',
      reference_cents: sale.regularCents || 0,
      regular_cents: sale.regularCents ?? null,
      promotion_data: claim ? JSON.stringify(claim) : null,
      current_cents: sale.current?.cents || 0,
      drop_percent: dropPercent,
      calculated_at: Date.parse(sale.current?.observedAt || at),
    });
  }

  return signals;
}
