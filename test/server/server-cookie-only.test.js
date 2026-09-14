import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer } from './server-helpers.js';

// The documented "set a cookie, return no body" handler shape goes through
// #finalizeResponse, whose body must carry the same `_requestId` key as
// every other response (#86 — it used to reference an undefined variable).
describe('cookie-only finalize response', () => {
  it('completes a handler that sets a cookie and returns undefined', async () => {
    const t = await createTestServer({});
    try {
      t.server.get('/api/cookie-only', (ctx) => {
        ctx.setCookie('sid', `sid=${'a'.repeat(64)}; HttpOnly; SameSite=Strict; Path=/`);
      });
      // AbortSignal.timeout: a regression to the old crash rejects with
      // headers already sent and never completes the response — without a
      // timeout the client fetch (and this test) would hang.
      const res = await fetch(`${t.baseUrl}/api/cookie-only`, { signal: AbortSignal.timeout(5000) });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/);
      // Same hardening header set as every other JSON response (#90).
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(res.headers.get('vary'), 'Accept-Encoding');
      assert.match(res.headers.get('set-cookie') ?? '', new RegExp(`^sid=${'a'.repeat(64)}`));
      // Exactly the MUST-21a envelope: `_requestId` + `_freshness`, nothing
      // else — an ack, not a payload (#90 review fix; the earlier
      // "no _freshness" decision was wrong: the _meta read is already paid
      // per request at ctx construction).
      const body = await res.json();
      assert.deepEqual(Object.keys(body), ['_requestId', '_freshness']);
      assert.equal(body._requestId, res.headers.get('x-request-id'));
      assert.deepEqual(Object.keys(body._freshness).sort(),
        ['builtAt', 'exists', 'fingerprint', 'recordsImported']);
    } finally {
      await t.close();
    }
  });
});
