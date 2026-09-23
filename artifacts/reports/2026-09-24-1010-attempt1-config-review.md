# Config-review fold note — 2026-09-24-1010 attempt 1

Packet C (native child) FAILED ~15 min in: native provider rate limit [1302] "Rate limit reached for requests" (provider-failure; one dispatch, no retry per policy; same failure class as the 09-23 wave's packet). Folded into coordinator work within the remaining budget:

## Applied (evidence-backed, committed this wave)
1. F-NZ-1 (from packet B): breadth-pilot-gate.js:12 header comment still said "A 'night' is the NZST calendar date" — contradicts #113's per-stamp NZST-or-NZDT derivation. Comment fixed in the receipts commit.
2. AGENTS.md dated lesson (2026-09-24): health streaks counted from log lines must be date-anchored — a run dying before its summary line leaves a hole, not an unhealthy line (#137/#138); "no summary line for a run" is a failure signal. Encodes the wave's root finding so future agents check rotation summary presence during health verification.

## Not applied (owner-gated / deferred)
- Session-transcript mining: owner-gated per 09-23 precedent (carried since 09-15) — skipped again.
- Ticket-aging process rule (quick-scan backlog #109-#116 open since 09-16): observed but NOT edited — needs an owner decision on whether waves should claim oldest clean-file fix tickets; noted here instead of unilaterally changing wave contracts.
- Seat-registry drift (luna dead 2nd consecutive wave) and #100 route-policy staleness: already tracked; no doc change beyond what receipts record.

## Friction log (for the next config pass)
- Foreign-WIP lane now blocks #133 + #144 across 6 consecutive waves; every wave re-derives the same "re-check the lane first" step.
- Collection-health verification had no written step for "rotation summary line must exist" — the #137 gap was initially invisible behind the breadth gate's healthy streak. Covered by the new AGENTS.md lesson.
