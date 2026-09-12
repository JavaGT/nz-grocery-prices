import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const { readValidatedObservations } = await import("../scripts/import-observations.js");
const { classifyParsedRecord } = await import("../src/archive-records.js");

const run = promisify(execFile);

const VALID = {
  product: {
    id: "example:123",
    name: "Test Widget",
    brand: "Acme",
    categories: ["Widgets"],
  },
  store: {
    id: "example:online",
    retailer: "example",
    name: "Example Online",
    origin: "https://www.example.co.nz",
  },
  price: { currency: "NZD", regularCents: 2999, promoCents: 1999 },
  observedAt: "2026-09-13T00:00:00.000Z",
  source: {
    retailerProductId: "123",
    adapter: "example",
    url: "https://www.example.co.nz/p/123",
  },
};

test("readValidatedObservations parses valid lines and reports the bad line number", async () => {
  const dir = await mkdtemp(join(tmpdir(), "import-obs-"));
  try {
    const file = join(dir, "obs.jsonl");
    await writeFile(
      file,
      `${JSON.stringify(VALID)}\nnot json\n${JSON.stringify({ product: {} })}\n`,
      "utf8",
    );
    await assert.rejects(
      () => readValidatedObservations(file),
      (error) => {
        assert.match(error.message, /2 invalid observation line\(s\)/);
        assert.match(error.message, /line 2:/);
        assert.match(error.message, /line 3:/);
        return true;
      },
    );
    await writeFile(file, `${JSON.stringify(VALID)}\n\n`, "utf8");
    const observations = await readValidatedObservations(file);
    assert.equal(observations.length, 1);
    assert.equal(observations[0].product.id, "example:123");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the importer CLI emits v2 records (product/store/offer/snapshot), not legacy v1 lines", async () => {
  // The projection rebuild refuses whole-observation lines as legacy v1
  // (CORE-6), so every line the importer writes must decode as a v2 record.
  const dir = await mkdtemp(join(tmpdir(), "import-obs-"));
  const observationsFile = join(dir, "obs.jsonl");
  const archive = join(dir, "campaign.jsonl");
  await writeFile(observationsFile, `${JSON.stringify(VALID)}\n`, "utf8");
  try {
    await run(process.execPath, [
      "scripts/import-observations.js",
      "--file",
      observationsFile,
      "--archive",
      archive,
    ]);
    const lines = (await readFile(archive, "utf8")).trim().split("\n");
    assert.equal(lines.length, 3, `expected product+store+offer records, got ${lines.length}`);
    const types = new Set();
    for (const line of lines) {
      const verdict = classifyParsedRecord(JSON.parse(line));
      assert.equal(verdict.status, "v2", `line not v2: ${line.slice(0, 80)}`);
      types.add(verdict.record.type);
    }
    // A plain price observation becomes offer + product + store records;
    // special_snapshot records arise only from windowed promotions.
    for (const expected of ["product", "store", "offer"]) {
      assert.ok(types.has(expected), `missing ${expected} record`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the importer refuses .db targets and the live archive without writing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "import-obs-"));
  const observationsFile = join(dir, "obs.jsonl");
  await writeFile(observationsFile, `${JSON.stringify(VALID)}\n`, "utf8");
  try {
    await assert.rejects(
      run(process.execPath, [
        "scripts/import-observations.js",
        "--file",
        observationsFile,
        "--archive",
        join(dir, "out.db"),
      ]),
      /two-DB rule/,
    );
    await assert.rejects(
      run(process.execPath, [
        "scripts/import-observations.js",
        "--file",
        observationsFile,
        "--archive",
        "data/prices.jsonl",
      ]),
      /live archive/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
