// One authority for SQLite JSON text columns (#252). These tests pin the
// contract every rewired site (projection-repository, public.js
// parseJsonOrNull, deal-materialization parseJsonOrUndefined) relies on.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { parseJsonColumn } from '../../src/sqlite/parse-json-column.js';

describe('parseJsonColumn (#252)', () => {
  it('parses valid JSON text', () => {
    assert.deepEqual(parseJsonColumn('{"a":1}'), { a: 1 });
    assert.equal(parseJsonColumn('42'), 42);
  });

  it('null and undefined fall back (default null, or the given fallback)', () => {
    assert.equal(parseJsonColumn(null), null);
    assert.equal(parseJsonColumn(undefined), null);
    assert.deepEqual(parseJsonColumn(null, { fallback: {} }), {});
    // An explicit `fallback: undefined` is honored (key presence, not a
    // destructuring default): the materializer's absent-means-undefined
    // contract relies on it.
    assert.equal(parseJsonColumn(null, { fallback: undefined }), undefined);
    assert.equal(parseJsonColumn('bad', { fallback: undefined }), undefined);
  });

  it('non-string input passes through unchanged', () => {
    const shaped = { measure: 'EA', display: '$1.00 / 1EA' };
    assert.equal(parseJsonColumn(shaped), shaped);
  });

  it('malformed text falls back and reports through onError', () => {
    const failures = [];
    const out = parseJsonColumn('{"unterminated', { fallback: null, onError: e => failures.push(e) });
    assert.equal(out, null);
    assert.equal(failures.length, 1);
    assert.ok(failures[0] instanceof Error);
  });

  it('empty string is malformed, not absent — onError sees it like any other bad value', () => {
    const failures = [];
    const out = parseJsonColumn('', { fallback: [], onError: e => failures.push(e) });
    assert.deepEqual(out, []);
    assert.equal(failures.length, 1, 'the rebuild error summary must count empty strings');
  });

  it('coerce re-checks the parsed shape and replaces wrong shapes', () => {
    const asObject = p => (p === null || typeof p !== 'object' ? {} : p);
    assert.deepEqual(parseJsonColumn('null', { coerce: asObject }), {});
    assert.deepEqual(parseJsonColumn('7', { coerce: asObject }), {});
    assert.deepEqual(parseJsonColumn('{"url":"x"}', { coerce: asObject }), { url: 'x' });
  });

  it('the repository sites in one picture: comparative / sourceData / snapshots', () => {
    // comparative: absent when unparsable
    assert.equal(parseJsonColumn('not json'), null);
    // sourceData: always an object (arrays pass, as in the pre-#252 code —
    // typeof [] === 'object'; an array source blob simply reads as no fields)
    const src = v => parseJsonColumn(v, { fallback: {}, coerce: p => (p === null || typeof p !== 'object' ? {} : p) });
    assert.deepEqual(src('42'), {});
    assert.deepEqual(src('{"retailerProductId":"r1"}'), { retailerProductId: 'r1' });
    // snapshots: always arrays
    const arr = v => parseJsonColumn(v, { fallback: [], coerce: p => (Array.isArray(p) ? p : []) });
    assert.deepEqual(arr('{"a":1}'), []);
    assert.deepEqual(arr('["p1","p2"]'), ['p1', 'p2']);
  });
});
