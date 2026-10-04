#!/usr/bin/env node
/**
 * Publish the breadth projection after a nightly collection (#237).
 *
 * Unions the five live lane archives (not data/breadth-union.jsonl), builds
 * to a staging file via scripts/build-db.js, and renames onto the serving
 * path only when the zero-signal guard allows it. A new build with 0
 * deal_signals does not replace a serving DB that already has signals.
 * A missing serving DB is a first build and still publishes.
 *
 * stdout is one JSON object. Exit 0 when a decision completed (published or
 * withheld). Exit 1 when the step failed before a safe decision. The nightly
 * shell logs that JSON and does not change the collection exit.
 */

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

/**
 * Lane files the nightly just updated, in stable order.
 *
 * data/breadth-pilot.jsonl is PAK'nSAVE only. New World was purged from it
 * on 2026-09-05 and writes data/breadth-pilot-nw.jsonl. Do not add
 * data/breadth-union.jsonl — that snapshot is not a lane and is stale.
 */
export const LIVE_LANE_FILES = [
  "data/breadth-pilot.jsonl",
  "data/breadth-pilot-nw.jsonl",
  "data/breadth-pilot-fc.jsonl",
  "data/breadth-pilot-tw.jsonl",
  "data/breadth-pilot-ww.jsonl",
];

const BUILD_DB = fileURLToPath(new URL("../build-db.js", import.meta.url));

/**
 * Withhold only the failure mode the UI contract warns about: a new build
 * with zero deal_signals replacing a serving DB that has some. A missing
 * serving file is a first build and publishes, including at zero signals.
 * An existing serving file we cannot count is withheld when the new build
 * is also empty — we will not replace an uninspected file with zero signals.
 */
export function decideProjectionPublish({ builtSignals, servingExists, servingSignals }) {
  if (!servingExists) {
    return { publish: true, reason: "first-build" };
  }
  if (builtSignals === 0 && servingSignals == null) {
    return { publish: false, reason: "serving-unreadable" };
  }
  if (builtSignals === 0 && servingSignals > 0) {
    return { publish: false, reason: "zero-signals" };
  }
  return { publish: true, reason: "published" };
}

/** Concatenate existing lane files. Missing lanes are skipped, not invented. */
export function unionLaneFiles(repoRoot, destPath, laneFiles = LIVE_LANE_FILES) {
  const included = [];
  const missing = [];
  const chunks = [];
  for (const rel of laneFiles) {
    const abs = resolve(repoRoot, rel);
    if (!existsSync(abs)) {
      missing.push(rel);
      continue;
    }
    included.push(rel);
    let text = readFileSync(abs);
    if (text.length === 0 || text[text.length - 1] !== 0x0a) {
      text = Buffer.concat([text, Buffer.from("\n")]);
    }
    chunks.push(text);
  }
  mkdirSync(dirname(destPath), { recursive: true });
  writeFileSync(destPath, Buffer.concat(chunks));
  return { included, missing };
}

/** readOnly count. null when the file is missing or not a readable projection. */
export function countDealSignals(dbPath) {
  if (!existsSync(dbPath)) return null;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db.prepare("SELECT COUNT(*) AS n FROM deal_signals").get();
    return Number(row?.n ?? 0);
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* already closed */ }
  }
}

function clip(text) {
  return String(text ?? "").replace(/\s+/g, " ").slice(0, 300);
}

function discardStaging(stagingPath) {
  rmSync(stagingPath, { force: true });
  rmSync(`${stagingPath}-wal`, { force: true });
  rmSync(`${stagingPath}-shm`, { force: true });
  rmSync(`${stagingPath}.lock`, { recursive: true, force: true });
}

/** Atomic replace. Drops path-named WAL sidecars so a new open cannot replay the old journal. */
export function publishStagedDb(stagingPath, servingPath) {
  renameSync(stagingPath, servingPath);
  rmSync(`${servingPath}-wal`, { force: true });
  rmSync(`${servingPath}-shm`, { force: true });
}

function defaultBuild({ unionPath, stagingPath }) {
  execFileSync(process.execPath, [
    BUILD_DB,
    "--file", unionPath,
    "--output", stagingPath,
  ], {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });
}

/**
 * Union, build to staging, guard, then rename or keep the previous DB.
 * `build` is injectable so tests can skip a real rebuild.
 */
export function runPublish({
  repoRoot,
  servingPath,
  laneFiles = LIVE_LANE_FILES,
  build = defaultBuild,
} = {}) {
  const serving = resolve(servingPath);
  const root = resolve(repoRoot);
  const unionDir = join(tmpdir(), `breadth-union-${process.pid}-${randomBytes(3).toString("hex")}`);
  const unionPath = join(unionDir, "union.jsonl");
  const stagingPath = join(
    dirname(serving),
    `.prices-breadth.building-${process.pid}-${randomBytes(3).toString("hex")}`,
  );
  mkdirSync(dirname(serving), { recursive: true });
  mkdirSync(unionDir, { recursive: true });

  const base = {
    phase: "projection",
    published: false,
    builtSignals: null,
    servingSignals: null,
    lanes: [],
    missingLanes: [],
  };

  try {
    const { included, missing } = unionLaneFiles(root, unionPath, laneFiles);
    base.lanes = included;
    base.missingLanes = missing;
    if (included.length === 0) {
      return { ...base, reason: "no-lane-files", ok: false };
    }

    try {
      build({ unionPath, stagingPath });
    } catch (err) {
      const detail = err.stderr || err.message;
      return {
        ...base,
        reason: "build-failed",
        error: clip(detail),
        ok: false,
      };
    }

    const builtSignals = countDealSignals(stagingPath);
    const servingExists = existsSync(serving);
    const servingSignals = servingExists ? countDealSignals(serving) : null;
    base.builtSignals = builtSignals;
    base.servingSignals = servingSignals;

    if (builtSignals == null) {
      return { ...base, reason: "build-failed", error: "staging DB unreadable", ok: false };
    }

    const decision = decideProjectionPublish({ builtSignals, servingExists, servingSignals });
    if (!decision.publish) {
      return { ...base, published: false, reason: decision.reason, ok: true };
    }

    publishStagedDb(stagingPath, serving);
    return { ...base, published: true, reason: decision.reason, ok: true };
  } finally {
    discardStaging(stagingPath);
    rmSync(unionDir, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const out = { repoRoot: process.cwd(), servingPath: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--repo-root") out.repoRoot = argv[++i];
    else if (arg === "--output") out.servingPath = argv[++i];
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!out.servingPath) out.servingPath = join(out.repoRoot, "data", "prices-breadth.db");
  return out;
}

function main() {
  let result;
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.error(
        "Usage: node scripts/lib/publish-breadth-projection.js " +
          "[--repo-root <root>] [--output <db>]",
      );
      process.exit(0);
    }
    result = runPublish({ repoRoot: args.repoRoot, servingPath: args.servingPath });
  } catch (err) {
    result = {
      phase: "projection",
      published: false,
      reason: "publish-step-failed",
      error: clip(err.message),
      ok: false,
    };
  }
  console.log(JSON.stringify(result));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && (
  process.argv[1] === fileURLToPath(import.meta.url) ||
  process.argv[1].endsWith("publish-breadth-projection.js")
)) {
  main();
}
