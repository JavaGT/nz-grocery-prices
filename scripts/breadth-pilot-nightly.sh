#!/bin/sh
#
# Nightly breadth-pilot run: one full-catalogue crawl per pilot context for
# each retailer into separate pilot archives, then an append-only health line.
#
# Designed for launchd (StartCalendarInterval) — all paths absolute, no
# reliance on shell profiles. Safe to re-run: unchanged prices dedupe in
# each archive. Continuation-page manifests resume across runs where
# supported; the Warehouse walker starts fresh each run (a completed
# offset manifest must not silently stall the lane). The min-products
# floor is per-lane (#275): woolworths and warehouse enforce it every
# night; the Foodstuffs pair binds it only on discovery nights and judges
# other nights per-node (any page failure, error, or a seeded night with
# zero unique products fails); FreshChoice waives it on a pure skip night
# (skippedDiscovery > 0 && seededDiscovery === 0).
#
# Lanes run in PARALLEL across distinct retailer hosts (BREADTH-9): each
# lane writes its own archive under its own lock and paces its own host,
# so overlap adds no per-host load and the night ends at the slowest lane
# instead of the sum of all lanes. Exception: paknsave + newworld share one
# Foodstuffs mobile API host with tarpit history, so that pair stays serial
# inside its lane with the inter-banner cooldown.
#
# Logs: data/logs/nz-grocery-breadth.log (run log), .error.log (collector
# stderr), nz-grocery-breadth.health.jsonl (machine-parsed health lines),
# plus the LaunchAgent's own stdout/stderr (nz-grocery-breadth.agent.*.log,
# installed by ops/install-breadth-agent.sh). Lanes interleave
# in the human-readable run log; the machine-parsed health log stays one
# JSON object per line (small single appends). An unhealthy lane also gets
# its full summary JSON appended to the run log for forensics — the health
# line deliberately caps warnings to stay one line.
#
# After the collection gate, the script publishes data/prices-breadth.db
# from the live lane files (see scripts/lib/publish-breadth-projection.js).
# That step logs its own line and does not change this script's exit code.
# The projection health line has no `exit=` token: breadth-pilot-gate.js
# treats `<stamp> <token> exit=<n>` as a retailer verdict and marks a night
# unhealthy when the retailer count is not exactly five.

set -u

REPO_ROOT="${BREADTH_REPO_ROOT:-/Users/server/Development/nz-grocery-prices}"
NODE="${BREADTH_NODE:-/opt/homebrew/bin/node}"
LOG_DIR="${BREADTH_LOG_DIR:-$REPO_ROOT/data/logs}"
mkdir -p "$LOG_DIR"
HEALTH_LOG="${BREADTH_HEALTH_LOG:-$LOG_DIR/nz-grocery-breadth.health.jsonl}"
RUN_LOG="${BREADTH_RUN_LOG:-$LOG_DIR/nz-grocery-breadth.log}"
ERROR_LOG="${BREADTH_ERROR_LOG:-$LOG_DIR/nz-grocery-breadth.error.log}"
COOLDOWN_S="${BREADTH_COOLDOWN_S:-120}"
# BREADTH-14 trial (7 nights from 2026-09-05): 3000ms vs the script's 5000ms
# default. Watch circuit-breaker/incompleteCoverage health lines; revert by
# setting BREADTH_FS_DELAY_MS=5000 if the shared host tarpits.
FS_DELAY_MS="${BREADTH_FS_DELAY_MS:-3000}"
# Catch-up retry (BREADTH-17): a Foodstuffs banner that loses its bootstrap
# to a transient 500 stretch aborts pre-seed (Sep 5/7/9/11), and on a
# discovery night that leaves a 3-day-stale archive. The collector's own
# 5x30s bootstrap rounds did not outlast the observed stretches, so the
# runner re-runs each still-unhealthy FS banner ONCE after this cool-down.
# CATCHUP_DELAY_S must outlast a stretch, not a blip — 300s default; 0
# disables the wait (tests). Set BREADTH_FS_CATCHUP=0 to disable retries.
CATCHUP="${BREADTH_FS_CATCHUP:-1}"
CATCHUP_DELAY_S="${BREADTH_FS_CATCHUP_DELAY_S:-300}"
LOG_STAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "=== breadth-pilot start ${LOG_STAMP} ===" >> "$RUN_LOG"

