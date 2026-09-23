import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const {
  listRoster,
  planBatch,
  classifyCollect,
  runRetailersNightly,
  runIdFor,
  slugUsesShopify,
  streakFromSummaries,
  parseArgs,
} = await import("../scripts/retailers-nightly.js");
const { DEFAULT_REQUEST_GAP_MS } = await import("../retailers/_lib/http.js");

test("defaults: 250-slug nightly batches with a proportional catch-up budget", () => {
  const opts = parseArgs([]);
  assert.equal(opts.batch, 250, "owner-set 2026-09-13: full roster every 2 nights");
  assert.equal(opts.catchupMax, 60, "retry budget scales with the batch");
  assert.equal(opts.shopifyConcurrency, 2, "#84: Shopify children share one per-IP budget");
  // Explicit flags still win over the defaults.
  assert.equal(parseArgs(["--batch", "60"]).batch, 60);
  assert.equal(parseArgs(["--catchup-max", "20"]).catchupMax, 20);
  assert.equal(opts.catchup429Max, 2, "#92: 429 retries escalate across two extra waves by default");
  assert.equal(parseArgs(["--catchup-429-max", "1"]).catchup429Max, 1);
  assert.equal(parseArgs(["--catchup-429-max", "z"]).catchup429Max, 2, "non-numeric falls back to the default");
  assert.equal(parseArgs(["--shopify-concurrency", "3"]).shopifyConcurrency, 3);
  // A non-numeric value falls back to the default instead of becoming NaN
  // and silently shrinking a worker pool to zero (#84 review).
  assert.equal(parseArgs(["--shopify-concurrency", "x"]).shopifyConcurrency, 2);
  assert.equal(parseArgs(["--concurrency", "y"]).concurrency, 4);
});

const FAIL_429 = "Error: shopify /products.json page 1 failed: 429\n    at assertOk (file:///x/retailers/_lib/http.js:64:9)";
const OK_OUT = { exitCode: 0, stdout: "wrote 5 observations (0 rejected)" };

async function run429Fixture(work, { always, scripted = {}, catchup429Max = 2, catchupDelayS = 10, catchup = 1 }) {
  const attempts = new Map();
  const sleeps = [];
  const summary = await runRetailersNightly({
    retailersDir: work.retailersDir,
    archiveDir: join(work.dir, "non-grocery"),
    combinedArchive: join(work.dir, "non-grocery.jsonl"),
    stateFile: join(work.dir, "state", "cursor"),
    healthLog: join(work.dir, "logs", "health.jsonl"),
    runLog: join(work.dir, "logs", "run.log"),
    slugsOverride: work.slugs,
    concurrency: 1,
    shopifyConcurrency: 1,
    catchup,
    catchupDelayS,
    catchup429Max,
    isShopifySlug: () => false,
    collectSlug: async (slug) => {
      const n = (attempts.get(slug) ?? 0) + 1;
      attempts.set(slug, n);
      if (scripted[slug]?.[n]) return scripted[slug][n];
      return always(slug, n);
    },
    importSlug: async () => 1,
    sleep: async (ms) => { sleeps.push(ms); },
  });
  const lines = (await readFile(join(work.dir, "logs", "health.jsonl"), "utf8"))
    .trim().split("\n").map((l) => JSON.parse(l));
  return { summary, sleeps, lines, attempts };
}

