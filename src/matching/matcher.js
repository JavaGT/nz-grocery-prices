import { createHash } from 'node:crypto';
import { normalizeGTIN, tokenizeName, normalizeBrand } from './normalize.js';
import { computeFuzzyScore, DEFAULT_FUZZY_THRESHOLD } from './fuzz.js';

// '1.1.0' (#225): normalizeGTIN admits only the four GS1 retail lengths
// (8/12/13/14), so 9/10/11-digit codes can no longer produce an auto_gtin
// pair at all. A stale '1.0.0'-confirmed row for such a code would persist
// (the orchestrator never downgrades a confirmed row); moot today because
// app.db.product_match_pairs is empty.
export const MATCHING_ALGORITHM_VERSION = '1.1.0';
export const FUZZY_BRAND_GROUP_MAX_SIZE = 20;
export const FUZZY_BATCH_CAP = 1000;

export function canonicalPair(idA, idB) {
  return idA < idB ? [idA, idB] : [idB, idA];
}

// Hash pair evidence over the products in canonical ID order (the same
// discipline canonicalPair applies to the pair IDs) so evidence hashing is
// order-independent. Fuzzy evidence is where argument order historically
// bit: distinct names/brands/sizes hashed in argument order churned
// candidate pairs when discovery order flipped. GTIN and source-id pairs
// share their group key, so their hashes were already value-symmetric —
// canonical ordering keeps the three hashers uniform and guards future
// evidence fields. `extractors` each map the pair to one evidence field,
// hashed per field as A\x00B with fields joined by \x00 — the same byte
// layout the hashers always emitted.
function hashPairEvidence(productA, productB, extractors) {
  const [first, second] = productA.id < productB.id
    ? [productA, productB]
    : [productB, productA];
  const hash = createHash('sha256');
  extractors.forEach((extract, i) => {
    if (i > 0) hash.update('\x00');
    hash.update(extract(first));
    hash.update('\x00');
    hash.update(extract(second));
  });
  return hash.digest('hex');
}

export function evidenceHashForGtin(productA, productB) {
  // Hash the normalized GTINs — the identity findGtinMatches grouped the
  // pair by — so raw strings differing only by whitespace yield one stable
  // hash instead of churning the pair on every orchestrator run. The ?? ''
  // only covers impossible-in-practice unnormalized input; hash.update
  // needs a string.
  return hashPairEvidence(productA, productB, [
    (product) => normalizeGTIN(product.gtin) ?? '',
  ]);
}

export function evidenceHashForSourceId(productA, productB) {
  return hashPairEvidence(productA, productB, [
    (product) => String(product.source_id || ''),
  ]);
}

export function evidenceHashForFuzzy(productA, productB) {
  return hashPairEvidence(productA, productB, [
    (product) => String(product.name || ''),
    (product) => String(product.brand || ''),
    (product) => String(product.size || ''),
  ]);
}

export function findGtinMatches(products) {
  const byGtin = new Map();
  for (const p of products) {
    const normalized = normalizeGTIN(p.gtin);
    if (!normalized) continue;
    if (!byGtin.has(normalized)) byGtin.set(normalized, []);
    byGtin.get(normalized).push(p);
  }

  const matches = [];
  for (const [, group] of byGtin) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const [aId, bId] = canonicalPair(group[i].id, group[j].id);
        matches.push({
          productAId: aId,
          productBId: bId,
          productA: group[i],
          productB: group[j],
          matchMethod: 'auto_gtin',
          confidence: 1.0,
          reviewState: 'confirmed',
          provenance: 'system',
          evidenceHash: evidenceHashForGtin(group[i], group[j]),
        });
      }
    }
  }
  return matches;
}

export function findSourceIdMatches(products) {
  const bySourceId = new Map();
  for (const p of products) {
    if (!p.source_id) continue;
    const rid = p.retailer_id;
    if (!rid || (rid !== 'paknsave' && rid !== 'newworld')) continue;
    if (!bySourceId.has(p.source_id)) bySourceId.set(p.source_id, []);
    bySourceId.get(p.source_id).push(p);
  }

  const matches = [];
  for (const [, group] of bySourceId) {
    if (group.length < 2) continue;
    const hasPaknsave = group.some(p => p.retailer_id === 'paknsave');
    const hasNewworld = group.some(p => p.retailer_id === 'newworld');
    if (!(hasPaknsave && hasNewworld)) continue;

    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        if (group[i].retailer_id === group[j].retailer_id) continue;
        const [aId, bId] = canonicalPair(group[i].id, group[j].id);
        matches.push({
          productAId: aId,
          productBId: bId,
          productA: group[i],
          productB: group[j],
          matchMethod: 'auto_source_id',
          confidence: 1.0,
          reviewState: 'confirmed',
          provenance: 'system',
          evidenceHash: evidenceHashForSourceId(group[i], group[j]),
        });
      }
    }
  }
  return matches;
}

// Precomputes tokenization/brand normalization once per product so pair
// scoring never redoes it. Returns a copy enriched with _tokens and
// _normalizedBrand.
export function prepareProductForFuzzy(product) {
  return {
    ...product,
    _tokens: tokenizeName(product.name),
    _normalizedBrand: normalizeBrand(product.brand),
  };
}

export function prepareProductsForFuzzy(products) {
  return products.map(prepareProductForFuzzy);
}

export function findFuzzyCandidates(products, options = {}) {
  const threshold = options.threshold ?? DEFAULT_FUZZY_THRESHOLD;
  const brandMaxSize = options.brandGroupMaxSize ?? FUZZY_BRAND_GROUP_MAX_SIZE;
  const batchCap = options.batchCap ?? FUZZY_BATCH_CAP;

  // Group the raw products first; preparation (tokenize + spread) is deferred
  // per group because the batch cap usually stops the scan after a handful of
  // brand groups — eagerly preparing every product wasted most of the work.
  const byBrand = new Map();
  for (const p of products) {
    const brand = normalizeBrand(p.brand) || '__no_brand__';
    if (!byBrand.has(brand)) byBrand.set(brand, []);
    byBrand.get(brand).push(p);
  }

  const candidates = [];

  for (const [, group] of byBrand) {
    if (group.length > brandMaxSize) continue;

    const scorable = prepareProductsForFuzzy(group)
      .filter(p => p._tokens.length > 0);

    for (let i = 0; i < scorable.length && candidates.length < batchCap; i++) {
      for (let j = i + 1; j < scorable.length && candidates.length < batchCap; j++) {
        const { score, breakdown, isCandidate } = computeFuzzyScore(
          scorable[i], scorable[j], { threshold },
        );

        if (!isCandidate) continue;

        const [aId, bId] = canonicalPair(scorable[i].id, scorable[j].id);
        candidates.push({
          productAId: aId,
          productBId: bId,
          productA: scorable[i],
          productB: scorable[j],
          matchMethod: 'fuzzy_candidate',
          confidence: score,
          reviewState: 'candidate',
          provenance: 'system',
          evidenceHash: evidenceHashForFuzzy(scorable[i], scorable[j]),
          scoreBreakdown: breakdown,
        });
      }
    }
  }

  return candidates;
}