summary_line() {
  # Extract the fields that matter from a collector's summary JSON.
  "$NODE" -e '
    let raw = "";
    process.stdin.on("data", (chunk) => { raw += chunk; });
    process.stdin.on("end", () => {
      try {
        const start = raw.indexOf("{");
        const summary = JSON.parse(raw.slice(start));
        const store = summary.stores?.[0] ?? {};
        console.log(
          JSON.stringify({
            healthy: summary.healthy,
            uniqueProducts: store.uniqueProducts ?? summary.uniqueProducts ?? null,
            pagesFetched: store.pagesFetched ?? summary.pagesFetched ?? null,
            httpRequestsAdmitted: summary.httpRequestsAdmitted ?? null,
            requestsMade: summary.requestsMade ?? null,
            observationsRecorded: summary.observationsRecorded ?? null,
            incompleteCoverage: store.incompleteCoverage ?? summary.incompleteCoverage ?? false,
            error: store.error ?? null,
            budgetExhausted: store.budgetExhausted ?? false,
            seededDiscovery: store.seededDiscovery ?? null,
            skippedDiscovery: store.skippedDiscovery ?? null,
            treeNodes: store.treeNodes ?? null,
            warnings: (store.warnings ?? [])
              .slice(0, 2)
              .map((w) => String(w).slice(0, 140)),
          })
        );
      } catch {
        // Collectors crash without a summary on transient network failures;
        // surface the TAIL of stdout/stderr context passed before the JSON
        // attempt instead of an opaque unparseable marker.
        console.log(JSON.stringify({
          healthy: false,
          error: "no summary",
          detail: raw.trim().split("\n").filter(Boolean).slice(-2).join(" | ").slice(0, 300),
        }));
      }
    });
  '
}

overall=0

run_collector() {
  label="$1"
  file="$2"
  script="$3"
  shift 3

  echo "--- $label $(date -u +%H:%M:%SZ)" >> "$RUN_LOG"
  output="$("$NODE" "$REPO_ROOT/scripts/$script" "$@" --file "$file" 2>>"$ERROR_LOG")"
  code=$?

  result="$(printf '%s' "$output" | summary_line)"
  echo "${LOG_STAMP} ${label} exit=${code} ${result}" >> "$HEALTH_LOG"

  # Forensics: an unhealthy lane's full summary (all warnings, incomplete
  # nodes, discovery counts) goes to the human-readable run log — the health
  # line caps warnings to stay machine-parseable on one line.
  case "$result" in
    *'"healthy":false'*)
      {
        echo "---- $label full summary ${LOG_STAMP} ----"
        printf '%s' "$output" | "$NODE" -e '
          let raw = "";
          process.stdin.on("data", (chunk) => { raw += chunk; });
          process.stdin.on("end", () => {
            const start = raw.indexOf("{");
            try {
              const summary = JSON.parse(raw.slice(start));
              console.log(JSON.stringify(summary, null, 1).slice(0, 8000));
            } catch {
              console.log(raw.trim().slice(-2000));
            }
          });
        '
      } >> "$RUN_LOG" 2>/dev/null || true
      ;;
  esac

  if [ "$code" -ne 0 ]; then
    echo "breadth pilot: $label exited $code" >&2
  fi
  return "$code"
}

# One background lane per distinct retailer host. Each collector paces its
# own host, so overlapping lanes never raises any host's request rate, and
# the night ends at the slowest lane instead of the sum of all lanes.
# Exception: paknsave + newworld share one Foodstuffs mobile API host with
# tarpit history, so that pair stays serial inside one lane with the
# inter-banner cooldown between them.

run_foodstuffs_lane() {
  lane=0
  run_collector paknsave "$REPO_ROOT/data/breadth-pilot.jsonl" \
    foodstuffs-mobile-breadth.js --retailer paknsave --delay-ms "$FS_DELAY_MS" || lane=1
  sleep "$COOLDOWN_S"
  run_collector newworld "$REPO_ROOT/data/breadth-pilot-nw.jsonl" \
    foodstuffs-mobile-breadth.js --retailer newworld --delay-ms "$FS_DELAY_MS" || lane=1
  return "$lane"
}

run_foodstuffs_lane & foodstuffs_lane=$!
run_collector freshchoice "$REPO_ROOT/data/breadth-pilot-fc.jsonl" \
  freshchoice-breadth.js --delay-ms 3000 --budget 1200 & freshchoice_lane=$!
run_collector warehouse "$REPO_ROOT/data/breadth-pilot-tw.jsonl" \
  warehouse-breadth.js --delay-ms 3000 --budget 400 & warehouse_lane=$!