test("#92: 429 failures escalate across doubling waves; other failures keep one flat retry", async () => {
  const retailersDir = await makeRosterDir(["w1", "w2", "n1"]);
  const dir = await mkdtemp(join(tmpdir(), "retailers-nightly-429waves-"));
  try {
    const { summary, sleeps, lines } = await run429Fixture(
      { retailersDir, dir, slugs: ["w1", "w2", "n1"] },
      {
        // w1 429s forever; w2 heals on wave 2 (attempt 3); n1 fails non-429.
        always: (slug) => (slug === "n1" ? { exitCode: 1, stdout: "Error: something else broke" } : { exitCode: 1, stdout: FAIL_429 }),
        scripted: { w2: { 3: OK_OUT } },
      },
    );
    assert.equal(summary.retried, 6, "wave1: 3 slugs, wave2: w1+w2, wave3: w1");
    assert.equal(summary.healed, 1);
    assert.deepEqual(sleeps, [10_000, 20_000, 40_000], "catch-up cooldowns double per wave");
    const collect = lines.filter((l) => l.phase === "collect");
    for (const line of collect) {
      assert.match(line.at, /^\d{4}-\d{2}-\d{2}T/, "every collect line carries a wall-clock `at`");
      assert.equal(typeof line.attempt, "number");
    }
    assert.deepEqual(collect.filter((l) => l.slug === "w1").map((l) => l.attempt), [1, 2, 3, 4], "initial + 3 waves");
    assert.deepEqual(collect.filter((l) => l.slug === "w2").map((l) => l.attempt), [1, 2, 3]);
    assert.deepEqual(collect.filter((l) => l.slug === "n1").map((l) => l.attempt), [1, 2], "non-429 never escalates");
    const win = lines.find((l) => l.phase === "429-window");
    assert.ok(win, "a night with 429s writes the window line");
    assert.equal(win.slugsHit, 2);
    assert.deepEqual(win.healedByAttempt, { 3: 1 }, "w2 healed on the second wave");
    assert.equal(win.still429, 1);
    assert.match(win.firstAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.match(win.lastAt, /^\d{4}-\d{2}-\d{2}T/);
  } finally {
    await rm(retailersDir, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

test("#92: --catchup-429-max 0 restores the single flat retry, window line still written", async () => {
  const retailersDir = await makeRosterDir(["w1"]);
  const dir = await mkdtemp(join(tmpdir(), "retailers-nightly-429flat-"));
  try {
    const { summary, sleeps, lines } = await run429Fixture(
      { retailersDir, dir, slugs: ["w1"] },
      { always: () => ({ exitCode: 1, stdout: FAIL_429 }), catchup429Max: 0 },
    );
    assert.equal(summary.retried, 1);
    assert.equal(summary.healed, 0);
    assert.deepEqual(sleeps, [10_000], "exactly one wave at the flat cooldown");
    const collect = lines.filter((l) => l.phase === "collect");
    assert.deepEqual(collect.map((l) => l.attempt), [1, 2]);
    const win = lines.find((l) => l.phase === "429-window");
    assert.ok(win);
    assert.equal(win.slugsHit, 1);
    assert.deepEqual(win.healedByAttempt, {});
    assert.equal(win.still429, 1);
  } finally {
    await rm(retailersDir, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

test("#92: --catchup 0 diagnoses the 429 window but retries nothing; window line still written", async () => {
  const retailersDir = await makeRosterDir(["w1"]);
  const dir = await mkdtemp(join(tmpdir(), "retailers-nightly-429nocatchup-"));
  try {
    const { summary, sleeps, lines } = await run429Fixture(
      { retailersDir, dir, slugs: ["w1"] },
      { always: () => ({ exitCode: 1, stdout: FAIL_429 }), catchup: 0 },
    );
    assert.equal(summary.retried, 0, "catchup 0 disables even the flat retry wave");
    assert.deepEqual(sleeps, [], "no catch-up cooldowns are slept");
    assert.deepEqual(
      lines.filter((l) => l.phase === "collect").map((l) => l.attempt),
      [1],
    );
    const win = lines.find((l) => l.phase === "429-window");
    assert.ok(win, "the window is diagnosed even when retries are disabled");
    assert.equal(win.slugsHit, 1);
    assert.deepEqual(win.healedByAttempt, {});
    assert.equal(win.still429, 1);
  } finally {
    await rm(retailersDir, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

test("#92: no 429-window line on a 429-free night", async () => {
  const retailersDir = await makeRosterDir(["a1", "a2"]);
  const dir = await mkdtemp(join(tmpdir(), "retailers-nightly-no429-"));
  try {
    const { summary, lines } = await run429Fixture(
      { retailersDir, dir, slugs: ["a1", "a2"] },
      { always: () => ({ exitCode: 1, stdout: "Error: something else broke" }) },
    );
    assert.equal(summary.retried, 2);
    assert.equal(lines.some((l) => l.phase === "429-window"), false);
  } finally {
    await rm(retailersDir, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeRosterDir(slugs) {
  const dir = await mkdtemp(join(tmpdir(), "retailers-roster-"));
  for (const slug of slugs) {
    await mkdir(join(dir, slug), { recursive: true });
    await writeFile(join(dir, slug, "collect.js"), "// fake\n", "utf8");
  }
  return dir;
}

function fakeCollect(results) {
  const calls = [];
  return {
    calls,
    collectSlug: async (slug, ctx) => {
      calls.push({ slug, ctx });
      return results[slug] ?? { exitCode: 0, stdout: `wrote 5 observations (0 rejected) to x` };
    },
  };
}

test("slugUsesShopify text-scans the slug's sources without importing them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "retailers-shopify-class-"));
  try {
    await mkdir(join(dir, "direct"), { recursive: true });
    await writeFile(
      join(dir, "direct", "index.js"),
      'import { ShopifyCatalogClient } from "../_lib/shopify.js";\n',
      "utf8",
    );
    await mkdir(join(dir, "indirect"), { recursive: true });
    await writeFile(join(dir, "indirect", "index.js"), 'export { client } from "./client.js";\n', "utf8");
    await writeFile(join(dir, "indirect", "client.js"), 'import { getJson } from "../_lib/shopify.js";\n', "utf8");
    await mkdir(join(dir, "plain"), { recursive: true });
    await writeFile(join(dir, "plain", "index.js"), 'import { getJson } from "../_lib/http.js";\n', "utf8");
    assert.equal(slugUsesShopify(dir, "direct"), true, "direct _lib/shopify import");
    assert.equal(slugUsesShopify(dir, "indirect"), true, "re-export through a local client file");
    assert.equal(slugUsesShopify(dir, "plain"), false, "shared transport alone is not Shopify");
    assert.equal(slugUsesShopify(dir, "missing"), false, "absent slug dir classifies non-Shopify");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("nightly runs two lanes: Shopify children capped and staggered, others at --concurrency", async () => {
  // Deliberately DIFFERENT limits: if the Shopify lane ignored
  // --shopify-concurrency and borrowed --concurrency (or vice versa), the
  // in-flight maxima below would cross 2 / 3 and fail.
  const retailersDir = await makeRosterDir(["s1", "s2", "s3", "s4", "o1", "o2", "o3"]);
  const work = await mkdtemp(join(tmpdir(), "retailers-nightly-lanes-"));
  try {
    const inFlight = { shopify: 0, other: 0 };
    const maxInFlight = { shopify: 0, other: 0 };
    const sleeps = [];
    const collected = [];
    const track = (lane) => async (slug) => {
      inFlight[lane] += 1;
      maxInFlight[lane] = Math.max(maxInFlight[lane], inFlight[lane]);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight[lane] -= 1;
      collected.push(slug);
      return { exitCode: 0, stdout: "wrote 5 observations (0 rejected)" };
    };
    const summary = await runRetailersNightly({
      retailersDir,
      archiveDir: join(work, "non-grocery"),
      combinedArchive: join(work, "non-grocery.jsonl"),
      stateFile: join(work, "state", "cursor"),
      healthLog: join(work, "logs", "health.jsonl"),
      runLog: join(work, "logs", "run.log"),
      slugsOverride: ["s1", "s2", "s3", "s4", "o1", "o2", "o3"],
      concurrency: 3,
      shopifyConcurrency: 2,
      catchup: 0,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      isShopifySlug: (slug) => slug.startsWith("s"),
      collectSlug: (slug) => (slug.startsWith("s") ? track("shopify")(slug) : track("other")(slug)),
      importSlug: async () => 1,
    });
    assert.equal(summary.healthy, true);
    assert.equal(summary.attempted, 7);
    assert.equal(maxInFlight.shopify, 2, "Shopify lane peaks exactly at --shopify-concurrency, not --concurrency");
    assert.equal(maxInFlight.other, 3, "other lane peaks exactly at --concurrency, not --shopify-concurrency");
    assert.equal(collected.length, 7, "both lanes drain their queues fully");
    assert.deepEqual(
      sleeps.filter((ms) => ms === DEFAULT_REQUEST_GAP_MS),
      [DEFAULT_REQUEST_GAP_MS],
      "exactly one sibling Shopify child is staggered by the shared gap",
    );
    const runLogText = await readFile(join(work, "logs", "run.log"), "utf8");
    assert.match(runLogText, /start .* shopify=4@2 other=3 ===/);
  } finally {
    await rm(retailersDir, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  }
});

test("summary health fails the night when a snapshot import throws, even with a perfect collect", async () => {
  const retailersDir = await makeRosterDir(["a", "b"]);
  const work = await mkdtemp(join(tmpdir(), "retailers-nightly-importfail-"));
  try {
    // Seed one prior healthy night so the streak assertion proves
    // non-advance, not an empty-log default.
    const logsDir = join(work, "logs");
    await mkdir(logsDir, { recursive: true });
    await writeFile(
      join(logsDir, "health.jsonl"),
      `${JSON.stringify({ phase: "summary", runId: "prior-night", healthy: true })}\n`,
    );
    const summary = await runRetailersNightly({
      retailersDir,
      archiveDir: join(work, "non-grocery"),
      combinedArchive: join(work, "non-grocery.jsonl"),
      stateFile: join(work, "state", "cursor"),
      healthLog: join(work, "logs", "health.jsonl"),
      runLog: join(work, "logs", "run.log"),
      slugsOverride: ["a", "b"],
      concurrency: 2,
      catchup: 0,
      isShopifySlug: () => false,
      collectSlug: async () => ({ exitCode: 0, stdout: "wrote 5 observations (0 rejected)" }),
      importSlug: async (slug) => {
        if (slug === "a") throw new Error("disk full");
        return 1;
      },
    });
    assert.equal(summary.ok, 2, "collect side was perfect — the health flip must come from the import");
    assert.equal(summary.okFraction, 1);
    assert.equal(summary.importFailed, 1);
    assert.equal(summary.healthy, false, "import failure must fail the night, not just collection outcomes");
    assert.equal(summary.streak, 0, "unhealthy night must zero the streak field, not carry the prior count");
    const runLogText = await readFile(join(work, "logs", "run.log"), "utf8");
    assert.match(runLogText, /a import-failed disk full/);
    assert.match(runLogText, /done overall=1/, "unhealthy night must exit-signaled nonzero in the run log");
  } finally {
    await rm(retailersDir, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  }
});

test("listRoster keeps only collect.js folders, sorted, excluding _lib and dotdirs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "retailers-roster-"));
  try {
    for (const slug of ["zara-nz", "animates", "briscoes"]) {
      await mkdir(join(dir, slug), { recursive: true });
      await writeFile(join(dir, slug, "collect.js"), "// x\n", "utf8");
    }
    await mkdir(join(dir, "_lib"), { recursive: true });
    await writeFile(join(dir, "_lib", "runner.js"), "// x\n", "utf8");
    await mkdir(join(dir, "no-collect"), { recursive: true });
    await mkdir(join(dir, ".hidden"), { recursive: true });
    assert.deepEqual(listRoster(dir), ["animates", "briscoes", "zara-nz"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("planBatch slices from the cursor, wraps, and caps at the roster size", () => {
  const slugs = ["a", "b", "c", "d", "e"];
  assert.deepEqual(planBatch(slugs, 0, 2), { from: 0, window: ["a", "b"], nextCursor: 2 });
  assert.deepEqual(planBatch(slugs, 3, 2), { from: 3, window: ["d", "e"], nextCursor: 0 });
  assert.deepEqual(planBatch(slugs, 4, 2), { from: 4, window: ["e", "a"], nextCursor: 1 });
  // Batch larger than the roster visits every slug exactly once.
  assert.deepEqual(planBatch(slugs, 7, 99), { from: 2, window: ["c", "d", "e", "a", "b"], nextCursor: 2 });
  assert.deepEqual(planBatch([], 0, 10), { from: 0, window: [], nextCursor: 0 });
});

test("classifyCollect separates ok / empty / timeout / failed", () => {
  assert.deepEqual(
    classifyCollect({ exitCode: 0, stdout: "jb-hifi: wrote 10 observations (2 rejected) to x" }),
    { outcome: "ok", observations: 10, rejected: 2 },
  );
  assert.deepEqual(
    classifyCollect({ exitCode: 1, stdout: "x: collection produced zero valid observations" }),
    { outcome: "empty", observations: 0, rejected: null },
  );
  assert.deepEqual(classifyCollect({ exitCode: null, stdout: "", timedOut: true }), {
    outcome: "timeout",
    observations: null,
    rejected: null,
  });
  assert.deepEqual(classifyCollect({ exitCode: 1, stdout: "TypeError: boom" }), {
    outcome: "failed",
    observations: null,
    rejected: null,
  });
});

test("runIdFor shifts UTC to the NZ calendar day", () => {
  assert.equal(runIdFor(new Date("2026-09-13T22:30:00Z")), "2026-09-14-1030");
  assert.equal(runIdFor(new Date("2026-09-12T23:05:00Z")), "2026-09-13-1105");
});

test("failed health detail keeps the error tail so status codes survive truncation", async () => {
  const retailersDir = await makeRosterDir(["crashy"]);
  const work = await mkdtemp(join(tmpdir(), "retailers-detail-"));
  try {
    // A real crash dump: code frame + caret noise first, the thrown message
    // (with the HTTP status) last — pushed well past the first 200 chars.
    const stdout = [
      "file:///repo/retailers/_lib/http.js:55",
      '    throw new Error(`${operation} failed: ${response.status} ${response.statusText}`);',
      "    ^",
      "f".repeat(300),
      "Error: shopify /products.json page 1 failed: 429 Too Many Requests",
    ].join("\n");
    const summary = await runRetailersNightly({
      retailersDir,
      archiveDir: join(work, "a"),
      combinedArchive: join(work, "c.jsonl"),
      stateFile: join(work, "s"),
      healthLog: join(work, "h.jsonl"),
      runLog: join(work, "r.log"),
      catchup: 0,
      collectSlug: async () => ({ exitCode: 1, stdout }),
      importSlug: async () => 0,
    });
    assert.equal(summary.failed, 1);
    const lines = (await readFile(join(work, "h.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
    const failed = lines.find((e) => e.phase === "collect" && e.outcome === "failed");
    assert.match(failed.detail, /^Error: shopify/, "detail starts at the thrown message");
    assert.match(failed.detail, /429 Too Many Requests/, "the status code survives");
    assert.ok(!failed.detail.includes("ffff"), "code-frame noise is dropped");
  } finally {
    await rm(work, { recursive: true, force: true });
    await rm(retailersDir, { recursive: true, force: true });
  }
});

test("failed health detail without an Error token falls back to the output tail", async () => {
  const retailersDir = await makeRosterDir(["opaque"]);
  const work = await mkdtemp(join(tmpdir(), "retailers-detail-fallback-"));
  try {
    const stdout = "x".repeat(120) + " no error token here, just noise ending at the tail";
    const summary = await runRetailersNightly({
      retailersDir,
      archiveDir: join(work, "a"),
      combinedArchive: join(work, "c.jsonl"),
      stateFile: join(work, "s"),
      healthLog: join(work, "h.jsonl"),
      runLog: join(work, "r.log"),
      catchup: 0,
      collectSlug: async () => ({ exitCode: 1, stdout }),
      importSlug: async () => 0,
    });
    assert.equal(summary.failed, 1);
    const lines = (await readFile(join(work, "h.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
    const failed = lines.find((e) => e.phase === "collect" && e.outcome === "failed");
    assert.equal(failed.detail, stdout);
  } finally {
    await rm(work, { recursive: true, force: true });
    await rm(retailersDir, { recursive: true, force: true });
  }
});

test("streakFromSummaries counts consecutive healthy runs backward", () => {
  const line = (phase, healthy) => JSON.stringify({ phase, healthy });
  assert.equal(
    streakFromSummaries([
      line("collect"),
      line("summary", true),
      line("collect"),
      line("summary", false),
      line("summary", true),
    ]),
    1,
  );
  assert.equal(streakFromSummaries([line("summary", true), line("summary", true)]), 2);
  assert.equal(streakFromSummaries([]), 0);
});

test("streakFromSummaries: anchored walk breaks on a missing night (#138)", () => {
  const sline = (healthy, runId) => JSON.stringify({ phase: "summary", healthy, runId });
  // Normal chain: each prior summary is exactly one night behind the next.
  assert.equal(
    streakFromSummaries([sline(true, "2026-09-23-0500"), sline(true, "2026-09-24-0500")], "2026-09-25"),
    2,
  );
  // The 09-24 runner died before its summary (#137): the newest prior summary
  // is two nights old, the chain is unverifiable, the streak must reset to 0.
  assert.equal(streakFromSummaries([sline(true, "2026-09-23-0500")], "2026-09-25"), 0);
  // A same-night rerun supersedes the earlier summary without double-counting
  // and without resetting the chain.
  assert.equal(
    streakFromSummaries(
      [sline(true, "2026-09-23-0500"), sline(false, "2026-09-24-0500"), sline(true, "2026-09-24-0600")],
      "2026-09-25",
    ),
    2,
  );
  // An unhealthy line still breaks the chain.
  assert.equal(
    streakFromSummaries([sline(false, "2026-09-23-0500"), sline(true, "2026-09-24-0500")], "2026-09-25"),
    1,
  );
  // A summary without a parseable runId date is unverifiable under the anchor.
  assert.equal(streakFromSummaries([JSON.stringify({ phase: "summary", healthy: true })], "2026-09-25"), 0);
  // Unanchored callers keep the legacy chain-walk (no anchor supplied):
  // multiple lines with date gaps still count, so this pin fails if the
  // anchored walk ever leaks into legacy mode (hostile review on 73db745).
  assert.equal(streakFromSummaries([sline(true, "2026-09-23-0500")]), 1);
  assert.equal(
    streakFromSummaries([sline(true, "2026-09-21-0500"), sline(true, "2026-09-24-0500")]),
    2,
  );
  // Date-shaped but invalid runId dates stop the anchored walk instead of
  // counting (NaN delta) or mis-skipping (future-dated line).
  assert.equal(
    streakFromSummaries(
      [sline(true, "2026-13-45-0500"), sline(true, "2026-09-24-0500")],
      "2026-09-25",
    ),
    1,
  );
});

test("nightly rotation: batch window, health lines, cursor advance, streak across runs", async () => {
  const rosterSlugs = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
  const retailersDir = await makeRosterDir(rosterSlugs);
  const work = await mkdtemp(join(tmpdir(), "retailers-nightly-"));
  try {
    const paths = {
      retailersDir,
      archiveDir: join(work, "non-grocery"),
      combinedArchive: join(work, "non-grocery.jsonl"),
      stateFile: join(work, "state", "cursor"),
      healthLog: join(work, "logs", "health.jsonl"),
      runLog: join(work, "logs", "run.log"),
    };

    // Run 1: 6 ok, 1 empty, 1 failed over the first 8 slugs → 6/8 = 0.75
    // < 0.8 floor → unhealthy, streak 0. Cursor must advance 0 → 8.
    const first = fakeCollect({
      c: { exitCode: 1, stdout: "x: collection produced zero valid observations" },
      g: { exitCode: 1, stdout: "TypeError: boom" },
    });
    const imported1 = [];
    const summary1 = await runRetailersNightly({
      ...paths,
      batch: 8,
      catchupDelayS: 0,
      sleep: async () => {},
      collectSlug: first.collectSlug,
      importSlug: async (slug) => {
        imported1.push(slug);
        return 3;
      },
    });
    assert.equal(summary1.phase, "summary");
    assert.equal(summary1.attempted, 8);
    assert.equal(summary1.ok, 6);
    assert.equal(summary1.empty, 1);
    assert.equal(summary1.failed, 1);
    assert.equal(summary1.healthy, false);
    assert.equal(summary1.streak, 0);
    assert.equal(summary1.retried, 1, "the failed slug gets exactly one catch-up retry");
    assert.equal(summary1.healed, 0, "the fake keeps failing g on retry");
    assert.equal(summary1.batchFrom, 0);
    assert.equal(summary1.batchTo, 8);
    assert.equal(summary1.appended, 21, "6 ok + 1 empty snapshots import (empty appends 0)");
    assert.deepEqual(imported1.slice().sort(), ["a", "b", "c", "d", "e", "f", "h"]);
    assert.equal(await readFile(paths.stateFile, "utf8"), "8\n");

    // Health log: one collect line per attempt (the retry appends a second
    // g line — last line per slug is the verdict), no import line for the
    // failed slug, and the run's summary line last.
    const lines1 = (await readFile(paths.healthLog, "utf8")).trim().split("\n").map(JSON.parse);
    assert.equal(lines1.filter((e) => e.phase === "collect").length, 9);
    const gLines = lines1.filter((e) => e.phase === "collect" && e.slug === "g");
    assert.equal(gLines.length, 2);
    assert.match(gLines[0].detail, /TypeError: boom/, "failed lines carry an output tail");
    assert.equal(lines1.filter((e) => e.phase === "import").length, 7);
    assert.equal(lines1.at(-1).phase, "summary");

    // Run 2: all healthy on the wrapped window (i, j, a, …) → streak 1.
    const second = fakeCollect({});
    const summary2 = await runRetailersNightly({
      ...paths,
      batch: 8,
      catchupDelayS: 0,
      sleep: async () => {},
      collectSlug: second.collectSlug,
      importSlug: async () => 2,
    });
    assert.equal(summary2.healthy, true);
    assert.equal(summary2.streak, 1);
    assert.equal(summary2.batchFrom, 8);
    assert.equal(summary2.batchTo, 6);
    const secondSlugs = second.calls.map((c) => c.slug);
    assert.deepEqual(secondSlugs.slice(0, 2), ["i", "j"]);
    assert.deepEqual(secondSlugs.slice(2), ["a", "b", "c", "d", "e", "f"]);

    // Override mode: explicit slugs run without touching the rotation cursor.
    const override = fakeCollect({});
    const summary3 = await runRetailersNightly({
      ...paths,
      slugsOverride: ["a"],
      catchupDelayS: 0,
      sleep: async () => {},
      collectSlug: override.collectSlug,
      importSlug: async () => 1,
    });
    assert.equal(summary3.rotation, false);
    assert.equal(summary3.batchFrom, null);
    assert.equal(await readFile(paths.stateFile, "utf8"), "6\n", "cursor untouched by override run");

    const runLogText = await readFile(paths.runLog, "utf8");
    assert.match(runLogText, /=== retailers-nightly start .* runId=\d{4}-\d{2}-\d{2}-\d{4}/);
    assert.match(runLogText, /=== retailers-nightly catch-up wave 1\/3: retrying: g after 0s cooldown/);
    assert.match(runLogText, /=== retailers-nightly done overall=0 streak=1\/3 ok=8\/8/);
    assert.match(runLogText, /--- g failed/);
  } finally {
    await rm(retailersDir, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  }
});

test("catch-up retry heals a transient failure and counts the night healthy", async () => {
  const retailersDir = await makeRosterDir(["a", "b"]);
  const work = await mkdtemp(join(tmpdir(), "retailers-nightly-heal-"));
  try {
    let aCalls = 0;
    const imported = [];
    const summary = await runRetailersNightly({
      retailersDir,
      archiveDir: join(work, "non-grocery"),
      combinedArchive: join(work, "non-grocery.jsonl"),
      stateFile: join(work, "state", "cursor"),
      healthLog: join(work, "logs", "health.jsonl"),
      runLog: join(work, "logs", "run.log"),
      batch: 5,
      catchupDelayS: 0,
      sleep: async (ms) => {
        assert.equal(ms, 0);
      },
      collectSlug: async (slug) => {
        if (slug === "a" && (aCalls += 1) === 1) {
          return { exitCode: 1, stdout: "Error: shopify /products.json page 1 failed: 429" };
        }
        return { exitCode: 0, stdout: "wrote 7 observations (0 rejected)" };
      },
      importSlug: async (slug) => {
        imported.push(slug);
        return 1;
      },
    });
    assert.equal(summary.healthy, true, "a healed retry makes the night healthy");
    assert.equal(summary.ok, 2);
    assert.equal(summary.retried, 1);
    assert.equal(summary.healed, 1);
    assert.deepEqual(imported.slice().sort(), ["a", "b"], "healed slug still imports");
    const runLogText = await readFile(join(work, "logs", "run.log"), "utf8");
    assert.match(runLogText, /--- a healed ok/);
    assert.match(runLogText, /done overall=0 streak=1\/3 ok=2\/2/);
  } finally {
    await rm(retailersDir, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  }
});

test("dry run plans the window without collecting, logging, or moving the cursor", async () => {
  const retailersDir = await makeRosterDir(["a", "b", "c"]);
  const work = await mkdtemp(join(tmpdir(), "retailers-nightly-dry-"));
  try {
    const plan = await runRetailersNightly({
      retailersDir,
      archiveDir: join(work, "non-grocery"),
      combinedArchive: join(work, "non-grocery.jsonl"),
      stateFile: join(work, "state", "cursor"),
      healthLog: join(work, "logs", "health.jsonl"),
      runLog: join(work, "logs", "run.log"),
      batch: 2,
      dryRun: true,
    });
    assert.equal(plan.dryRun, true);
    assert.deepEqual(plan.window, ["a", "b"]);
    assert.equal(plan.nextCursor, 2);
    assert.deepEqual(await readdir(work), []);
  } finally {
    await rm(retailersDir, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  }
});
