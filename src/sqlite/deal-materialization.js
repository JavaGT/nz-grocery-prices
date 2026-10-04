import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { calculateSales, calculateOngoingSales, RECORD_LOW_MIN_SPAN_DAYS } from '../analytics.js';
import { fingerprint } from '../archive-records.js';
import { parseJsonColumn } from './parse-json-column.js';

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
// Semantics revision 3 (#178): the persisted low kind is `observed_record_low`
// (never `all_time_low`), it carries its own evidence columns
// (observed_samples / observed_from / observed_to), and the record verdict
// gained a 14-day span gate beside the 3-sample gate.
//
// The calc version is DERIVED, never hand-bumped (#178): a comment plus a
// literal test cannot stop a semantic change from silently reusing the old
// version, so the published value is a SHA-256 manifest over every
// DEAL_SIGNAL_PARAMS key/value, the explicit includeAllTimeLows argument, the
// semantics revision below, the BYTES of analytics.js and this file, and the
// ordered projection schema_migrations (name, sql_hash) pairs. Object keys are
// serialised with the locale-pinned comparator in archive-records.js
// (DECISIONLOG 2026-08-23 CORE-2 M1), so the digest is machine-independent.

// Bump ONLY when the MEANING of a persisted column changes in a way the
// manifest cannot see (it already hashes both source files). The version
// itself is never hand-edited.
export const DEAL_SIGNAL_SEMANTICS_REVISION = '3';

// The materializer always includes record lows, so a zero-drop record low is
// still a signal. Named so the manifest and the calculateSales call cannot
// drift apart.
const INCLUDE_ALL_TIME_LOWS = true;

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEAL_SIGNAL_PARAMS = {
  windowDays: 90,
  freshWithinDays: 7,
  baselineDays: 90,
  minSamples: 3,
  minDropPercent: 0,
  pricePolicy: 'public',
};

// Source bytes are part of the identity: a semantic edit to either file must
// change the derived version even when no parameter and no migration did.
const ANALYTICS_URL = new URL('../analytics.js', import.meta.url);
const MATERIALIZATION_URL = new URL('./deal-materialization.js', import.meta.url);

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Builds the canonical semantic manifest the calc version is derived from
 * (#178). Every field is an input whose change must change the identity; the
 * `inputs` overrides exist ONLY so a test can prove that sensitivity without
 * mutating source files — production always calls this with no overrides.
 */
export function buildDealSignalsVersionManifest(db, inputs = {}) {
  const migrations = inputs.migrations ?? db
    .prepare('SELECT name, sql_hash FROM schema_migrations ORDER BY id')
    .all()
    .map(row => ({ name: row.name, sqlHash: row.sql_hash }));

  return {
    params: inputs.params ?? DEAL_SIGNAL_PARAMS,
    includeAllTimeLows: inputs.includeAllTimeLows ?? INCLUDE_ALL_TIME_LOWS,
    semanticsRevision: inputs.semanticsRevision ?? DEAL_SIGNAL_SEMANTICS_REVISION,
    recordLowMinSpanDays: inputs.recordLowMinSpanDays ?? RECORD_LOW_MIN_SPAN_DAYS,
    analyticsSha256: inputs.analyticsSha256 ?? sha256Hex(readFileSync(ANALYTICS_URL)),
    materializationSha256: inputs.materializationSha256 ?? sha256Hex(readFileSync(MATERIALIZATION_URL)),
    migrations,
  };
}

/**
 * Derives the deal-signal calculation identity from the full semantic
 * manifest (#178). `db` must already have the projection migrations applied —
 * the ordered (name, sql_hash) pairs are part of the identity, so a new or
 * edited migration changes the version. Returns a 64-char hex digest.
 */
export function deriveDealSignalsCalcVersion(db, inputs) {
  return fingerprint(buildDealSignalsVersionManifest(db, inputs));
}

// Observation-shaped feed over the projection's 90-day deal window — the
// single source both the runtime analytics pass and the rebuild-time
// materialization consume. Returns the mapped observations plus a
// (productId, storeId) -> price_contexts.id map for signal rows, and the
// list of malformed JSON fields it met (`comparative`/`promotion_data` are
// collector-written text we do not control; one malformed value must cost
// its field, never the whole rebuild — #187, mirroring parseJsonOrNull on
// the read path in src/server/handlers/public.js). An unparsable promotion
// is no claim at all: the observation falls back to absent and isOnSpecial
// falls back to the price reduction.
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
  const malformedJson = [];
  // Thin wrapper over the shared guard (#252): unlike the read path's
  // parseJsonOrNull, a parse failure is OBSERVED — it feeds the rebuild's
  // error summary so a malformed column is countable, not silent.
  const parseJsonOrUndefined = (value, field, r) => parseJsonColumn(value, {
    fallback: undefined,
    onError: () => malformedJson.push(`${field} product_id=${r.product_id} observed_at=${r.observed_at}`),
  });
  const observations = rows.map(r => {
    contextByKey.set(`${r.product_id}\u0000${r.store_id}`, r.context_id);
    const isAdvertisedDeal = r.price_promo_cents != null && r.price_promo_cents < r.price_regular_cents;
    const isMemberDeal = r.price_member_cents != null && r.price_member_cents < r.price_regular_cents;
    const hasReduction = isAdvertisedDeal || isMemberDeal;
    // A typed promotion is a retailer claim in its own right even without a
    // per-unit reduction (e.g. MULTIBUY "2 for $10"), so it is attached
    // whenever present — the old `hasReduction &&` gate silently discarded
    // 4,679 reduction-free claims (#177) and the whole record is lost.
    const promotion = parseJsonOrUndefined(r.promotion_data, 'promotion_data', r);
    const hasPromotion = promotion != null;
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
        comparative: parseJsonOrUndefined(r.comparative, 'comparative', r),
      },
      observedAt: observedAtIso,
      lastSeenAt: observedAtIso,
      isOnSpecial: hasReduction || hasPromotion,
    };
    if (hasPromotion) observation.promotion = promotion;
    return observation;
  });

  return { observations, contextByKey, malformedJson };
}

