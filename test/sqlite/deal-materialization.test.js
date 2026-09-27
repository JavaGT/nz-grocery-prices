// Deal-signal pre-materialization test (DECISIONLOG 2026-09-06). What this
// actually verifies: (1) round-trip fidelity — the rows the rebuild stores
// in deal_signals match the materializer's own shaping of the same fixture,
// read back through the projection; (2) the hardcoded fixture anchors pin
// concrete signal values, including the retailer's own claim (regular_cents +
// promotion_data) that calc version 2 added (#176/#177). It is NOT a
// runtime-parity check: since e58303b the /api/deals path serves the
// materialized rows directly and runs no analytics, so there is no independent
// runtime side left. The expected side consumes DEAL_SIGNAL_PARAMS exactly
// like the materializer, so the params pin below is what actually stops silent
// parameter drift.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { ProjectionRepository } from '../../src/sqlite/projection-repository.js';
import { productRec, storeRec, offerRec, writeFixture } from '../server/server-helpers.js';
import { queryDealObservations } from '../../src/sqlite/deal-materialization.js';
import { calculateSales, calculateOngoingSales } from '../../src/analytics.js';
import { DEAL_SIGNALS_CALC_VERSION, DEAL_SIGNAL_PARAMS } from '../../src/sqlite/deal-materialization.js';

const DAY = 24 * 60 * 60 * 1000;
const daysAgoIso = (n) => new Date(Date.now() - n * DAY).toISOString();

// The pin the header comment in deal-materialization.js promises. The parity
// expectations above consume DEAL_SIGNAL_PARAMS on both sides, so param drift
// alone passes every parity assert — this literal object is the actual pin:
// changing DEAL_SIGNAL_PARAMS means changing this object in the same commit
// AND bumping DEAL_SIGNALS_CALC_VERSION so published DBs advertise the new
// semantics (#139).
//
// Calc version 2 (#176/#177): calc version 1 published reference_cents as the
// was-price to the UI. Version 2 adds regular_cents + promotion_data (the
// retailer's own claim, verbatim) and sets advertised drop_percent to the
// retailer's savePercent rather than an arithmetic re-derivation. Same params,
// different row semantics — hence the version bump.
test('DEAL_SIGNAL_PARAMS are pinned; changing them requires a calc-version bump', () => {
  assert.deepEqual(DEAL_SIGNAL_PARAMS, {
    windowDays: 90,
    freshWithinDays: 7,
    baselineDays: 90,
    minSamples: 3,
    minDropPercent: 0,
    pricePolicy: 'public',
  });
  assert.equal(DEAL_SIGNALS_CALC_VERSION, '2');
});

const MULTIBUY = {
  type: 'MULTIBUY', memberOnly: false, threshold: 2, totalCents: 1099,
  saveCents: 49, savePercent: 8.18, description: 'Cadbury Roses 2 for $10.99',
};

