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
      const res = await fetch(`${t.baseUrl}/api/cookie-only`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/);
      assert.match(res.headers.get('set-cookie') ?? '', new RegExp(`^sid=${'a'.repeat(64)}`));
      const body = await res.json();
      assert.deepEqual(Object.keys(body), ['_requestId']);
      assert.equal(body._requestId, res.headers.get('x-request-id'));
    } finally {
      await t.close();
    }
  });
});
