import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { Server, StatusError } from '../../src/server/server.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// POST with a declared Content-Length larger than what we send, then destroy
// the socket: #parseBody waits for 'end' which never arrives, and the request
// stream errors (ECONNRESET) mid-body — the deterministic shape of a routine
// client cancel.
function abortMidBody(port, path) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: '127.0.0.1', port, path, method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '100' },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', () => resolve({ aborted: true }));
    req.end('{"partial":');
    setTimeout(() => { req.destroy(); resolve({ aborted: true }); }, 20);
  });
}

function get(port, path) {
  return new Promise((resolve, reject) => {
    httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
    }).on('error', reject).end();
  });
}

describe('client disconnect mid-request (#255)', () => {
  it('an aborted request logs no "Unhandled error" and leaves the server healthy', async () => {
    const errorLogs = [];
    const infoLogs = [];
    const logger = {
      info: (...a) => infoLogs.push(a.join(' ')),
      error: (...a) => errorLogs.push(a.join(' ')),
      warn: (...a) => errorLogs.push(a.join(' ')),
    };
    const server = new Server({ logger });
    let handlerRuns = 0;
    server.post('/api/echo', ctx => { handlerRuns++; return { echoed: ctx.body }; });
    server.get('/api/health', () => ({ ok: true }));
    const port = await server.start(0);
    try {
      const result = await abortMidBody(port, '/api/echo');
      assert.ok(result.aborted || result.status === undefined, 'client saw the abort');
      await sleep(60); // let the server settle the aborted request

      assert.equal(handlerRuns, 0, 'a truncated body never reaches the handler');
      assert.equal(errorLogs.length, 0,
        `a routine client cancel is not a server fault — got: ${JSON.stringify(errorLogs)}`);
      assert.ok(infoLogs.some(l => l.includes('/api/echo')), 'the request still leaves its info line');

      const health = await get(port, '/api/health');
      assert.equal(health.status, 200, 'server still serves after the abort');
    } finally {
      await server.stop();
    }
  });

  it('a genuine handler fault still logs "Unhandled error" and returns 500', async () => {
    const errorLogs = [];
    const logger = {
      info: () => {},
      error: (...a) => errorLogs.push(a.join(' ')),
      warn: () => {},
    };
    const server = new Server({ logger });
    server.get('/api/boom', () => { throw new Error('kaboom'); });
    const port = await server.start(0);
    try {
      const res = await get(port, '/api/boom');
      assert.equal(res.status, 500);
      assert.ok(errorLogs.some(l => l.includes('Unhandled error') && l.includes('kaboom')),
        'real faults keep their error log');
    } finally {
      await server.stop();
    }
  });

  // Regression for the first #255 cut: on this Node build a fully-consumed
  // POST body leaves req.destroyed true, so `req.destroyed` must never be
  // the abort signal — a healthy POST whose handler throws a StatusError
  // (wrong-password 401, 429, 413…) must still get its response.
  it('a StatusError on a healthy POST with a body is NOT classified as a disconnect', async () => {
    const logger = { info: () => {}, error: () => {}, warn: () => {} };
    const server = new Server({ logger });
    server.post('/api/login', () => { throw new StatusError(401, 'AUTH_INVALID_CREDENTIALS', 'Invalid username or password'); });
    const port = await server.start(0);
    try {
      const res = await new Promise((resolve, reject) => {
        const req = httpRequest({
          host: '127.0.0.1', port, path: '/api/login', method: 'POST',
          headers: { 'content-type': 'application/json', 'content-length': '16' },
        }, res => {
          const chunks = [];
          res.on('data', c => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
        }).on('error', reject);
        // A swallowed response would hang the client; fail fast instead.
        req.setTimeout(4000, () => { req.destroy(new Error('no response within 4s — the 401 was swallowed')); });
        req.end('{"username":"u"}');
      });
      assert.equal(res.status, 401, 'the 401 must actually reach the client');
      assert.match(res.body, /AUTH_INVALID_CREDENTIALS/);
    } finally {
      await server.stop();
    }
  });
});
