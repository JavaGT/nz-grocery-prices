#!/usr/bin/env node
/**
 * Nightly non-grocery retailers rotation (ticket #80).
 *
 * Each run collects a rotating batch of the retailers/ campaign roster
 * (one page-1 snapshot per retailer), imports the observations into the
 * combined v2 campaign archive, and appends machine-parsed health lines.
 * The grocery nightly (breadth-pilot-nightly.sh) stays shell because it has
 * five long-running lanes; this roster needs ~500 short runs with per-child
 * timeouts and a rotation cursor, so it orchestrates from Node instead.
 *
 * Archives:
 *   data/non-grocery/<slug>.jsonl  — this run's snapshot for one retailer
 *                                    (truncated per run via collect --force)
 *   data/non-grocery.jsonl         — combined v2 campaign archive (append +
 *                                    evidence-hash dedupe via the repository)
 *   data/state/retailers-nightly.cursor — rotation offset (machine-local)
 * Logs (breadth conventions):
 *   data/logs/nz-grocery-retailers.log           — human run log
 *   data/logs/nz-grocery-retailers.health.jsonl  — one JSON object per line
 *
 * Health log lines are flat JSON with a `phase` field: "collect" (one per
 * slug attempt), "import" (one per slug with a fresh snapshot), "summary"
 * (one per run — the verdict line; the streak counts consecutive healthy
 * summaries). A run is healthy when at least --min-ok-fraction (default
 * 0.8) of the attempted slugs collected >= 1 valid observation AND every
 * attempted snapshot import succeeded (importFailed === 0) — a collected
 * night whose snapshots never land in the combined archive is not a
 * healthy night. Failed or
 * timed-out slugs get ONE flat catch-up retry after a cool-down
 * (--catchup-delay-s, default 300; --catchup 0 disables; --catchup-max
 * caps the retry list). 429 failures (#92: a per-client-IP window on the
 * shared edge) additionally get up to --catchup-429-max EXTRA waves after
 * a cooldown that doubles each wave (300s -> 600s -> 1200s), probing how
 * long the window stays open; every other failure keeps the single flat
 * retry (deterministic failures are not worth re-testing). Health lines
 * carry `at` (true wall clock — the rotation `stamp` is one value for the
 * whole run) and `attempt`; a phase:"429-window" line summarizes the
 * night's window whenever any 429 occurred. breadth BREADTH-17 semantics:
 * the last collect line per slug per run is the verdict, so a healed
 * retry counts.
 *
 * Retailer hosts are paced at the shared HTTP layer (retailers/_lib/http.js
 * per-origin gap) — some platforms (Shopify's shared edge) throttle per
 * client IP across all their stores, so an unpaced sweep over many hosts
 * 429s the rest of the batch. Pacing is per PROCESS and dies with each
 * child, so the runner also caps how many Shopify children collect at once
 * (--shopify-concurrency, default 2; starts staggered by the shared gap)
 * and runs every other platform at --concurrency.
 *
 * Usage:
 *   node scripts/retailers-nightly.js [--batch N] [--concurrency K]
 *     [--shopify-concurrency K] [--timeout-s S] [--max-observations M]
 *     [--min-ok-fraction F] [--slugs a,b,c] [--catchup-429-max N] [--dry-run]
 * npm script: `retailers:nightly`.
 */

import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  appendFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseObservation } from "../src/domain/observation.js";
import { JsonlObservationRepository } from "../src/repository.js";
import { assertNotLiveArchive } from "./lib/breadth-helpers.js";
import { nzOffsetHours } from "./lib/nz-time-offset.js";
// Derived from the shared transport gap so child starts and in-process
// pacing stay on one definition of "too fast" (duplication is the enemy).
import { DEFAULT_REQUEST_GAP_MS } from "../retailers/_lib/http.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_HEALTH_LOG = join(REPO_ROOT, "data/logs/nz-grocery-retailers.health.jsonl");
const DEFAULT_RUN_LOG = join(REPO_ROOT, "data/logs/nz-grocery-retailers.log");
const DEFAULT_ARCHIVE_DIR = join(REPO_ROOT, "data/non-grocery");
const DEFAULT_COMBINED_ARCHIVE = join(REPO_ROOT, "data/non-grocery.jsonl");
const DEFAULT_STATE_FILE = join(REPO_ROOT, "data/state/retailers-nightly.cursor");


