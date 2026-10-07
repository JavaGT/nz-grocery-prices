// The server-side SPA fallback list and the client router's view vocabulary
// are two renderings of ONE set (#215): add a view to the app and a
// hard-typed path URL must still serve index.html, not a 404. This pins the
// server list to public/app.js's NAV_ITEMS — the client router manifest is
// the owner; the server list may not drift from it — and exercises the
// static fallback end to end.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

import { SPA_FALLBACK_ROUTES, createStaticFallback } from '../../src/app/server.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(HERE, '..', '..', 'public');

// The client's route vocabulary, read from the real app.js — the NAV_ITEMS
// block is the router manifest (app.js renders nav links from it and routes
// on the same ids).
function clientViewIds() {
  const source = readFileSync(join(PUBLIC_DIR, 'app.js'), 'utf8');
  const block = source.match(/const NAV_ITEMS = \[([\s\S]*?)\];/);
  assert.ok(block, 'public/app.js still declares NAV_ITEMS');
  return [...block[1].matchAll(/id: '([a-z]+)'/g)].map(m => m[1]);
}

function mockRes() {
  return {
    statusCode: null,
    headers: null,
    body: undefined,
    writeHead(status, headers) { this.statusCode = status; this.headers = headers; },
    end(body) { this.body = body; },
  };
}

function serve(pathname) {
  const handler = createStaticFallback(PUBLIC_DIR, { error: () => {} });
  const res = mockRes();
  handler({ url: pathname, method: 'GET', headers: {} }, res, pathname, 'req-test');
  return res;
}

describe('SPA fallback routes track the client router (#215)', () => {
  it('the server list is exactly the client NAV_ITEMS ids', () => {
    const ids = clientViewIds();
    assert.ok(ids.length >= 5, 'client router manifest parsed');
    assert.deepEqual(
      SPA_FALLBACK_ROUTES,
      ids.map(id => `/${id}`),
      'a new client view must be added to the server fallback list too',
    );
  });

  it('a hard-typed view path serves index.html; an unknown path 404s', () => {
    const index = readFileSync(join(PUBLIC_DIR, 'index.html'));

    for (const path of SPA_FALLBACK_ROUTES) {
      const res = serve(path);
      assert.equal(res.statusCode, 200, `${path} falls back to the SPA`);
      assert.match(String(res.headers['content-type']), /text\/html/);
      assert.deepEqual(Buffer.from(res.body), index, `${path} serves index.html bytes`);
    }

    const miss = serve('/not-a-view');
    assert.equal(miss.statusCode, 404, 'non-navigation paths still 404');
  });
});
