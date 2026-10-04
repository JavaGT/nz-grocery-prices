import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseLine } from "../scripts/breadth-pilot-gate.js";
import {
  LIVE_LANE_FILES,
  countDealSignals,
  decideProjectionPublish,
  runPublish,
  unionLaneFiles,
} from "../scripts/lib/publish-breadth-projection.js";

const HELPER = fileURLToPath(new URL("../scripts/lib/publish-breadth-projection.js", import.meta.url));

function tmp() {
  return mkdtempSync(join(tmpdir(), "breadth-publish-"));
}

function writeLane(root, rel, line) {
  const abs = join(root, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, line.endsWith("\n") ? line : `${line}\n`);
}

function markerDb(path, signals) {
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE deal_signals (id INTEGER)");
  db.exec("CREATE TABLE guard_marker (v TEXT)");
  db.exec("INSERT INTO guard_marker (v) VALUES ('keep')");
  for (let i = 0; i < signals; i++) {
    db.exec(`INSERT INTO deal_signals (id) VALUES (${i})`);
  }
  db.close();
}

function markerValue(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare("SELECT v FROM guard_marker").get()?.v ?? null;
  } finally {
    db.close();
  }
}

function buildWithSignals(signals) {
  return ({ stagingPath }) => {
    markerDb(stagingPath, signals);
  };
}

test("live lane set is the five files the nightly writes, once each", () => {
  assert.deepEqual(LIVE_LANE_FILES, [
    "data/breadth-pilot.jsonl",
    "data/breadth-pilot-nw.jsonl",
    "data/breadth-pilot-fc.jsonl",
    "data/breadth-pilot-tw.jsonl",
    "data/breadth-pilot-ww.jsonl",
  ]);
  assert.equal(new Set(LIVE_LANE_FILES).size, LIVE_LANE_FILES.length);
  assert.equal(LIVE_LANE_FILES.includes("data/breadth-union.jsonl"), false);
});

test("union includes each live lane once and skips the stale combined snapshot", () => {
  const root = tmp();
  for (const rel of LIVE_LANE_FILES) {
    writeLane(root, rel, `LANE ${rel}`);
  }
  writeLane(root, "data/breadth-union.jsonl", "STALE-UNION");
  const dest = join(root, "union.jsonl");
  const { included, missing } = unionLaneFiles(root, dest);
  assert.deepEqual(included, LIVE_LANE_FILES);
  assert.deepEqual(missing, []);
  const text = readFileSync(dest, "utf8");
  for (const rel of LIVE_LANE_FILES) {
    assert.equal(text.split(`LANE ${rel}`).length - 1, 1, rel);
  }
  assert.equal(text.includes("STALE-UNION"), false);
});

test("union skips a missing lane and still separates the files that exist", () => {
  const root = tmp();
  writeLane(root, "data/breadth-pilot.jsonl", "paknsave-line");
  writeLane(root, "data/breadth-pilot-ww.jsonl", "woolworths-line");
  const dest = join(root, "union.jsonl");
  const { included, missing } = unionLaneFiles(root, dest, [
    "data/breadth-pilot.jsonl",
    "data/breadth-pilot-nw.jsonl",
    "data/breadth-pilot-ww.jsonl",
  ]);
  assert.deepEqual(included, [
    "data/breadth-pilot.jsonl",
    "data/breadth-pilot-ww.jsonl",
  ]);
  assert.deepEqual(missing, ["data/breadth-pilot-nw.jsonl"]);
  const lines = readFileSync(dest, "utf8").trim().split("\n");
  assert.deepEqual(lines, ["paknsave-line", "woolworths-line"]);
});

