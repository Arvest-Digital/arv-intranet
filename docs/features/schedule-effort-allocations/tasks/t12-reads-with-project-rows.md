---
id: T12
title: "Serve board, day view, timeline and own schedule as person → project rows with allocation bars (start, end, estimate, title, needs attention)"
layer: "ports"
deps: ["T06", "T07"]
acs: ["AC-14", "AC-15", "AC-16", "AC-21", "AC-08"]
files_hint: ["modules/scheduling/src/application/board.ts", "modules/scheduling/src/application/day-view.ts", "modules/scheduling/src/application/timeline.ts", "modules/scheduling/src/application/my-schedule.ts", "modules/scheduling/src/http/presenter.ts", "modules/scheduling/src/http/day-view-presenter.ts", "apps/api/test/integration/scheduling/"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "todo"
---

# T12 — Serve board, day view, timeline and own schedule as person → project rows with allocation bars (start, end, estimate, title, needs attention)

> Backend core · layer `ports` · estimate M · blocked by T06, T07 · ACs AC-14, AC-15, AC-16, AC-21, AC-08

## Why

BRIEF D-15, findings R-7/R-8. Reads mostly reuse the per-day figures over stored segments; what changes is the grouping and the bar identity.

## What

Board (weeks), day view (week), timeline (day) and my-schedule reads return per person: summary figures, `projects[]` with their bars (only projects with allocations in the window), `leave` row; bars span the allocation's laid-out time within the window. Board-by-project keeps its grouping with the same bar shape. Extend the redaction matrix (titles follow allocation visibility; leave rows redacted as today).

Files: `modules/scheduling/src/application/board.ts`, `modules/scheduling/src/application/day-view.ts`, `modules/scheduling/src/application/timeline.ts`, `modules/scheduling/src/application/my-schedule.ts`, `modules/scheduling/src/http/presenter.ts`, `modules/scheduling/src/http/day-view-presenter.ts`, `apps/api/test/integration/scheduling/`

## Definition of Done

- [ ] Integration tests show a person with two projects on different days returned as two project rows (AC-14) on weeks, week and day, the own schedule with the same rows (AC-15), titles on bars (AC-16), overflow marked needs attention (AC-08), and the redaction matrix passing for every new field (AC-21).
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
- [ ] `pnpm test:integration` passes

## Notes

Day-view latency NFR (≤ 1500 ms p95, 100 people × 4 weeks) still applies; check the request log line.
