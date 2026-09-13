import assert from "node:assert/strict";
import { test } from "node:test";
import {
  paceOrigin,
  shouldPace,
  getJson,
  DEFAULT_REQUEST_GAP_MS,
} from "../../retailers/_lib/http.js";
import { curlGetText } from "../../retailers/_lib/curl-transport.js";

function fakeClock() {
  const calls = [];
  let now = 10_000;
  return {
    calls,
    now: () => now,
    sleep: async (ms) => {
      calls.push(ms);
      now += ms;
    },
  };
}

test("paceOrigin spaces same-origin requests by the gap and serializes them", async () => {
  const clock = fakeClock();
  // Each paced call registers on the shared chain; the fake clock advances
  // inside sleep, so the second call waits gap beyond the first's stamp.
  await paceOrigin("https://a.example", 500, clock);
  await paceOrigin("https://a.example", 500, clock);
  await paceOrigin("https://a.example", 500, clock);
  assert.deepEqual(clock.calls, [500, 500]);
});

test("paceOrigin keys the wait per origin", async () => {
  const clock = fakeClock();
  // Distinct origins per test: originChains is module-global state, so a
  // shared origin would inherit the previous test's lastAt stamp.
  await paceOrigin("https://keys.test/a", 500, clock);
  await paceOrigin("https://keys.test/b", 500, clock);
  assert.deepEqual(clock.calls, [], "a different origin must not wait");
});

test("paceOrigin shares one chain across origins via chainKey", async () => {
  const clock = fakeClock();
  await paceOrigin("https://shared-one.test", 500, clock, "platform:shopify");
  await paceOrigin("https://shared-two.test", 500, clock, "platform:shopify");
  assert.deepEqual(clock.calls, [500], "same chainKey must wait even on a new origin");
  await paceOrigin("https://shared-three.test", 500, clock, "platform:other");
  assert.deepEqual(clock.calls, [500], "a different chainKey must not wait");
});

test("paceOrigin ignores non-positive gaps", async () => {
  const clock = fakeClock();
  await paceOrigin("https://gaps.test/a", 0, clock);
  await paceOrigin("https://gaps.test/a", -1, clock);
  assert.deepEqual(clock.calls, []);
});

test("shouldPace: default fetch paces, injected fetch skips, explicit pace wins", () => {
  const injected = () => {};
  assert.equal(shouldPace({}), true);
  // Campaign clients materialize the default transport
  // (`options.fetch ?? globalThis.fetch`) — that is still the network.
  assert.equal(shouldPace({ fetch: globalThis.fetch }), true);
  assert.equal(shouldPace({ fetch: injected }), false);
  assert.equal(shouldPace({ fetch: injected, pace: true }), true);
  assert.equal(shouldPace({ pace: false }), false);
  assert.equal(DEFAULT_REQUEST_GAP_MS > 0, true);
});

test("getJson honors paceKey: different origins sharing a key are spaced", async () => {
  const jsonResponse = () => ({
    ok: true,
    status: 200,
    headers: { get: () => undefined },
    json: async () => ({}),
  });
  const gapMs = 200;
  const started = Date.now();
  await getJson("https://paced-one.test/products.json", {
    fetch: jsonResponse,
    pace: true,
    gapMs,
    paceKey: "test-platform",
  });
  const first = Date.now() - started;
  const startedSecond = Date.now();
  await getJson("https://paced-two.test/products.json", {
    fetch: jsonResponse,
    pace: true,
    gapMs,
    paceKey: "test-platform",
  });
  const second = Date.now() - startedSecond;
  // Date.now() granularity: the paced sleep measures a hair under gapMs, so
  // the floor sits well below it while staying far above an unpaced call.
  assert.ok(first < 100, `first call on a fresh chain waited ${first}ms`);
  assert.ok(second >= 180, `shared-chain call waited only ${second}ms`);
});

test("getJson paceKey chains are isolated per key", async () => {
  const jsonResponse = () => ({
    ok: true,
    status: 200,
    headers: { get: () => undefined },
    json: async () => ({}),
  });
  const started = Date.now();
  await getJson("https://iso-two.test/products.json", {
    fetch: jsonResponse,
    pace: true,
    gapMs: 40,
    paceKey: `iso-${started}`,
  });
  const waited = Date.now() - started;
  assert.ok(waited < 40, `a fresh paceKey chain waited ${waited}ms`);
});

test("curlGetText paces per origin; pace:false skips (test seam)", async () => {
  // /usr/bin/true ignores curl's arguments, exits 0 instantly: the measured
  // duration is pacing plus a small constant spawn cost.
  const timed = async (url, options) => {
    const startedAt = Date.now();
    await curlGetText(url, { curlPath: "true", ...options });
    return Date.now() - startedAt;
  };
  const origin = "https://curl-paced.test";
  const first = await timed(`${origin}/a`, { gapMs: 80 });
  const second = await timed(`${origin}/b`, { gapMs: 80 });
  const unpaced = await timed(`${origin}/c`, { gapMs: 80, pace: false });
  assert.ok(first < 70, `first call on a fresh origin waited ${first}ms`);
  assert.ok(second >= 70, `same-origin call waited only ${second}ms`);
  assert.ok(unpaced < 70, `pace:false call waited ${unpaced}ms`);
});
