import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateHandlers } from '../../src/server/handlers/private.js';

// #52: rateLimitCheck reads the factory-injected clock, not ctx.clock —
// a bare-ctx invocation (handler called without full Server wiring) must
// not crash on a missing method. Same fix class as #48.
describe('private handlers rate limiting (#52)', () => {
  it('register uses the factory clock even when ctx has none', async () => {
    const seen = [];
    const appDb = {
      checkAndIncrementRateLimit: (key, max, windowMs, now) => {
        seen.push({ key, now });
        return true;
      },
    };
    const auth = { register: async (username) => ({ id: 'u1', username }) };
    const handlers = createPrivateHandlers({ auth, appDb, clock: () => 1234 });
    const ctx = {
      body: { username: 'validname', password: 'longenough8' },
      req: { socket: { remoteAddress: '203.0.113.9' } },
      // deliberately no ctx.clock
    };
    const result = await handlers.register(ctx);
    assert.equal(result.user.username, 'validname');
    assert.deepEqual(seen, [{ key: 'register:203.0.113.9', now: 1234 }]);
  });

  it('login rate-limit rejections still carry retryAfter', async () => {
    const appDb = { checkAndIncrementRateLimit: () => false };
    const auth = {
      login: async () => { throw new Error('must not be called when rate limited'); },
    };
    const handlers = createPrivateHandlers({ auth, appDb, clock: () => 5000 });
    await assert.rejects(
      () => handlers.login({ body: { username: 'someone1', password: 'longenough8' } }),
      (err) => err.status === 429 && err.code === 'RATE_LIMITED' && err.retryAfter === 60,
    );
  });
});