export function parseArgs(argv) {
  const defaults = {
    // Owner-set nightly batch (2026-09-13): 250 slugs/night refreshes the
    // 497-store roster every 2 nights; the catch-up budget scales with it.
    batch: 250,
    concurrency: 4,
    shopifyConcurrency: 2,
    timeoutS: 180,
    maxObservations: 500,
    minOkFraction: 0.8,
    catchup: 1,
    catchupDelayS: 300,
    catchupMax: 60,
    // #92: extra 429-only catch-up waves (0 restores the single flat retry).
    catchup429Max: 2,
    slugs: null,
    dryRun: false,
    retailersDir: join(REPO_ROOT, "retailers"),
    archiveDir: DEFAULT_ARCHIVE_DIR,
    combinedArchive: DEFAULT_COMBINED_ARCHIVE,
    stateFile: DEFAULT_STATE_FILE,
    healthLog: DEFAULT_HEALTH_LOG,
    runLog: DEFAULT_RUN_LOG,
  };
  const out = { ...defaults };
  const valueFlags = new Set([
    "batch",
    "concurrency",
    "shopify-concurrency",
    "timeout-s",
    "max-observations",
    "min-ok-fraction",
    "catchup",
    "catchup-delay-s",
    "catchup-max",
    "catchup-429-max",
    "slugs",
    "retailers-dir",
    "archive-dir",
    "combined-archive",
    "state-file",
    "health-log",
    "run-log",
  ]);
  // Digits join the camel case too: --catchup-429-max must land on
  // catchup429Max, not a dead `catchup-429Max` key (#92).
  const camel = (flag) => flag.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    if (key === "dry-run") {
      out.dryRun = true;
      continue;
    }
    if (!valueFlags.has(key)) continue;
    const value = argv[i + 1];
    i += 1;
    out[camel(key)] = key === "slugs" ? String(value).split(",").map((s) => s.trim()).filter(Boolean) : value;
  }
  out.batch = Number(out.batch);
  out.concurrency = Number(out.concurrency);
  out.shopifyConcurrency = Number(out.shopifyConcurrency);
  out.timeoutS = Number(out.timeoutS);
  out.maxObservations = Number(out.maxObservations);
  out.minOkFraction = Number(out.minOkFraction);
  out.catchup = Number(out.catchup);
  out.catchupDelayS = Number(out.catchupDelayS);
  out.catchupMax = Number(out.catchupMax);
  out.catchup429Max = Number(out.catchup429Max);
  // A non-numeric flag value (e.g. --shopify-concurrency x → NaN) must
  // never silently shrink a worker pool to zero workers or a batch to zero
  // slugs (#84 review): fall back to the default instead.
  for (const key of [
    "batch",
    "concurrency",
    "shopifyConcurrency",
    "timeoutS",
    "maxObservations",
    "minOkFraction",
    "catchup",
    "catchupDelayS",
    "catchupMax",
    "catchup429Max",
  ]) {
    if (!Number.isFinite(out[key])) out[key] = defaults[key];
  }
  return out;
}

/** Sorted roster slugs: retailers/ subfolders that ship a collect.js. */
export function listRoster(retailersDir) {
  return readdirSync(retailersDir)
    .filter((entry) => {
      if (entry.startsWith("_") || entry.startsWith(".")) return false;
      const dir = join(retailersDir, entry);
      return statSync(dir).isDirectory() && existsSync(join(dir, "collect.js"));
    })
    .sort();
}

/**
 * Rotation window: `batchSize` slugs starting at `cursor`, wrapping around
 * the roster. Returns { from, window, nextCursor } — cursor semantics are
 * "index of the next uncollected slug", so a full pass visits every slug.
 */
export function planBatch(slugs, cursor, batchSize) {
  if (slugs.length === 0) return { from: 0, window: [], nextCursor: 0 };
  const from = ((cursor % slugs.length) + slugs.length) % slugs.length;
  const take = Math.min(batchSize, slugs.length);
  const window = [];
  for (let i = 0; i < take; i += 1) window.push(slugs[(from + i) % slugs.length]);
  return { from, window, nextCursor: (from + take) % slugs.length };
}

/**
 * Whether a slug's adapter rides the shared Shopify platform chain
 * (_lib/shopify.js) and therefore Shopify's per-IP edge budget. Text-scan
 * over every .js file in the slug dir — never import index.js at
 * orchestration time, and scan past index.js so an adapter that re-exports
 * through a local client file still classifies as Shopify. Uncertain
 * misses land in the uncapped lane (the failure mode), while a stray
 * mention in a non-Shopify adapter only slows that one child.
 */