run_collector woolworths "$REPO_ROOT/data/breadth-pilot-ww.jsonl" \
  woolworths-breadth.js --delay-ms 3000 --size 120 --budget 400 & woolworths_lane=$!

wait "$foodstuffs_lane" || overall=1
wait "$freshchoice_lane" || overall=1
wait "$warehouse_lane" || overall=1
wait "$woolworths_lane" || overall=1

# banner_healthy <retailer>: 0 when the retailer's LAST health line for this
# run (same LOG_STAMP) is exit=0 with healthy:true. The two tokens are
# matched independently (#261): summary_line's key order is a reducer
# implementation detail, not a contract the gate may lean on — the test
# fake deliberately emits healthy last.
banner_healthy() {
  last="$(grep "^${LOG_STAMP} $1 " "$HEALTH_LOG" 2>/dev/null | tail -1)"
  case "$last" in
    *" exit=0 "*)
      case "$last" in
        *'"healthy":true'*) return 0 ;;
      esac
      ;;
  esac
  return 1
}

# Catch-up retry for bootstrap-aborted Foodstuffs banners (BREADTH-17/#33).
# Only unhealthy FS banners are retried, once each, serially (shared host);
# retry health lines share the run stamp and breadth-pilot-gate.js takes the
# last line per retailer, so a healed retry counts as a healthy night.
if [ "$overall" -ne 0 ] && [ "$CATCHUP" = "1" ]; then
  retry_banners=""
  for retailer in paknsave newworld; do
    banner_healthy "$retailer" || retry_banners="$retry_banners $retailer"
  done
  if [ -n "$retry_banners" ]; then
    echo "=== breadth-pilot catch-up: retrying:${retry_banners} after ${CATCHUP_DELAY_S}s cooldown ===" \
      >> "$RUN_LOG"
    sleep "$CATCHUP_DELAY_S"
    first=1
    for retailer in $retry_banners; do
      [ "$first" = "1" ] || sleep "$COOLDOWN_S"
      first=0
      case "$retailer" in
        paknsave)
          run_collector paknsave "$REPO_ROOT/data/breadth-pilot.jsonl" \
            foodstuffs-mobile-breadth.js --retailer paknsave --delay-ms "$FS_DELAY_MS" || true ;;
        newworld)
          run_collector newworld "$REPO_ROOT/data/breadth-pilot-nw.jsonl" \
            foodstuffs-mobile-breadth.js --retailer newworld --delay-ms "$FS_DELAY_MS" || true ;;
      esac
    done
    # Only the FS banners' verdicts change; other lanes keep the exit codes
    # from the waits above, so recompute overall from their tonight-lines.
    overall=0
    for retailer in paknsave newworld freshchoice warehouse woolworths; do
      banner_healthy "$retailer" || overall=1
    done
  fi
fi

# Record the running streak of consecutive healthy nights (gate: 3) in the
# run log — the health log stays strictly machine-parseable.
"$NODE" "$REPO_ROOT/scripts/breadth-pilot-gate.js" \
  --health-log "$HEALTH_LOG" \
  >> "$RUN_LOG" 2>/dev/null \
  || true

# Projection publish (#237). Collection exit stays `overall`. The helper
# unions the five live lane files, builds to a staging DB, and withholds
# the rename when the new build has 0 deal_signals and the serving DB has
# some. A missing serving DB still publishes. Failure here is a log line,
# not a collection failure.
publish_projection() {
  echo "--- projection-publish $(date -u +%H:%M:%SZ)" >> "$RUN_LOG"
  result="$("$NODE" "$REPO_ROOT/scripts/lib/publish-breadth-projection.js" \
    --repo-root "$REPO_ROOT" \
    --output "$REPO_ROOT/data/prices-breadth.db" \
    2>>"$ERROR_LOG")" || true
  case "$result" in
    '{'*) ;;
    *) result='{"phase":"projection","published":false,"reason":"publish-step-failed"}' ;;
  esac
  # No `exit=` token — the collection gate must ignore this line.
  echo "${LOG_STAMP} projection ${result}" >> "$HEALTH_LOG"
  echo "=== projection-publish ${result} ===" >> "$RUN_LOG"
  case "$result" in
    *'"published":false'*)
      echo "=== PROJECTION UNPUBLISHED ${result} ===" >> "$RUN_LOG"
      ;;
  esac
}
publish_projection || true

echo "=== breadth-pilot done overall=$overall ===" >> "$RUN_LOG"
exit "$overall"
