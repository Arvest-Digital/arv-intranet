---
id: T10
title: "Serve the gesture outcome table with ripple per view scale: GET /scheduling/allocations/{id}/gesture-outcomes?kind=move|end&scale=week|day|quarter"
layer: "ports"
deps: ["T08", "T02"]
acs: ["AC-09", "AC-10", "AC-06", "AC-08"]
files_hint: ["modules/scheduling/src/application/gesture-outcomes.ts", "modules/scheduling/src/domain/gesture-outcomes.ts", "modules/scheduling/src/http/routes.ts", "modules/scheduling/src/http/presenter.ts", "apps/api/test/integration/scheduling/"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "todo"
---

# T10 — Serve the gesture outcome table with ripple per view scale: GET /scheduling/allocations/{id}/gesture-outcomes?kind=move|end&scale=week|day|quarter

> Backend core · layer `ports` · estimate M · blocked by T08, T02 · ACs AC-09, AC-10, AC-06, AC-08

## Why

BRIEF D-12–D-14, D-16; ADR-0003 of this feature. The preview must show what moves within 300 ms per step, which needs a precomputed table rather than a request per step.

## What

For `kind=move` every reachable start in the window at the scale's step; for `kind=end` every reachable estimate. Each step: new start/end/estimate, the shifted neighbours with their new spans, `touchesPast`, overflow flags; refusals (closed project at start, permission). Redaction as the board (no leave types for unentitled viewers). Replace `application/gesture-outcomes.ts` and domain `gesture-outcomes.ts`.

Files: `modules/scheduling/src/application/gesture-outcomes.ts`, `modules/scheduling/src/domain/gesture-outcomes.ts`, `modules/scheduling/src/http/routes.ts`, `modules/scheduling/src/http/presenter.ts`, `apps/api/test/integration/scheduling/`

## Definition of Done

- [ ] Integration tests return tables for the three scales (week: working days, day: hours, quarter: 15 min) with shifted neighbours on a fixture of A → B → gap → C, touchesPast set for steps before today, 403/404 for viewers/unknown ids, and the table for a 4-week window computed in ≤ 150 ms locally.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
- [ ] `pnpm test:integration` passes

## Notes

Superseded tests of the old outcome table are deleted, not adapted.
