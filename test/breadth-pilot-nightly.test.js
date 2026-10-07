import assert from "node:assert/strict";
import test from "node:test";
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, resolve } from "node:path";

const execFileAsync = promisify(execFile);
const runner = resolve("scripts/breadth-pilot-nightly.sh");

// The nightly is a shell orchestrator over four background lanes; its
// behavior under test is the BREADTH-17 catch-up retry. A fake $NODE plays
// every node invocation: summary transform (-e), gate stub, and collectors
// whose per-attempt failures are scripted via BREADTH_TEST_FAIL entries:
//   "newworld"    -> fails every attempt
//   "newworld#1"  -> fails only the first attempt, then heals
// Attempt counts come from the fake's own marker lines in the --file
// archive, mirroring how the runner re-invokes collectors across retries.
const FAKE_NODE = `#!/usr/bin/env node
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const argv = process.argv.slice(2);
if (argv[0] === "-e") {
  let raw = "";
  process.stdin.on("data", (c) => { raw += c; });
  process.stdin.on("end", () => {
    const start = raw.indexOf("{");
    try {
      // (#261) healthy deliberately NOT first: summary key order must not
      // be load-bearing for banner_healthy, so the fake emits the opposite
      // of the real reducer's order.
      const { healthy, ...rest } = JSON.parse(raw.slice(start));
      console.log(JSON.stringify({ ...rest, healthy }));
    } catch {
      console.log(JSON.stringify({ error: "no summary", healthy: false }));
    }
  });
} else if ((argv[0] ?? "").endsWith("publish-breadth-projection.js")) {
  console.log(JSON.stringify({ phase: "projection", published: true, reason: "test-stub" }));
} else if ((argv[1] ?? "").endsWith("breadth-pilot-gate.js")) {
  console.log("streak=0/3 lastNight=fake (test stub)");
} else {
  const get = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : null;
  };
  const file = get("--file");
  const retailer = get("--retailer") ?? ((argv[1] ?? "").match(/([a-z]+)-breadth/) ?? [])[1];
  mkdirSync(dirname(file), { recursive: true });
  let prior = 0;
  try {
    prior = readFileSync(file, "utf8").split("\\n").filter((l) => l.includes(\`"\${retailer}"\`)).length;
  } catch {}
  const attempt = prior + 1;
  appendFileSync(file, JSON.stringify({ retailer, attempt }) + "\\n");
  const spec = (process.env.BREADTH_TEST_FAIL ?? "").split(",").find((s) => s.split("#")[0] === retailer);
  const maxFails = spec && spec.includes("#") ? Number(spec.split("#")[1]) : (spec ? Infinity : 0);
  if (attempt <= maxFails) {
    console.log(JSON.stringify({ healthy: false, uniqueProducts: 0, error: "bootstrap 500 stretch (fake)" }));
    process.exit(1);
  }
  console.log(JSON.stringify({ healthy: true, uniqueProducts: 100 }));
}
`;

async function runNightly({ failSpec = "", catchup = "1" } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "breadth-nightly-"));
  const logDir = join(dir, "logs");
  const fakeNode = join(dir, "fake-node.mjs");
  await writeFile(fakeNode, FAKE_NODE);
  await chmod(fakeNode, 0o755);
  const env = {
    ...process.env,
    BREADTH_REPO_ROOT: dir,
    BREADTH_LOG_DIR: logDir,
    BREADTH_NODE: fakeNode,
    BREADTH_COOLDOWN_S: "0",
    BREADTH_FS_CATCHUP_DELAY_S: "0",
    BREADTH_FS_CATCHUP: catchup,
    BREADTH_TEST_FAIL: failSpec,
  };
  let code;
  try {
    await execFileAsync("sh", [runner], { env });
    code = 0;
  } catch (error) {
    code = error.code;
  }
  const health = await readFile(join(logDir, "nz-grocery-breadth.health.jsonl"), "utf8");
  const runLog = await readFile(join(logDir, "nz-grocery-breadth.log"), "utf8");
  return { code, dir, healthLines: health.trim().split("\n").filter(Boolean), runLog };
}

async function retailerLines(healthLines, retailer) {
  return healthLines.filter((line) => line.includes(` ${retailer} exit=`));
}

test("healthy night: one health line per retailer, no catch-up, exit 0", async () => {
  const { code, healthLines, runLog } = await runNightly();
  assert.equal(code, 0);
  assert.equal(healthLines.length, 6);
  assert.equal(healthLines.filter((line) => line.includes(" projection ") && !line.includes("exit=")).length, 1);
  assert.match(healthLines.at(-1), /"reason":"test-stub"/);
  assert.equal(runLog.includes("catch-up"), false);
});

test("newworld bootstrap abort heals on the catch-up retry: night exits 0", async () => {
  const { code, dir, healthLines, runLog } = await runNightly({ failSpec: "newworld#1" });
  assert.equal(code, 0);
  const nw = await retailerLines(healthLines, "newworld");
  assert.equal(nw.length, 2, "original + retry health lines");
  assert.match(nw[0], /exit=1 .*"healthy":false/);
  assert.match(nw[1], /exit=0 .*"healthy":true/);
  assert.match(runLog, /catch-up: retrying: newworld/);
  // Every other lane ran exactly once.
  for (const retailer of ["paknsave", "freshchoice", "warehouse", "woolworths"]) {
    assert.equal((await retailerLines(healthLines, retailer)).length, 1);
  }
  // The retry wrote a second record into the newworld archive.
  const nwArchive = await readFile(join(dir, "data", "breadth-pilot-nw.jsonl"), "utf8");
  assert.equal(nwArchive.trim().split("\n").length, 2);
});

test("retry that fails again keeps the night unhealthy (exit 1)", async () => {
  const { code, healthLines } = await runNightly({ failSpec: "newworld" });
  assert.equal(code, 1);
  const nw = await retailerLines(healthLines, "newworld");
  assert.equal(nw.length, 2, "exactly one retry per banner");
  assert.match(nw[1], /exit=1 .*"healthy":false/);
});

test("BREADTH_FS_CATCHUP=0 restores the old single-attempt behavior", async () => {
  const { code, healthLines, runLog } = await runNightly({ failSpec: "newworld", catchup: "0" });
  assert.equal(code, 1);
  assert.equal((await retailerLines(healthLines, "newworld")).length, 1);
  assert.equal(runLog.includes("catch-up"), false);
});
