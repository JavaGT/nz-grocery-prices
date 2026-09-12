#!/usr/bin/env node
/**
 * Import a campaign observations JSONL file (one PriceObservation per line,
 * as written by retailers/<slug>/collect.js) into a v2 campaign archive.
 *
 * The projection rebuild refuses whole-observation lines as legacy v1
 * (CORE-6), so campaign archives must be converted to v2 archive records
 * before `build-db --file` can consume them. This script is that converter:
 * it appends through JsonlObservationRepository so records are encoded,
 * deduplicated, and locked exactly like every other archive writer.
 *
 *   node scripts/import-observations.js --file obs.jsonl --archive out.jsonl [--dry-run] [--force-live]
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseObservation } from "../src/domain/observation.js";
import { JsonlObservationRepository } from "../src/repository.js";
import { assertNotLiveArchive } from "./lib/breadth-helpers.js";

function usage() {
  console.error(
    "usage: node scripts/import-observations.js --file <observations.jsonl> " +
      "--archive <archive.jsonl> [--dry-run] [--force-live]",
  );
  process.exit(2);
}

function refusal(path, reason) {
  console.error(`Refusing --archive ${path}: ${reason}`);
  process.exit(1);
}

function main() {
  const args = process.argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i += 1) {
    switch (args[i]) {
      case "--file":
        opts.file = resolve(args[++i]);
        break;
      case "--archive":
        opts.archive = resolve(args[++i]);
        break;
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--force-live":
        opts.forceLive = true;
        break;
      default:
        usage();
    }
  }
  if (!opts.file || !opts.archive) usage();
  return opts;
}

/** Parse + validate every line; throw with the line number on bad input. */
export async function readValidatedObservations(filePath) {
  const text = await readFile(filePath, "utf8");
  const observations = [];
  const problems = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === "") continue;
    try {
      observations.push(parseObservation(JSON.parse(line)));
    } catch (error) {
      problems.push(`line ${i + 1}: ${error.message}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `${problems.length} invalid observation line(s) in ${filePath}:\n` +
        problems.slice(0, 5).join("\n"),
    );
  }
  return observations;
}

// CLI entry point only — importing the module (tests) must not execute.
if (
  process.argv[1] &&
  (process.argv[1] === import.meta.filename ||
    process.argv[1].endsWith("import-observations.js"))
) {
  const opts = main();

  if (opts.archive.toLowerCase().endsWith(".db")) {
    refusal(opts.archive, "that is a database path — archives are JSONL (two-DB rule).");
  }
  if (opts.archive.toLowerCase().endsWith("app.db")) {
    refusal(opts.archive, "that is the application DB path (two-DB rule).");
  }
  try {
    assertNotLiveArchive(opts.archive, { forceLive: opts.forceLive });
  } catch (error) {
    refusal(opts.archive, error.message);
  }

  const observations = await readValidatedObservations(opts.file);
  if (opts.dryRun) {
    console.log(JSON.stringify({ file: opts.file, archive: opts.archive, observations: observations.length, dryRun: true }, null, 2));
    process.exit(0);
  }

  const repository = new JsonlObservationRepository(opts.archive);
  const appended = await repository.append(observations);
  console.log(
    JSON.stringify(
      { file: opts.file, archive: opts.archive, observations: observations.length, recordsAppended: appended },
      null,
      2,
    ),
  );
}
