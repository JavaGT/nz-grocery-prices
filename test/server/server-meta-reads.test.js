import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { CachedResponse, Server } from '../../src/server/server.js';

// Raw HTTP request: undici's fetch auto-decompresses and rewrites
// Accept-Encoding, hiding the wire behavior under test.
function rawRequest(port, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

// Projection-handle stub that counts _meta statement executions. `#projMeta`
// prepares once per handle and caches the statement, so the per-request cost
// is observable on `all()`, not on `prepare()`.
function metaCountingDb() {
  const db = { executions: 0 };
  db.prepare = () => ({
    all: () => {
      db.executions++;
      return [
        { key: 'jsonl_fingerprint', value: 'fp-test' },
        { key: 'built_at', value: '2026-10-07T00:00:00.000Z' },
        { key: 'records_imported', value: '42' },
      ];
    },
  });
  return db;
}

async function start(server) {
  const port = await server.start(0);
  return { port, stop: () => server.stop() };
}

describe('per-request _meta freshness reads (#254)', () => {
  it('a CachedResponse hit pays no _meta read — the frozen envelope is by design', async () => {
    const db = metaCountingDb();
    const server = new Server({ projDb: db });
    server.get('/api/cached', () => new CachedResponse({
      token: 'v1', body: { ok: true }, maxAgeMs: 60_000,
    }));
    const srv = await start(server);
    try {
      // Cold request: miss builds the frozen tail, so the envelope read is real.
      const res1 = await rawRequest(srv.port, '/api/cached');
      const b1 = JSON.parse(res1.body.toString());
      assert.equal(b1._freshness.fingerprint, 'fp-test',
        'stub path ran — a silent {exists:false} would false-green the count below');
      assert.equal(db.executions, 1);

      const afterFirst = db.executions;
      await rawRequest(srv.port, '/api/cached');
      assert.equal(db.executions - afterFirst, 0,
        'cache hit must skip the _meta read (the cached tail is frozen by design)');
    } finally {
      await srv.stop();
    }
  });

  it('ctx.freshness stays a memoized VALUE for handlers — one read per request', async () => {
    const db = metaCountingDb();
    const server = new Server({ projDb: db });
    let probe;
    server.get('/api/plain', ctx => {
      probe = { first: ctx.freshness, second: ctx.freshness, kind: typeof ctx.freshness };
      return { ok: true };
    });
    const srv = await start(server);
    try {
      const res = await rawRequest(srv.port, '/api/plain');
      const body = JSON.parse(res.body.toString());
      assert.equal(probe.kind, 'object', 'handlers read ctx.freshness as a value, not a thunk');
      assert.equal(probe.first, probe.second, 'both handler reads see the same snapshot');
      assert.equal(body._freshness.fingerprint, 'fp-test', 'envelope matches what the handler saw');
      assert.equal(db.executions, 1, 'exactly one _meta read for the whole request');
    } finally {
      await srv.stop();
    }
  });

  it('the finalize (cookie-only) path still carries _freshness with one read (#90, MUST-21a)', async () => {
    const db = metaCountingDb();
    const server = new Server({ projDb: db });
    server.get('/api/finalize', ctx => {
      // Handlers bake the name into the value themselves (private.js:125,140);
      // setCookie's name argument is decorative.
      ctx.setCookie('sid', 'sid=' + 'a'.repeat(64) + '; Path=/; HttpOnly; SameSite=Lax');
      // returns undefined → #finalizeResponse
    });
    const srv = await start(server);
    try {
      const res = await rawRequest(srv.port, '/api/finalize');
      assert.equal(res.status, 200);
      assert.ok(res.headers['set-cookie'][0].startsWith('sid='));
      const body = JSON.parse(res.body.toString());
      assert.equal(body._freshness.fingerprint, 'fp-test', 'envelope still present on the finalize path');
      assert.equal(db.executions, 1);
    } finally {
      await srv.stop();
    }
  });
});
