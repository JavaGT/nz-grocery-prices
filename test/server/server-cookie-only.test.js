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
      // Exactly `_requestId` — cookie-only acks carry no archive payload, so
      // no `_freshness` (#90 decision recorded on #finalizeResponse).
      const body = await res.json();
      assert.deepEqual(Object.keys(body), ['_requestId']);
      assert.equal(body._requestId, res.headers.get('x-request-id'));
    } finally {
      await t.close();
    }
  });
});