function fixtureRecords() {
  return [
    productRec('paknsave:milk'), storeRec('paknsave:royaloak'),
    // history-backed: 4 baseline samples at 300, current at 200
    ...[30, 25, 20, 15].map(days =>
      offerRec('paknsave:milk', 'paknsave:royaloak', { regularCents: 300 }, { observedAt: daysAgoIso(days) })),
    offerRec('paknsave:milk', 'paknsave:royaloak', { regularCents: 200 }, { observedAt: daysAgoIso(1) }),
    // advertised: promo live now, retailer's own claim agrees with arithmetic
    productRec('ww:bread'), storeRec('ww:online'),
    offerRec('ww:bread', 'ww:online', { regularCents: 250, promoCents: 200 }, {
      observedAt: daysAgoIso(1),
      promotion: { type: 'SPECIAL', savePercent: 20 },
    }),
    // MULTIBUY with a per-unit reduction: threshold/description must survive
    productRec('ww:multibuy'),
    offerRec('ww:multibuy', 'ww:online', { regularCents: 599, promoCents: 550 }, {
      observedAt: daysAgoIso(1), promotion: MULTIBUY,
    }),
    // MULTIBUY with NO per-unit reduction: only the bundle claim exists. It is
    // still a deal (the retailer stated one) and must materialize with its
    // threshold/description, not be silently dropped (#177).
    productRec('ww:bundlefree'),
    offerRec('ww:bundlefree', 'ww:online', { regularCents: 500 }, {
      observedAt: daysAgoIso(1),
      promotion: { type: 'MULTIBUY', memberOnly: false, threshold: 2, totalCents: 900, saveCents: 100, savePercent: 10, description: '2 for $9' },
    }),
    // Retailer states 0% while the arithmetic says ~19.97%. The app must quote
    // the retailer's own figure, NOT re-derive it (#177: worst-gap case).
    productRec('ww:lie'),
    offerRec('ww:lie', 'ww:online', { regularCents: 2999, promoCents: 2400 }, {
      observedAt: daysAgoIso(1),
      promotion: { type: 'SPECIAL', memberOnly: false, saveCents: 599, savePercent: 0 },
    }),
    // member-only claim under the public policy: a non-member pays regular, so
    // it must NOT surface as a public deal (#178 owns the member path).
    productRec('ww:member'),
    offerRec('ww:member', 'ww:online', { regularCents: 1000, memberCents: 800 }, {
      observedAt: daysAgoIso(1),
      promotion: { type: 'MEMBER_PRICE', memberOnly: true, saveCents: 200, savePercent: 20 },
    }),
  ];
}

