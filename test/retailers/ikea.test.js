import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IkeaSearchClient } from "../../retailers/ikea/index.js";
import { runCollect } from "../../retailers/_lib/runner.js";

/** One IKEA search-result-page payload with a single product. */
function ikeaJson(id, name) {
  return {
    searchResultPage: {
      products: {
        main: {
          items: [{
            product: {
              id,
              name,
              salesPrice: { numeral: 12.34 },
              pipUrl: `/nz/en/p/${id}`,
              mainImageUrl: `https://cdn.ikea.example/${id}.jpg`,
            },
          }],
        },
      },
    },
  };
}

function jsonResponse(body) {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? "application/json" : undefined) },
    json: async () => body,
  };
}

test("ikea client store carries the derived scope and propagates a non-default scopeId (#159)", async () => {
  const client = new IkeaSearchClient({
    fetch: async () => jsonResponse(ikeaJson(1, "Sofa")),
    queries: ["a"],
    scopeId: "store-123",
  });
  assert.deepEqual(client.store, {
    id: "ikea:store-123",
    retailer: "ikea",
    scopeId: "store-123",
    name: "IKEA NZ Online",
    origin: "https://www.ikea.com/nz/en",
  });
  const [observation] = await client.collectProducts({ observedAt: "2026-09-06T00:00:00.000Z" });
  assert.equal(observation.store.id, "ikea:store-123");
});

test("ikea search spaces its queries through the paced client (#158)", async () => {
  const calls = [];
  const fetchFixture = async (url) => {
    calls.push({ url, at: Date.now() });
    return jsonResponse(ikeaJson(calls.length, `Item ${calls.length}`));
  };
  const client = new IkeaSearchClient({
    fetch: fetchFixture,
    queries: ["a", "b", "c"],
    pace: true,
    gapMs: 120,
    // Fresh chain: the module-global originChains Map would otherwise carry
    // the previous test's lastAt stamp for this origin.
    paceKey: `ikea-spacing-${process.pid}`,
  });
  const observations = await client.collectProducts({ observedAt: "2026-09-06T00:00:00.000Z" });

  assert.equal(observations.length, 3);
  assert.equal(calls.length, 3);
  assert.match(calls[0].url, /sik\.search\.blue\.cdtapps\.com/);
  const firstGap = calls[1].at - calls[0].at;
  const secondGap = calls[2].at - calls[1].at;
  assert.ok(firstGap >= 100, `second query was only ${firstGap}ms after the first`);
  assert.ok(secondGap >= 100, `third query was only ${secondGap}ms after the second`);
});

test("ikea search honours the request timeout via the shared seam (#158)", async () => {
  // A fetch that only settles when the shared AbortController fires: without
  // getJson's timeout this promise never resolves.
  const hangingFetch = (url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const client = new IkeaSearchClient({
    fetch: hangingFetch,
    queries: ["a"],
    timeout: 30,
    retry: { attempts: 1, baseDelay: 0 },
  });
  await assert.rejects(
    () => client.search("a"),
    (error) => error.name === "TimeoutError",
  );
});

test("ikea search retries a transient 503 instead of dropping the query (#158)", async () => {
  let calls = 0;
  const fetchFixture = async () => {
    calls += 1;
    if (calls === 1) {
      return { ok: false, status: 503, statusText: "Service Unavailable", headers: { get: () => undefined } };
    }
    return jsonResponse(ikeaJson(1, "Recovered"));
  };
  const client = new IkeaSearchClient({
    fetch: fetchFixture,
    queries: ["a"],
    retry: { attempts: 2, baseDelay: 0 },
  });
  const products = await client.search("a");
  assert.equal(calls, 2, "the 503 must be retried once");
  assert.equal(products[0].name, "Recovered");
});

test("ikea search names a status-200 WAF challenge instead of a bare SyntaxError (#158)", async () => {
  const challenge = {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? "text/html" : undefined) },
    json: async () => { throw new SyntaxError("Unexpected token <"); },
  };
  const client = new IkeaSearchClient({ fetch: async () => challenge, queries: ["a"], retry: false });
  await assert.rejects(
    () => client.search("a"),
    (error) => error.message.includes('ikea search "a"') && error.message.includes("text/html"),
  );
});

test("runCollect executes ikea through the paced client to an explicit temp path (#158)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ikea-collect-"));
  const out = join(dir, "observations.jsonl");
  const calls = [];
  const fetchFixture = async () => {
    calls.push(Date.now());
    return jsonResponse(ikeaJson(calls.length, `Item ${calls.length}`));
  };
  const client = new IkeaSearchClient({
    fetch: fetchFixture,
    queries: ["a", "b"],
    pace: true,
    gapMs: 120,
    paceKey: `ikea-runcollect-${process.pid}`,
  });
  const ctx = { RETAILER: { slug: "ikea" }, createClient: () => client };
  const prevArgv = process.argv;
  process.argv = ["node", "collect.js", "--out", out, "--force"];
  try {
    const valid = await runCollect(ctx, {});
    assert.equal(valid.length, 2);
    const lines = (await readFile(out, "utf8")).trim().split("\n");
    assert.equal(lines.length, 2);
    const [first] = lines.map((line) => JSON.parse(line));
    assert.equal(first.store.id, "ikea:online");
    assert.equal(first.price.regularCents, 1234);
    const gap = calls[1] - calls[0];
    assert.ok(gap >= 100, `the second request was only ${gap}ms after the first`);
  } finally {
    process.argv = prevArgv;
    await rm(dir, { recursive: true, force: true });
  }
});
