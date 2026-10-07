import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

import { api } from '../../public/api.js';

class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    this.isAuthError = status === 401;
  }
}

function buildURL(basePath, params) {
  if (!params) return basePath;
  const qs = Object.entries(params)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return `${basePath}${qs ? '?' + qs : ''}`;
}

describe('ApiError', () => {
  it('sets isAuthError true for 401', () => {
    const err = new ApiError('Unauthorized', 401, null);
    assert.equal(err.isAuthError, true);
    assert.equal(err.status, 401);
  });
  it('sets isAuthError false for 404', () => {
    const err = new ApiError('Not Found', 404, null);
    assert.equal(err.isAuthError, false);
  });
  it('carries response data', () => {
    const data = { error: 'bad request' };
    const err = new ApiError('Bad Request', 400, data);
    assert.equal(err.data, data);
    assert.equal(err.message, 'Bad Request');
  });
});

describe('buildURL', () => {
  it('returns path unchanged when no params', () => {
    assert.equal(buildURL('/api/deals'), '/api/deals');
  });
  it('appends query string for params', () => {
    const url = buildURL('/api/products', { limit: 42, retailer: 'paknsave' });
    assert.match(url, /^\/api\/products\?/);
    assert.ok(url.includes('limit=42'));
    assert.ok(url.includes('retailer=paknsave'));
  });
  it('filters null and empty values', () => {
    const url = buildURL('/api/deals', { filter: 'all', retailer: '', unused: null });
    assert.equal(url, '/api/deals?filter=all');
  });
  it('encodes special characters', () => {
    const url = buildURL('/api/search/suggestions', { q: 'butter & eggs' });
    assert.ok(url.includes('butter+%26+eggs') || url.includes('butter%20%26%20eggs'));
  });
});

// The race tests drive the REAL request() pipeline (inflight sharing, cache,
// clone-on-read) through a stubbed globalThis.fetch — the previous version of
// this suite built its own Map and never imported the module, which is why
// #273 existed. Each test uses a distinct URL so module-level cache/inflight
// state cannot leak between cases.
describe('race-prevention (real request() pipeline, #273)', () => {
  // Deferred fetch: each call registers a pending promise the test resolves
  // explicitly, so overlapping requests are deterministic.
  function stubFetch() {
    const calls = [];
    const fetchMock = mock.method(globalThis, 'fetch', (url, opts = {}) => {
      let resolveCall, rejectCall;
      const done = new Promise((res, rej) => { resolveCall = res; rejectCall = rej; });
      calls.push({ url: String(url), method: opts.method || 'GET', done, resolve: resolveCall, reject: rejectCall });
      return done;
    });
    return { fetchMock, calls };
  }

  function jsonResponse(data) {
    return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  it('concurrent identical GETs share one fetch and one payload', async () => {
    const { fetchMock, calls } = stubFetch();
    try {
      const first = api.deals({ filter: 'race-a' });
      const second = api.deals({ filter: 'race-a' });
      await Promise.resolve(); // let both requests register
      assert.equal(calls.length, 1, 'second GET joins the inflight promise');
      calls[0].resolve(jsonResponse({ historyBacked: [1], advertised: [] }));

      const [a, b] = await Promise.all([first, second]);
      assert.deepEqual(a, { historyBacked: [1], advertised: [] });
      assert.deepEqual(b, { historyBacked: [1], advertised: [] });
      assert.notEqual(a, b, 'clone-on-read: callers never share one object');
    } finally {
      fetchMock.mock.restore();
    }
  });

  it('a POST still in flight does not answer a concurrent GET of the same URL (#273)', async () => {
    const { fetchMock, calls } = stubFetch();
    try {
      const post = api.addWatch({ productId: 'p1' });
      await Promise.resolve();
      const get = api.watchlist();
      await Promise.resolve();

      assert.equal(calls.length, 2, 'the GET fires its own fetch, never joins the POST');
      assert.equal(calls[1].method, 'GET');

      calls[1].resolve(jsonResponse([{ id: 'w1', productId: 'p1' }]));
      calls[0].resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));

      const entries = await get;
      assert.deepEqual(entries, [{ id: 'w1', productId: 'p1' }],
        'GET resolves to the fetched payload, not a controller object');
      await post;
    } finally {
      fetchMock.mock.restore();
    }
  });
});

describe('auth:required event pattern', () => {
  it('EventTarget dispatch works for DOM events', () => {
    const target = new EventTarget();
    let fired = false;
    target.addEventListener('auth:required', () => { fired = true; });
    target.dispatchEvent(new CustomEvent('auth:required'));
    assert.equal(fired, true);
  });
});