test("decideProjectionPublish withholds only a zero-signal build over a live serving DB", () => {
  assert.deepEqual(
    decideProjectionPublish({ builtSignals: 0, servingExists: true, servingSignals: 11 }),
    { publish: false, reason: "zero-signals" },
  );
  assert.deepEqual(
    decideProjectionPublish({ builtSignals: 0, servingExists: false, servingSignals: null }),
    { publish: true, reason: "first-build" },
  );
  assert.deepEqual(
    decideProjectionPublish({ builtSignals: 4, servingExists: true, servingSignals: 11 }),
    { publish: true, reason: "published" },
  );
  assert.deepEqual(
    decideProjectionPublish({ builtSignals: 0, servingExists: true, servingSignals: 0 }),
    { publish: true, reason: "published" },
  );
  assert.deepEqual(
    decideProjectionPublish({ builtSignals: 0, servingExists: true, servingSignals: null }),
    { publish: false, reason: "serving-unreadable" },
  );
  assert.deepEqual(
    decideProjectionPublish({ builtSignals: 3, servingExists: true, servingSignals: null }),
    { publish: true, reason: "published" },
  );
});

test("countDealSignals is read-only and null when the file is missing or not a projection", () => {
  const dir = tmp();
  assert.equal(countDealSignals(join(dir, "absent.db")), null);
  const dbPath = join(dir, "signals.db");
  markerDb(dbPath, 2);
  assert.equal(countDealSignals(dbPath), 2);
  writeFileSync(join(dir, "garbage.db"), "not a database");
  assert.equal(countDealSignals(join(dir, "garbage.db")), null);
});

test("runPublish keeps the previous DB when the new build has zero signals", () => {
  const root = tmp();
  writeLane(root, LIVE_LANE_FILES[0], "lane");
  const serving = join(root, "data", "prices-breadth.db");
  mkdirSync(join(root, "data"), { recursive: true });
  markerDb(serving, 4);
  const result = runPublish({
    repoRoot: root,
    servingPath: serving,
    build: buildWithSignals(0),
  });
  assert.equal(result.published, false);
  assert.equal(result.reason, "zero-signals");
  assert.equal(result.ok, true);
  assert.equal(result.builtSignals, 0);
  assert.equal(result.servingSignals, 4);
  assert.equal(markerValue(serving), "keep");
  assert.equal(countDealSignals(serving), 4);
});

test("runPublish publishes a first build even when it has zero signals", () => {
  const root = tmp();
  writeLane(root, LIVE_LANE_FILES[0], "lane");
  const serving = join(root, "data", "prices-breadth.db");
  const result = runPublish({
    repoRoot: root,
    servingPath: serving,
    build: buildWithSignals(0),
  });
  assert.equal(result.published, true);
  assert.equal(result.reason, "first-build");
  assert.equal(existsSync(serving), true);
  assert.equal(countDealSignals(serving), 0);
});

test("runPublish does not replace an unreadable serving DB with zero signals", () => {
  const root = tmp();
  writeLane(root, LIVE_LANE_FILES[0], "lane");
  const serving = join(root, "data", "prices-breadth.db");
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(serving, "not a database");
  const result = runPublish({
    repoRoot: root,
    servingPath: serving,
    build: buildWithSignals(0),
  });
  assert.equal(result.published, false);
  assert.equal(result.reason, "serving-unreadable");
  assert.equal(readFileSync(serving, "utf8"), "not a database");
});

test("runPublish replaces the serving DB when the new build has signals", () => {
  const root = tmp();
  writeLane(root, LIVE_LANE_FILES[0], "lane");
  const serving = join(root, "data", "prices-breadth.db");
  mkdirSync(join(root, "data"), { recursive: true });
  markerDb(serving, 2);
  writeFileSync(`${serving}-wal`, "old-wal");
  const result = runPublish({
    repoRoot: root,
    servingPath: serving,
    build: buildWithSignals(3),
  });
  assert.equal(result.published, true);
  assert.equal(result.reason, "published");
  assert.equal(countDealSignals(serving), 3);
  assert.equal(existsSync(`${serving}-wal`), false);
});