// Mirrors the materializer's shaping (round-trip side). The literal anchors in
// the test body below are the non-tautological pin.
function expectedSignals(db, now) {
  const observations = queryDealObservations(db, now - DEAL_SIGNAL_PARAMS.windowDays * DAY, now).observations;
  const at = new Date(now).toISOString();
  const out = [];
  for (const sale of calculateSales(observations, {
    at, freshWithinDays: DEAL_SIGNAL_PARAMS.freshWithinDays, baselineDays: DEAL_SIGNAL_PARAMS.baselineDays,
    minSamples: DEAL_SIGNAL_PARAMS.minSamples, minDropPercent: DEAL_SIGNAL_PARAMS.minDropPercent,
    includeAllTimeLows: true, pricePolicy: DEAL_SIGNAL_PARAMS.pricePolicy,
  })) {
    const dropPercent = sale.dropPercent || 0;
    if (dropPercent <= 0 && !sale.isAllTimeLow) continue;
    out.push({
      kind: sale.isAllTimeLow ? 'all_time_low' : 'history_drop',
      productId: sale.product.id,
      referenceCents: sale.baseline?.averageCents || sale.current?.cents || 0,
      regularCents: sale.regularCents ?? null,
      promotionData: sale.promotion ?? null,
      currentCents: sale.current?.cents || 0,
      dropPercent,
      calculatedAt: sale.current?.observedAt || at,
    });
  }
  for (const sale of calculateOngoingSales(observations, {
    at, freshWithinDays: DEAL_SIGNAL_PARAMS.freshWithinDays, pricePolicy: DEAL_SIGNAL_PARAMS.pricePolicy,
  })) {
    const claim = sale.promotion;
    const hasReduction = sale.current?.cents != null && sale.regularCents > sale.current.cents;
    const memberOnly = claim?.memberOnly === true || claim?.type === 'MEMBER_PRICE';
    const claimAdmissible = DEAL_SIGNAL_PARAMS.pricePolicy === 'member' || !memberOnly;
    const hasStatedClaim = claimAdmissible && claim != null && (
      (claim.savePercent != null && claim.savePercent > 0) ||
      (claim.saveCents != null && claim.saveCents > 0) ||
      claim.threshold != null
    );
    if (!hasReduction && !hasStatedClaim) continue;
    out.push({
      kind: 'advertised_only',
      productId: sale.product.id,
      referenceCents: sale.regularCents || 0,
      regularCents: sale.regularCents ?? null,
      promotionData: claim ?? null,
      currentCents: sale.current?.cents || 0,
      dropPercent: claim?.savePercent ?? sale.savePercent ?? 0,
      calculatedAt: sale.current?.observedAt,
    });
  }
  return out.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

function storedSignals(db) {
  return db.prepare(`
    SELECT signal_kind AS kind, product_id AS productId, reference_cents AS referenceCents,
           regular_cents AS regularCents, promotion_data AS promotionData,
           current_cents AS currentCents, drop_percent AS dropPercent, calculated_at AS calculatedAt
    FROM deal_signals
  `).all().map(r => ({
    ...r,
    promotionData: r.promotionData ? JSON.parse(r.promotionData) : null,
    calculatedAt: new Date(r.calculatedAt).toISOString(),
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

function buildFixtureDb(records) {
  const dir = mkdtempSync(join(tmpdir(), 'dealmat-'));
  const jsonl = join(dir, 'a.jsonl');
  const dbPath = join(dir, 'prices.db');
  writeFixture(jsonl, records);
  const repo = new ProjectionRepository(jsonl, dbPath);
  try { repo.rebuild({ force: true }); } finally { repo.close(); }
  return { dir, dbPath };
}

test('rebuild-materialized deal_signals round-trip the materializer shaping (fixture-anchored)', () => {
  const { dir, dbPath } = buildFixtureDb(fixtureRecords());
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const expected = expectedSignals(db, Date.now());
    const actual = storedSignals(db);
    assert.equal(actual.length, 5, 'one history + four advertised signals');
    assert.deepEqual(actual, expected);

    const kinds = actual.map(s => s.kind).sort();
    assert.deepEqual(kinds, ['advertised_only', 'advertised_only', 'advertised_only', 'advertised_only', 'all_time_low']);
    const byId = Object.fromEntries(actual.map(s => [s.productId, s]));

    // history-backed: reference_cents is the COMPUTED baseline; regular_cents
    // is the retailer's own current regular; there is no promotion.
    const milk = byId['paknsave:milk'];
    assert.equal(milk.kind, 'all_time_low');
    assert.equal(milk.referenceCents, 300);
    assert.equal(milk.regularCents, 200);
    assert.equal(milk.promotionData, null);
    assert.equal(milk.currentCents, 200);

    // advertised with a matching claim: drop_percent is the retailer's own.
    const bread = byId['ww:bread'];
    assert.equal(bread.referenceCents, 250);
    assert.equal(bread.regularCents, 250);
    assert.equal(bread.currentCents, 200);
    assert.equal(bread.dropPercent, 20);
    assert.deepEqual(bread.promotionData, { type: 'SPECIAL', savePercent: 20 });

    // MULTIBUY: the whole typed record survives — threshold, total, description.
    const multibuy = byId['ww:multibuy'];
    assert.equal(multibuy.dropPercent, 8.18);
    assert.deepEqual(multibuy.promotionData, MULTIBUY);

    // reduction-free MULTIBUY materializes (the bundle IS the deal).
    const bundlefree = byId['ww:bundlefree'];
    assert.equal(bundlefree.kind, 'advertised_only');
    assert.equal(bundlefree.currentCents, 500);
    assert.equal(bundlefree.dropPercent, 10);
    assert.equal(bundlefree.promotionData.threshold, 2);
    assert.equal(bundlefree.promotionData.description, '2 for $9');

    // retailer says 0%: quote it, do NOT re-derive the 19.97% arithmetic.
    const lie = byId['ww:lie'];
    assert.equal(lie.dropPercent, 0, "the retailer's own 0% is quoted verbatim");
    assert.equal(lie.promotionData.saveCents, 599);
    assert.equal(lie.promotionData.savePercent, 0);
    assert.equal(lie.regularCents, 2999);
    assert.equal(lie.currentCents, 2400);

    // A member-only claim under the public policy is not a public deal.
    assert.equal(byId['ww:member'], undefined, 'member-only claim must not be a public deal');

    const version = db.prepare("SELECT value FROM _meta WHERE key = 'deal_signals_calc_version'").get();
    assert.equal(version?.value, DEAL_SIGNALS_CALC_VERSION);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rebuild of an archive with no in-window offers stores zero signals', () => {
  const { dir, dbPath } = buildFixtureDb([productRec('paknsave:x'), storeRec('paknsave:royaloak')]);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT COUNT(*) c FROM deal_signals').get().c, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
