// The stale-inode bug (#178): a read-only projection handle opened once keeps
// serving the deleted file's rows after a rebuild publishes with an atomic
// rename. These tests prove the bug exists (the held handle does NOT follow
// the path) and that ProjectionReader fixes it by re-opening on identity
// change, without a restart.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, renameSync, rmSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ProjectionReader } from '../../src/app/projection-reader.js';
import { ProjectionRepository } from '../../src/sqlite/projection-repository.js';
import { productRec, storeRec, offerRec, writeFixture } from '../server/server-helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const daysAgoIso = (n) => new Date(Date.now() - n * DAY).toISOString();

function buildProjection(dir, name, productId) {
  const jsonl = join(dir, `${name}.jsonl`);
  const dbPath = join(dir, `${name}.db`);
  writeFixture(jsonl, [
    productRec(productId),
    storeRec('paknsave:royaloak'),
    offerRec(productId, 'paknsave:royaloak', { regularCents: 500 }, { observedAt: daysAgoIso(1) }),
  ]);
  const repo = new ProjectionRepository(jsonl, dbPath);
  try { repo.rebuild({ force: true }); } finally { repo.close(); }
  return dbPath;
}

function productIds(db) {
  return db.prepare('SELECT id FROM products ORDER BY id').all().map(r => r.id);
}

test('ProjectionReader re-opens the handle when the projection file is replaced', () => {
  const dir = mkdtempSync(join(tmpdir(), 'projreader-'));
  try {
    const livePath = join(dir, 'prices.db');
    // First projection: product paknsave:a
    const firstDb = buildProjection(dir, 'first', 'paknsave:a');
    renameSync(firstDb, livePath);
    // Second projection: product paknsave:b
    const secondDb = buildProjection(dir, 'second', 'paknsave:b');

    const reader = new ProjectionReader(livePath);
    const handle1 = reader.getDb();
    assert.deepEqual(productIds(handle1), ['paknsave:a']);
    assert.equal(reader.generation, 1);
    const identity1 = reader.cacheIdentity;

    // Publish the second projection exactly as the rebuild does: an atomic
    // rename over the path, creating a NEW inode.
    renameSync(secondDb, livePath);

    // The OLD handle still reads the deleted inode — the silent staleness the
    // reader exists to fix.
    assert.deepEqual(productIds(handle1), ['paknsave:a'], 'a held handle keeps the old inode');

    // The reader notices and re-opens: no restart needed.
    const handle2 = reader.getDb();
    assert.notEqual(handle2, handle1, 'the handle was re-opened');
    assert.deepEqual(productIds(handle2), ['paknsave:b'], 'the live data is served');
    assert.equal(reader.generation, 2);
    assert.notEqual(reader.cacheIdentity, identity1, 'the cache identity changes with the inode');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ProjectionReader fails closed on an unknown identity and recovers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'projreader-'));
  try {
    const livePath = join(dir, 'prices.db');
    renameSync(buildProjection(dir, 'only', 'paknsave:a'), livePath);
    const backup = join(dir, 'backup.db');
    copyFileSync(livePath, backup);

    const reader = new ProjectionReader(livePath);
    assert.deepEqual(productIds(reader.getDb()), ['paknsave:a']);

    // Identity genuinely unknown (file gone): fail closed rather than serve
    // stale rows, and name the cause.
    rmSync(livePath);
    assert.throws(() => reader.getDb(), /ENOENT/);

    // Recovery: the next access re-opens once the file is back. The failure
    // was not cached.
    copyFileSync(backup, livePath);
    assert.deepEqual(productIds(reader.getDb()), ['paknsave:a']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
