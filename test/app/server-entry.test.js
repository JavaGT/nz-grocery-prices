import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../../src/app/server.js', import.meta.url));

describe('server entry (main)', () => {
  // HOST is a TEST-NET address that can never be bound locally, so listen()
  // fails asynchronously with EADDRNOTAVAIL — the real error-event path a
  // taken port (EADDRINUSE) also travels. Port-blocking is not used: on
  // macOS both sockets set SO_REUSEADDR and a second bind can silently win.
  it('exits 1 with one clean line when listen fails', { timeout: 20000 }, async () => {
    const child = spawn(process.execPath, [entry], {
      env: { ...process.env, PORT: '0', HOST: '203.0.113.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    // 'close', not 'exit': the stdio pipes must be drained before the
    // stderr assertions run, or the last chunk can race past 'exit'.
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('entry process did not exit within 15s'));
      }, 15000);
      child.on('close', (c) => { clearTimeout(timer); resolve(c); });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    assert.equal(code, 1);
    assert.match(stderr, /\[server\] failed to start/, 'one clean diagnostic line, not a stack');
    assert.doesNotMatch(stderr, /UnhandledPromiseRejection|Throw.*ERR_UNCAUGHT_EXCEPTION|EADDRNOTAVAIL[\s\S]*at /, 'no crash dump');
  });
});