test("runPublish does not call build-db when no lane file exists", () => {
  const root = tmp();
  const serving = join(root, "data", "prices-breadth.db");
  mkdirSync(join(root, "data"), { recursive: true });
  markerDb(serving, 1);
  let built = false;
  const result = runPublish({
    repoRoot: root,
    servingPath: serving,
    build: () => { built = true; },
  });
  assert.equal(built, false);
  assert.equal(result.published, false);
  assert.equal(result.reason, "no-lane-files");
  assert.equal(result.ok, false);
  assert.equal(markerValue(serving), "keep");
});

test("a failed build leaves the serving DB in place", () => {
  const root = tmp();
  writeLane(root, LIVE_LANE_FILES[0], "lane");
  const serving = join(root, "data", "prices-breadth.db");
  mkdirSync(join(root, "data"), { recursive: true });
  markerDb(serving, 2);
  const result = runPublish({
    repoRoot: root,
    servingPath: serving,
    build: () => { throw new Error("rebuild refused"); },
  });
  assert.equal(result.published, false);
  assert.equal(result.reason, "build-failed");
  assert.equal(result.ok, false);
  assert.match(result.error, /rebuild refused/);
  assert.equal(markerValue(serving), "keep");
});

test("projection health line is not a retailer verdict the gate would count", () => {
  const line = `2026-10-05T15:30:00Z projection ${JSON.stringify({
    phase: "projection",
    published: false,
    reason: "zero-signals",
  })}`;
  assert.equal(parseLine(line), null);
  assert.equal(line.includes("exit="), false);
});

function v2product(productId) {
  return JSON.stringify({
    version: 2,
    type: "product",
    productId,
    hash: "a".repeat(64),
    observedAt: "2026-07-13T12:00:00.000Z",
    data: { name: "P", brand: "B", categories: ["G"] },
  });
}

function v2store(storeId) {
  return JSON.stringify({
    version: 2,
    type: "store",
    storeId,
    hash: "b".repeat(64),
    observedAt: "2026-07-13T12:00:00.000Z",
    data: { id: storeId, retailer: storeId.split(":")[0], name: "S" },
  });
}

function v2offer(productId, storeId) {
  return JSON.stringify({
    version: 2,
    type: "offer",
    offerId: `${productId}\u0000${storeId}`,
    productId,
    storeId,
    hash: "c".repeat(64),
    observedAt: "2026-07-13T12:00:00.000Z",
    data: {
      price: { regularCents: 500 },
      source: { retailerProductId: "x", adapter: "test", url: "https://x.example" },
    },
  });
}

test("real build-db of a stale lane is withheld when the serving DB has signals", () => {
  const root = tmp();
  writeLane(root, "data/breadth-pilot.jsonl", [
    v2product("r:p1"),
    v2store("r:s1"),
    v2offer("r:p1", "r:s1"),
  ].join("\n"));
  const serving = join(root, "data", "prices-breadth.db");
  mkdirSync(join(root, "data"), { recursive: true });
  markerDb(serving, 1);
  const result = runPublish({ repoRoot: root, servingPath: serving });
  assert.equal(result.published, false);
  assert.equal(result.reason, "zero-signals");
  assert.equal(result.builtSignals, 0);
  assert.equal(result.servingSignals, 1);
  assert.equal(markerValue(serving), "keep");
  assert.equal(existsSync(join(root, "data", "prices-breadth.db")), true);
});

test("CLI prints one JSON line and does not require a live archive", () => {
  const root = tmp();
  const serving = join(root, "out.db");
  let stdout = "";
  let code = 0;
  try {
    stdout = execFileSync(process.execPath, [
      HELPER,
      "--repo-root", root,
      "--output", serving,
    ], { encoding: "utf8" });
  } catch (err) {
    code = err.status;
    stdout = err.stdout ?? "";
  }
  const parsed = JSON.parse(stdout);
  assert.equal(code, 1);
  assert.equal(parsed.phase, "projection");
  assert.equal(parsed.published, false);
  assert.equal(parsed.reason, "no-lane-files");
  assert.equal(String(stdout).trim().split("\n").length, 1);
  assert.equal(existsSync(serving), false);
});
