import {
  canonicalPair,
  findGtinMatches,
  findSourceIdMatches,
  findFuzzyCandidates,
  MATCHING_ALGORITHM_VERSION,
} from './matcher.js';

export class MatchingOrchestrator {
  #appDb;
  #products;

  constructor(appDb, products) {
    this.#appDb = appDb;
    this.#products = products;
  }

  runAutoMatches() {
    const gtinPairs = findGtinMatches(this.#products);
    const sourceIdPairs = findSourceIdMatches(this.#products);
    // #77 decision (a): when both identity finders produce the SAME pair,
    // GTIN wins explicitly — barcode identity is retailer-independent, and
    // precedence used to fall out of array order: the source-ID pair was
    // applied last, so the stored method/confidence flipped on every run
    // where the two evidences co-existed.
    const gtinPairKeys = new Set(
      gtinPairs.map((p) => canonicalPair(p.productAId, p.productBId).join('\u0000')),
    );
    const dedupedSourceIdPairs = sourceIdPairs.filter(
      (p) => !gtinPairKeys.has(canonicalPair(p.productAId, p.productBId).join('\u0000')),
    );
    return this.#persistMatches([...gtinPairs, ...dedupedSourceIdPairs]);
  }

  runFuzzyCandidates(options = {}) {
    const candidates = findFuzzyCandidates(this.#products, options);
    return this.#persistMatches(candidates);
  }

  runAllMatches(options = {}) {
    const auto = this.runAutoMatches();
    const fuzzy = this.runFuzzyCandidates(options);
    return { auto, fuzzy };
  }

  #persistMatches(pairs) {
    // One transaction for the whole batch: thousands of individual WAL commits
    // dominated matching runtime. Per-pair error handling is unchanged — a
    // failed statement aborts only itself, so the loop below keeps counting
    // errors and successes exactly as before.
    if (pairs.length > 0 && typeof this.#appDb.runInTransaction === 'function') {
      return this.#appDb.runInTransaction(() => this.#applyMatches(pairs));
    }
    return this.#applyMatches(pairs);
  }

  #applyMatches(pairs) {
    const result = { inserted: 0, skipped: 0, errors: [] };

    for (const pair of pairs) {
      try {
        const existing = this.#appDb.getMatchPair(pair.productAId, pair.productBId);

        if (existing) {
          if (existing.provenance === 'user') {
            result.skipped++;
            continue;
          }

          // #43 decision (Adopt): a confirmed pair is match truth. Only an
          // equally-confirmed pair may refresh the row (auto evidence
          // refresh below); a candidate-state pass — fuzzy, or any future
          // candidate producer — must never downgrade or churn a confirmed
          // row. The "never confirm fuzzy" hard rule now holds in both
          // directions: fuzzy can neither confirm nor de-confirm.
          if (existing.review_state === 'confirmed' && pair.reviewState !== 'confirmed') {
            result.skipped++;
            continue;
          }

          if (existing.review_state === 'confirmed' &&
              existing.input_evidence_hash === pair.evidenceHash) {
            result.skipped++;
            continue;
          }

          if (existing.review_state === 'rejected' &&
              existing.algorithm_version === MATCHING_ALGORITHM_VERSION &&
              existing.input_evidence_hash === pair.evidenceHash) {
            result.skipped++;
            continue;
          }

          this.#appDb.updateMatchPair(existing.id, {
            matchMethod: pair.matchMethod,
            confidence: pair.confidence,
            reviewState: pair.reviewState,
            provenance: pair.provenance,
            inputEvidenceHash: pair.evidenceHash,
          });
          result.inserted++;
        } else {
          this.#appDb.createMatchPair({
            productAId: pair.productAId,
            productBId: pair.productBId,
            matchMethod: pair.matchMethod,
            algorithmVersion: MATCHING_ALGORITHM_VERSION,
            confidence: pair.confidence,
            reviewState: pair.reviewState,
            provenance: pair.provenance,
            inputEvidenceHash: pair.evidenceHash,
          });
          result.inserted++;
        }
      } catch (err) {
        result.errors.push({
          pair: `${pair.productAId}↔${pair.productBId}`,
          error: err.message,
        });
      }
    }

    return result;
  }

  acceptMatch(pairId, reviewer) {
    const pair = this.#appDb.getMatchPairById(pairId);
    if (!pair) throw new Error(`Match pair ${pairId} not found`);
    this.#appDb.updateMatchReview(pairId, 'confirmed', reviewer);
  }

  rejectMatch(pairId, reviewer) {
    const pair = this.#appDb.getMatchPairById(pairId);
    if (!pair) throw new Error(`Match pair ${pairId} not found`);
    this.#appDb.updateMatchReview(pairId, 'rejected', reviewer);
  }
}
