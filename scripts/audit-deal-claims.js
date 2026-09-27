#!/usr/bin/env node
// Read-only audit: does the was-price the app serves match the retailer's OWN
// claim? (#176/#177)
//
// Two measurements, both joining each signal to its latest offer per
// (product_id, context_id) via ROW_NUMBER — a naive join fans out and inflates
// the counts.
//
//   A. shown was-price vs the retailer's regularCents:
//        new schema -> the served was-price is `regular_cents`, but ONLY when a
//                      typed promotion exists (`promotion_data IS NOT NULL`)
//        old schema -> `reference_cents` was served as the was-price
//      A truthful app reports 0 differing rows.
//
//   B. advertised_only drop_percent vs the retailer's promotion.savePercent:
//        new schema -> the stored `promotion_data`
//        old schema -> the latest offer's `promotion_data`
//      A truthful app reports 0 rows differing by more than 0.5pt.
//
// Usage: node scripts/audit-deal-claims.js [--db data/prices-breadth.db]
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const args = process.argv.slice(2);
let dbPath = resolve('data/prices-breadth.db');
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--db') dbPath = resolve(args[++i]);
  else if (args[i] === '--help' || args[i] === '-h') {
    console.log('Usage: node scripts/audit-deal-claims.js [--db <projection.db>]');
    process.exit(0);
  } else {
    console.error(`Unknown option: ${args[i]}`);
    process.exit(1);
  }
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const LATEST = `
  WITH ranked AS (
    SELECT or2.product_id, or2.context_id, or2.price_regular_cents,
           or2.price_promo_cents, or2.price_member_cents, or2.promotion_data,
           ROW_NUMBER() OVER (
             PARTITION BY or2.product_id, or2.context_id ORDER BY or2.observed_at DESC
           ) AS rn
    FROM offer_revisions or2
  )
  SELECT * FROM ranked WHERE rn = 1
`;

const cols = new Set(db.prepare('PRAGMA table_info(deal_signals)').all().map(c => c.name));
const hasClaimColumns = cols.has('regular_cents') && cols.has('promotion_data');
const claimExists = hasClaimColumns ? 'ds.promotion_data IS NOT NULL' : 'latest.promotion_data IS NOT NULL';

const total = db.prepare('SELECT COUNT(*) c FROM deal_signals').get().c;

const shownRef = hasClaimColumns ? 'CASE WHEN ds.promotion_data IS NOT NULL THEN ds.regular_cents ELSE NULL END' : 'ds.reference_cents';
const a = db.prepare(`
  WITH latest AS (${LATEST})
  SELECT
    SUM(CASE WHEN ${shownRef} IS NOT NULL THEN 1 ELSE 0 END) AS shown,
    SUM(CASE WHEN ${shownRef} IS NOT NULL AND ${shownRef} IS NOT latest.price_regular_cents THEN 1 ELSE 0 END) AS differs
  FROM deal_signals ds
  JOIN latest ON latest.product_id = ds.product_id AND latest.context_id = ds.context_id
`).get();

const savePercent = hasClaimColumns
  ? "json_extract(ds.promotion_data, '$.savePercent')"
  : "json_extract(latest.promotion_data, '$.savePercent')";
const b = db.prepare(`
  WITH latest AS (${LATEST})
  SELECT
    COUNT(*) AS rows,
    SUM(CASE WHEN ${savePercent} IS NOT NULL THEN 1 ELSE 0 END) AS with_claim,
    SUM(CASE WHEN ${savePercent} IS NOT NULL
              AND ABS(ds.drop_percent - ${savePercent}) > 0.5 THEN 1 ELSE 0 END) AS differs
  FROM deal_signals ds
  JOIN latest ON latest.product_id = ds.product_id AND latest.context_id = ds.context_id
  WHERE ds.signal_kind = 'advertised_only'
`).get();

const kinds = db.prepare('SELECT signal_kind k, COUNT(*) c FROM deal_signals GROUP BY k ORDER BY c DESC').all();

console.log(`db: ${dbPath}`);
console.log(`schema: ${hasClaimColumns ? 'claim columns present (post-#176/#177)' : 'legacy (reference_cents served as was-price)'}`);
console.log(`signals: ${total}`);
console.log(`by kind: ${kinds.map(k => `${k.k}=${k.c}`).join(' ')}`);
console.log('');
console.log('A. shown was-price vs retailer regularCents');
console.log(`   rows showing a was-price: ${a.shown}`);
console.log(`   differ from the retailer's regular: ${a.differs}`);
console.log('');
console.log('B. advertised_only shown drop vs retailer promotion.savePercent');
console.log(`   rows with a retailer savePercent: ${b.with_claim}`);
console.log(`   differ by > 0.5pt: ${b.differs}`);

db.close();
