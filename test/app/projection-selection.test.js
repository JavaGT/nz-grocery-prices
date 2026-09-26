import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveProjectionPath } from '../../src/app/server.js';

// The server prefers data/prices-breadth.db over data/prices.db so the UI stops
// reading the stale July archive. prices.db still points at prices.jsonl, whose
// observations are older than DEAL_SIGNAL_PARAMS.freshWithinDays, so it
// materialises zero deal_signals and the app renders no deals at all.
//
// This imports the real resolver rather than restating it: a test that asserts
// against an inline copy of the expression it is meant to pin is a tautology.

function dataDirWith(...files) {
  const dir = mkdtempSync(join(tmpdir(), 'pm-db-'));
  for (const f of files) writeFileSync(join(dir, f), '');
  return dir;
}

test('PRICES_DB wins over everything, so a caller can pin either projection', () => {
  const dataDir = dataDirWith('prices-breadth.db', 'prices.db');
  const chosen = resolveProjectionPath({ PRICES_DB: '/custom/pinned.db' }, dataDir);
  assert.equal(chosen, '/custom/pinned.db');
});

test('prefers the breadth projection when it has been built', () => {
  const dataDir = dataDirWith('prices-breadth.db', 'prices.db');
  assert.equal(
    resolveProjectionPath({}, dataDir),
    join(dataDir, 'prices-breadth.db'),
  );
});

test('falls back to prices.db when no breadth projection exists', () => {
  const dataDir = dataDirWith('prices.db');
  assert.equal(resolveProjectionPath({}, dataDir), join(dataDir, 'prices.db'));
});

test('falls back to prices.db when the data dir is empty (rebuild path)', () => {
  const dataDir = dataDirWith();
  assert.equal(resolveProjectionPath({}, dataDir), join(dataDir, 'prices.db'));
});

test('the projection choice never resolves to app.db', () => {
  const dataDir = dataDirWith('prices-breadth.db', 'app.db');
  // The two-DB boundary is load-bearing: a rebuild that opens app.db is a
  // critical bug, so the default choice must stay inside the prices.* family.
  assert.notEqual(resolveProjectionPath({}, dataDir), join(dataDir, 'app.db'));
});