export function slugUsesShopify(retailersDir, slug) {
  const dir = join(retailersDir, slug);
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (!entry.endsWith(".js")) continue;
    try {
      if (readFileSync(join(dir, entry), "utf8").includes("_lib/shopify")) return true;
    } catch {
      // Unreadable source: treat as non-Shopify rather than failing the run.
    }
  }
  return false;
}

/**
 * Classify one collect.js run. Outcome vocabulary:
 *   ok      — exit 0 with >= 1 valid observation
 *   empty   — exit 1 with the runner's zero-valid-observations marker
 *   timeout — the orchestrator killed the child after the timeout
 *   failed  — anything else (crash, no output, nonzero without the marker)
 */
export function classifyCollect({ exitCode, stdout, timedOut }) {
  if (timedOut) return { outcome: "timeout", observations: null, rejected: null };
  const wrote = stdout.match(/wrote (\d+) observations \((\d+) rejected\)/);
  const observations = wrote ? Number(wrote[1]) : null;
  const rejected = wrote ? Number(wrote[2]) : null;
  if (exitCode === 0) return { outcome: "ok", observations, rejected };
  if (stdout.includes("zero valid observations")) {
    return { outcome: "empty", observations: 0, rejected };
  }
  return { outcome: "failed", observations, rejected };
}

/** NZ calendar date + HHMM for the run id, e.g. "2026-09-13-1130". */
// Run id is stamped in NZ local time. The offset belongs to the instant
// being stamped, not to process start, so NZDT transitions are handled
// mid-run; NZ_TZ_OFFSET_H replays a fixed offset. Shared with
// breadth-pilot-gate.js via nzOffsetHours so the semantics cannot drift (#113).
export function runIdFor(now, offsetHours = Number(process.env.NZ_TZ_OFFSET_H ?? nzOffsetHours(now))) {
  const shifted = new Date(now.getTime() + offsetHours * 3600 * 1000);
  const date = shifted.toISOString().slice(0, 10);
  const hhmm = shifted.toISOString().slice(11, 16).replace(":", "");
  return `${date}-${hhmm}`;
}

/**
 * Consecutive healthy summary nights, counting backward from the newest.
 * With `currentDay` (the current run's NZ date, from its runId) the walk is
 * date-contiguous: a night whose runner died before its summary write leaves
 * no line at all, so without the anchor the gap would pass as health (#138).
 * delta > 1 day breaks the streak; same-date lines are skipped (reruns that
 * supersede each other must not double-count); a summary without a parseable
 * runId date is unverifiable and stops the anchored walk. Without currentDay
 * the legacy chain-walk is kept for callers that only have history.
 */
