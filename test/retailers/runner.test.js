import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, runCollect } from "../../retailers/_lib/runner.js";

test("parseArgs treats --force as a boolean even when it is the last flag", () => {
  const args = parseArgs(["--out", "out.jsonl", "--force"]);
  assert.equal(args.force, true);
  assert.equal(args.out, "out.jsonl");
});

test("parseArgs does not let --force consume the following flag", () => {
  const args = parseArgs(["--force", "--max-pages", "3"]);
  assert.equal(args.force, true);
  assert.equal(args["max-pages"], "3");
  assert.deepEqual(args._, []);
});

test("parseArgs still consumes values for non-boolean flags", () => {
  const args = parseArgs(["--out", "a.jsonl", "--category", "sale"]);
  assert.equal(args.out, "a.jsonl");
  assert.equal(args.category, "sale");
  assert.equal(args.force, undefined);
});

test("parseArgs keeps --stdout boolean and positional passthrough", () => {
  const args = parseArgs(["--stdout", "extra"]);
  assert.equal(args.stdout, true);
  assert.deepEqual(args._, ["extra"]);
});

function observation(id) {
  return {
    product: { id: `fake:${id}`, name: `Widget ${id}` },
    store: { id: "fake:online", retailer: "fake", name: "Fake Online" },
    price: { currency: "NZD", regularCents: 1000 },
    observedAt: "2026-09-06T00:00:00.000Z",
    source: { retailerProductId: String(id), adapter: "fake" },
  };
}

/** Run `runCollect` with a controlled argv, always restoring process state. */
async function withArgv(argv, fn) {
  const prevArgv = process.argv;
  const prevExitCode = process.exitCode;
  process.argv = ["node", "collect.js", ...argv];
  process.exitCode = undefined;
  try {
    return await fn();
  } finally {
    process.argv = prevArgv;
    process.exitCode = prevExitCode;
  }
}

test("runCollect writes validated observations to an explicit --out path", async () => {
  const dir = await mkdtemp(join(tmpdir(), "runner-out-"));
  const out = join(dir, "observations.jsonl");
  const ctx = {
    RETAILER: { slug: "fake" },
    createClient: () => ({ collectProducts: async () => [observation(1), observation(2)] }),
  };
  try {
    const valid = await withArgv(["--out", out, "--force"], () => runCollect(ctx, {}));
    assert.equal(valid.length, 2);
    const lines = (await readFile(out, "utf8")).trim().split("\n");
    assert.equal(lines.length, 2);
    assert.equal(JSON.parse(lines[0]).store.id, "fake:online");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runCollect rejects schema-invalid records and keeps the valid remainder (#276)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "runner-bad-"));
  const out = join(dir, "observations.jsonl");
  const bad = observation(99);
  bad.price = { currency: "NZD" };
  const ctx = {
    RETAILER: { slug: "fake" },
    createClient: () => ({
      collectProducts: async () => [observation(1), bad, observation(2)],
    }),
  };
  try {
    const valid = await withArgv(["--out", out, "--force"], () => runCollect(ctx, {}));
    assert.equal(valid.length, 2);
    assert.equal(process.exitCode, undefined);
    const lines = (await readFile(out, "utf8")).trim().split("\n");
    assert.equal(lines.length, 2);
    assert.equal(JSON.parse(lines[0]).product.id, "fake:1");
    assert.equal(JSON.parse(lines[1]).product.id, "fake:2");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runCollect refuses to write the live archive (assertNotLiveArchive)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "runner-live-"));
  const live = join(dir, "prices.jsonl");
  const prevArchive = process.env.ARCHIVE_FILE;
  process.env.ARCHIVE_FILE = live;
  const ctx = {
    RETAILER: { slug: "fake" },
    createClient: () => ({ collectProducts: async () => [observation(1)] }),
  };
  try {
    await withArgv(["--out", live, "--force"], async () => {
      await assert.rejects(() => runCollect(ctx, {}), /live archive/);
    });
  } finally {
    process.env.ARCHIVE_FILE = prevArchive;
    await rm(dir, { recursive: true, force: true });
  }
});

test("runCollect dispatches --query to searchProducts and slices --max-observations", async () => {
  const dir = await mkdtemp(join(tmpdir(), "runner-query-"));
  const out = join(dir, "observations.jsonl");
  let seen;
  const ctx = {
    RETAILER: { slug: "fake" },
    createClient: () => ({
      searchProducts: async (options) => {
        seen = options;
        return [observation(1), observation(2), observation(3)];
      },
    }),
  };
  try {
    const valid = await withArgv(
      ["--out", out, "--force", "--query", "lamp", "--max-pages", "2", "--max-observations", "2"],
      () => runCollect(ctx, {}),
    );
    assert.deepEqual(seen, { query: "lamp", maxPages: 2 });
    assert.equal(valid.length, 2);
    assert.equal(process.exitCode, undefined, "a non-empty run must not set a failure code");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runCollect marks zero valid observations as a failure", async () => {
  const dir = await mkdtemp(join(tmpdir(), "runner-empty-"));
  const out = join(dir, "observations.jsonl");
  const ctx = {
    RETAILER: { slug: "fake" },
    createClient: () => ({ collectProducts: async () => [] }),
  };
  try {
    await withArgv(["--out", out, "--force"], async () => {
      const valid = await runCollect(ctx, {});
      assert.deepEqual(valid, []);
      assert.equal(process.exitCode, 1);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runCollect leaves the out file untouched on a zero-valid run (#224)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "runner-blank-"));
  const out = join(dir, "observations.jsonl");
  const ctx = {
    RETAILER: { slug: "fake" },
    createClient: () => ({ collectProducts: async () => [] }),
  };
  try {
    await writeFile(out, `${JSON.stringify(observation(1))}\n`, "utf8");
    const before = await readFile(out, "utf8");
    await withArgv(["--out", out], async () => {
      await runCollect(ctx, {});
      assert.equal(process.exitCode, 1);
    });
    assert.equal(await readFile(out, "utf8"), before, "no stray blank line may be appended");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("zero-valid --force run still completes the write (nightly import contract, #224)", async () => {
  // defaultImportSlug readFileSync must not ENOENT on an empty outcome, and
  // the truncated snapshot carries no stray blank line.
  const dir = await mkdtemp(join(tmpdir(), "runner-force-empty-"));
  const out = join(dir, "observations.jsonl");
  const ctx = {
    RETAILER: { slug: "fake" },
    createClient: () => ({ collectProducts: async () => [] }),
  };
  try {
    await writeFile(out, `${JSON.stringify(observation(1))}\n`, "utf8");
    await withArgv(["--out", out, "--force"], async () => {
      await runCollect(ctx, {});
      assert.equal(process.exitCode, 1);
    });
    assert.equal(await readFile(out, "utf8"), "", "stale snapshot truncated to empty");
    const fresh = join(dir, "fresh.jsonl");
    await withArgv(["--out", fresh, "--force"], async () => {
      await runCollect(ctx, {});
    });
    assert.equal(await readFile(fresh, "utf8"), "", "first-ever empty run still writes the file");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runCollect exits 2 without --out or --stdout", async () => {
  const ctx = {
    RETAILER: { slug: "fake" },
    createClient: () => ({ collectProducts: async () => [observation(1)] }),
  };
  await withArgv([], async () => {
    const result = await runCollect(ctx, {});
    assert.equal(result, undefined);
    assert.equal(process.exitCode, 2);
  });
});
