import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs } from "../../retailers/_lib/runner.js";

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