export function streakFromSummaries(lines, currentDay = null) {
  let streak = 0;
  let anchor = currentDay;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let entry = null;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      entry = null;
    }
    if (!entry || entry.phase !== "summary") continue;
    const day =
      typeof entry.runId === "string" && /^\d{4}-\d{2}-\d{2}/.test(entry.runId)
        ? entry.runId.slice(0, 10)
        : null;
    if (anchor !== null) {
      if (day === null) break;
      const delta = Math.round(
        (Date.parse(`${anchor}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86400000,
      );
      if (delta === 0) continue;
      // Exactly 1 day continues the chain; a gap (>1), a future-dated line
      // (<1), or NaN from a date-shaped but invalid runId all stop the walk.
      if (delta !== 1) break;
    }
    if (entry.healthy === true) {
      streak += 1;
      // Only the anchored walk carries the anchor forward; in legacy mode a
      // reassigned anchor would silently date-check every later line.
      if (currentDay !== null) anchor = day;
    } else {
      break;
    }
  }
  return streak;
}

function readCursor(stateFile) {
  try {
    const value = Number(readFileSync(stateFile, "utf8").trim());
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

/**
 * One night of the rotation. Dependency seams (collectSlug, importSlug)
 * are injectable so tests run the full orchestration without network.
 *
 * opts: parseArgs() output plus
 *   collectSlug — async (slug, { outFile, args }) => { exitCode, stdout, timedOut }
 *   importSlug  — async (slug, outFile, combinedArchive) => appended count
 *   isShopifySlug — sync (slug) => boolean; overrides slugUsesShopify for tests
 */
export async function runRetailersNightly(overrides = {}) {
  const opts = { ...parseArgs([]), ...overrides };
  const now = opts.now ?? new Date();
  const stamp = now.toISOString();
  const runId = runIdFor(now);

  const roster = opts.slugsOverride ?? listRoster(opts.retailersDir);
  const rotation = !opts.slugsOverride;
  const cursor = readCursor(opts.stateFile);
  const { from, window, nextCursor } = rotation
    ? planBatch(roster, cursor, opts.batch)
    : { from: null, window: roster, nextCursor: null };

  if (opts.dryRun) {
    return { runId, rotation, from, nextCursor, window, rosterSize: roster.length, dryRun: true };
  }

  mkdirSync(dirname(opts.healthLog), { recursive: true });
  mkdirSync(dirname(opts.runLog), { recursive: true });
  mkdirSync(opts.archiveDir, { recursive: true });
  mkdirSync(dirname(opts.stateFile), { recursive: true });
  const health = (entry) => appendFileSync(opts.healthLog, `${JSON.stringify(entry)}\n`);
  const runLog = (line) => appendFileSync(opts.runLog, `${line}\n`);

  const startedAt = Date.now();
  // Split the window once per run: Shopify children share one per-IP edge
  // budget, so they run in their own capped lane; everything else keeps the
  // plain --concurrency pool.
  const isShopifySlug = opts.isShopifySlug ?? ((slug) => slugUsesShopify(opts.retailersDir, slug));
  const shopifyQueue = [];
  const otherQueue = [];
  for (const slug of window) (isShopifySlug(slug) ? shopifyQueue : otherQueue).push(slug);
  runLog(`=== retailers-nightly start ${stamp} runId=${runId} mode=${rotation ? `rotation window=${from}+${window.length}` : `slugs=${window.length}`} shopify=${shopifyQueue.length}@${opts.shopifyConcurrency} other=${otherQueue.length} ===`);

  const results = new Map();
  // #92: a 429 verdict is the one failure class worth re-testing on a
  // longer cooldown — a per-client-IP window on the shared edge opens for
  // minutes and outlasts any single-request gap. Matched on the error
  // tail, which carries `... failed: 429 at assertOk ...`.
  const is429 = (result) => /\b429\b/.test(`${result.error ?? ""} ${result.detail ?? ""}`);
  const window429 = { slugs: new Set(), firstAt: null, lastAt: null };
  const collectOne = async (slug, attempt = 1) => {
    const outFile = join(opts.archiveDir, `${slug}.jsonl`);
    const collectArgs = [
      "--out", outFile,
      "--force",
      "--max-pages", "1",
      "--max-observations", String(opts.maxObservations),
    ];
    const startedSlug = Date.now();
    const raw = await opts.collectSlug(slug, { outFile, args: collectArgs });
    const seconds = (Date.now() - startedSlug) / 1000;
    const verdict = classifyCollect(raw);
    // Health detail keeps the ERROR TAIL, not the head: the thrown message
    // (with the HTTP status code) sits at the end of a flattened crash dump,
    // after the code frame and caret line.
    const flat = String(raw.stdout ?? "").replace(/\s+/g, " ").trim();
    const errorMatches = [...flat.matchAll(/\w*Error: /g)];
    const lastError = errorMatches.at(-1);
    const detail =
      verdict.outcome === "ok"
        ? null
        : lastError
          ? flat.slice(lastError.index, lastError.index + 200)
          : flat.slice(-200);
    const result = {
      ...verdict, seconds, exitCode: raw.exitCode, error: raw.error ?? null, detail,
      // `at` is the true wall clock of THIS attempt; the rotation `stamp` is
      // one value shared by every line of the run, useless for window math.
      at: new Date(Date.now()).toISOString(),
      attempt,
    };
    results.set(slug, result);
    health({ phase: "collect", stamp, runId, slug, ...result });
    if (result.outcome !== "ok") {
      if (is429(result)) {
        window429.slugs.add(slug);
        if (!window429.firstAt) window429.firstAt = result.at;
        window429.lastAt = result.at;
      }
      runLog(`--- ${slug} ${result.outcome} exit=${result.exitCode} ${result.error ?? detail ?? ""}`.trimEnd());
    }
    return result;
  };

  const sleep = opts.sleep ?? ((ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)));
  const runQueue = (queue, limit, startStaggerMs = 0) => {
    let idx = 0;
    return Array.from({ length: Math.max(1, Math.min(limit, queue.length)) }, async (_, workerIdx) => {
      // Stagger sibling Shopify child starts by the shared gap so their
      // first page-1 requests do not land on the same instant (#84).
      if (startStaggerMs > 0 && workerIdx > 0) await sleep(startStaggerMs * workerIdx);
      while (idx < queue.length) {
        const slug = queue[idx];
        idx += 1;
        await collectOne(slug);
      }
    });
  };
  await Promise.all([
    ...runQueue(shopifyQueue, opts.shopifyConcurrency, DEFAULT_REQUEST_GAP_MS),
    ...runQueue(otherQueue, opts.concurrency),
  ]);

  // Catch-up retry (breadth BREADTH-17 convention): a slug that lost its
  // collection to a transient 429/5xx stretch gets a flat retry after a
  // cool-down, serially; 429s additionally escalate across doubling-cooldown
  // waves (see the header). Health lines are appended per attempt and the
  // LAST line per slug per run is the verdict, so a healed retry counts.
  let retried = 0;
  let healed = 0;
  const unhealthy = window.filter((slug) => {
    const result = results.get(slug);
    return result && result.outcome !== "ok" && result.outcome !== "empty";
  });
  if (opts.catchup && unhealthy.length > 0) {
    const retryList = unhealthy.slice(0, opts.catchupMax);
    // #92 experiment (2026-09-18): the flat +300s retry attempted 60 of a
    // 123-slug Shopify 429 window (the --catchup-max cap) and healed all 60;
    // the other 63 were never retried, so the naive "healed 49%" was retry
    // COVERAGE, not efficacy. The escalation measures the heal rate at
    // longer waits so the next decision (keep, tune, or rotate to lane
    // pausing / next-night requeue) is made on window-duration data.
    const waves = 1 + Math.max(0, opts.catchup429Max);
    let pending = retryList;
    for (let wave = 1; wave <= waves && pending.length > 0; wave += 1) {
      const delayS = opts.catchupDelayS * 2 ** (wave - 1);
      runLog(`=== retailers-nightly catch-up wave ${wave}/${waves}: retrying:${pending.map((s) => ` ${s}`).join("")} after ${delayS}s cooldown ===`);
      await sleep(delayS * 1000);
      const stillDown = [];
      for (const slug of pending) {
        retried += 1;
        const result = await collectOne(slug, wave + 1);
        if (result.outcome === "ok" || result.outcome === "empty") {
          healed += 1;
          runLog(`--- ${slug} healed ${result.outcome}`);
        } else {
          stillDown.push(slug);
        }
      }
      // Only 429s ride the escalation; every other failure is decided.
      pending = stillDown.filter((slug) => is429(results.get(slug)));
    }
  }
  // Emitted whenever any 429 occurred — including --catchup 0, where the
  // window is diagnosed but never retried.
  if (window429.slugs.size > 0) {
      const healedByAttempt = {};
      for (const slug of window429.slugs) {
        const result = results.get(slug);
        if (result && (result.outcome === "ok" || result.outcome === "empty")) {
          healedByAttempt[result.attempt] = (healedByAttempt[result.attempt] ?? 0) + 1;
        }
      }
      const still429 = [...window429.slugs].filter((slug) => {
        const result = results.get(slug);
        return result && result.outcome !== "ok" && result.outcome !== "empty" && is429(result);
      }).length;
      health({
        phase: "429-window",
        stamp,
        at: new Date(Date.now()).toISOString(),
        runId,
        slugsHit: window429.slugs.size,
        firstAt: window429.firstAt,
        lastAt: window429.lastAt,
        healedByAttempt,
        still429,
        catchup429Max: opts.catchup429Max,
      });
    }

  // Import each finished snapshot into the combined v2 archive. Timeout and
  // crash runs are skipped: their --force write never completed, so the file
  // could be the previous run's stale snapshot (or a torn write). ok/empty
  // outcomes promise a completed write; a missing file then surfaces here as
  // an import failure instead of a silent skip.
  let appended = 0;
  let importFailed = 0;
  for (const slug of window) {
    const result = results.get(slug);
    if (!result || (result.outcome !== "ok" && result.outcome !== "empty")) continue;
    const outFile = join(opts.archiveDir, `${slug}.jsonl`);
    try {
      const slugAppended = await opts.importSlug(slug, outFile, opts.combinedArchive);
      appended += slugAppended;
      health({ phase: "import", stamp, at: new Date(Date.now()).toISOString(), runId, slug, appended: slugAppended, error: null });
    } catch (error) {
      importFailed += 1;
      health({ phase: "import", stamp, at: new Date(Date.now()).toISOString(), runId, slug, appended: 0, error: String(error.message ?? error) });
      runLog(`--- ${slug} import-failed ${String(error.message ?? error)}`);
    }
  }

  const tallies = { ok: 0, empty: 0, failed: 0, timeout: 0 };
  let observations = 0;
  for (const result of results.values()) {
    tallies[result.outcome] += 1;
    if (typeof result.observations === "number") observations += result.observations;
  }
  const attempted = window.length;
  const okFraction = attempted === 0 ? 1 : tallies.ok / attempted;
  // Import failures fail the night too: ok/empty promised a completed
  // snapshot write, so a rejected import means collected data is missing
  // from the combined archive even though every collect exited green.
  const healthy = okFraction >= opts.minOkFraction && importFailed === 0;

  const priorSummaries = existsSync(opts.healthLog)
    ? readFileSync(opts.healthLog, "utf8").split("\n")
    : [];
  // prior + (healthy ? 1 : 0) returned the PRIOR streak on unhealthy runs;
  // force 0 so the summary field matches the true post-append count (the
  // next run's streakFromSummaries breaks at this unhealthy line anyway).
  const streak = healthy
    ? streakFromSummaries([...priorSummaries], runId.slice(0, 10)) + 1
    : 0;

  const summary = {
    phase: "summary",
    stamp,
    at: new Date(Date.now()).toISOString(),
    runId,
    rotation,
    rosterSize: roster.length,
    attempted,
    ...tallies,
    observations,
    appended,
    importFailed,
    retried,
    healed,
    okFraction: Math.round(okFraction * 1000) / 1000,
    minOkFraction: opts.minOkFraction,
    healthy,
    streak,
    batchFrom: from,
    batchTo: nextCursor,
    seconds: (Date.now() - startedAt) / 1000,
  };
  health(summary);
  if (rotation) writeFileSync(opts.stateFile, `${nextCursor}\n`);
  runLog(`=== retailers-nightly done overall=${healthy ? 0 : 1} streak=${streak}/3 ok=${tallies.ok}/${attempted} appended=${appended} importFailed=${importFailed} ===`);

  return summary;
}

/** Default seams: spawn the real collect.js; import through the repository. */
function defaultCollectSlug(retailersDir, timeoutS) {
  return (slug, { outFile, args }) =>
    new Promise((resolveSpawn) => {
      const child = spawn(
        process.execPath,
        [join(retailersDir, slug, "collect.js"), ...args],
        { cwd: REPO_ROOT },
      );
      let stdout = "";
      let timedOut = false;
      let settled = false;
      const finish = (exitCode, error = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(killer);
        resolveSpawn({ exitCode, stdout: stdout.slice(-256 * 1024), timedOut, error });
      };
      const killer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 15_000).unref();
        setTimeout(() => finish(null, `timeout after ${timeoutS}s`), 16_000).unref();
      }, timeoutS * 1000);
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stdout += chunk;
      });
      child.on("error", (error) => finish(null, error.message));
      child.on("close", (code) => finish(code));
    });
}

async function defaultImportSlug(slug, outFile, combinedArchive) {
  assertNotLiveArchive(combinedArchive);
  const text = readFileSync(outFile, "utf8");
  const observations = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    observations.push(parseObservation(JSON.parse(trimmed)));
  }
  if (observations.length === 0) return 0;
  const repository = new JsonlObservationRepository(combinedArchive);
  return repository.append(observations);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.slugs) opts.slugsOverride = opts.slugs;

  const roster = opts.slugsOverride ?? listRoster(opts.retailersDir);
  const rotation = !opts.slugsOverride;
  const cursor = readCursor(opts.stateFile);
  const { from, window } = rotation
    ? planBatch(roster, cursor, opts.batch)
    : { from: null, window: roster };

  if (opts.dryRun) {
    console.log(JSON.stringify({ runId: runIdFor(new Date()), rotation, from, rosterSize: roster.length, window }, null, 2));
    return 0;
  }

  const summary = await runRetailersNightly({
    ...opts,
    collectSlug: defaultCollectSlug(opts.retailersDir, opts.timeoutS),
    importSlug: defaultImportSlug,
  });
  console.log(JSON.stringify(summary));
  return summary.healthy ? 0 : 1;
}

// CLI entry point only — importing the module (tests) must not execute.
if (process.argv[1] && process.argv[1].endsWith("retailers-nightly.js")) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