export function materializeDealSignals(db, { now, calcVersion = deriveDealSignalsCalcVersion(db), onWarning } = {}) {
  const fromMs = now - DEAL_SIGNAL_PARAMS.windowDays * DAY_MS;
  const { observations, contextByKey, malformedJson } = queryDealObservations(db, fromMs, now);
  // Data loss must be visible, never silent: the caller decides where the
  // warning lands (the rebuild folds it into its error summary).
  if (malformedJson.length > 0) {
    onWarning?.(`deal-materialization: ${malformedJson.length} malformed JSON field(s) cost their field, first: ${malformedJson[0]}`);
  }

  const at = new Date(now).toISOString();
  const base = {
    calc_version: calcVersion,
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
    includeAllTimeLows: INCLUDE_ALL_TIME_LOWS,
    pricePolicy: DEAL_SIGNAL_PARAMS.pricePolicy,
  })) {
    const dropPercent = sale.dropPercent || 0;
    if (dropPercent <= 0 && !sale.isRecordLow) continue;
    const observedFrom = sale.recordLow?.firstObservedAt
      ? Date.parse(sale.recordLow.firstObservedAt)
      : null;
    const observedTo = sale.recordLow?.lastObservedAt
      ? Date.parse(sale.recordLow.lastObservedAt)
      : null;
    signals.push({
      ...base,
      product_id: sale.product.id,
      context_id: contextByKey.get(`${sale.product.id}\u0000${sale.store.id}`),
      signal_kind: sale.isRecordLow ? 'observed_record_low' : 'history_drop',
      // The computed 90-day baseline is the RECORD VERDICT, not a was-price:
      // the API exposes it as signal.baselineCents and the UI labels it as an
      // average. The retailer's own figures ride alongside in regular_cents /
      // promotion_data.
      reference_cents: sale.baseline?.averageCents || sale.current?.cents || 0,
      regular_cents: sale.regularCents ?? null,
      promotion_data: sale.promotion ? JSON.stringify(sale.promotion) : null,
      // The record verdict's own evidence (#178), never a configured floor.
      observed_samples: sale.recordLow?.sampleCount ?? null,
      observed_from: observedFrom,
      observed_to: observedTo,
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
      // Advertised rows carry no history verdict, so no record evidence.
      observed_samples: null,
      observed_from: null,
      observed_to: null,
      current_cents: sale.current?.cents || 0,
      drop_percent: dropPercent,
      calculated_at: Date.parse(sale.current?.observedAt || at),
    });
  }

  return signals;
}
