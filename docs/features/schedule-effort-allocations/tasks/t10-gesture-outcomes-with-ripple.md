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
status: "done"
---

# T10 — Serve the gesture outcome table with ripple per view scale: GET /scheduling/allocations/{id}/gesture-outcomes?kind=move|end&scale=week|day|quarter

> Backend core · layer `ports` · estimate M · blocked by T08, T02 · ACs AC-09, AC-10, AC-06, AC-08

## Why

BRIEF D-12–D-14, D-16; ADR-0003 of this feature. The preview must show what moves within 300 ms per step, which needs a precomputed table rather than a request per step.

## What

For `kind=move` every reachable start in the window at the scale's step; for `kind=end` every reachable estimate. Each step: new start/end/estimate, the shifted neighbours with their new spans, `touchesPast`, overflow flags; refusals (closed project at start, permission). Redaction as the board (no leave types for unentitled viewers). Replace `application/gesture-outcomes.ts` and domain `gesture-outcomes.ts`.

Files: `modules/scheduling/src/application/gesture-outcomes.ts`, `modules/scheduling/src/domain/gesture-outcomes.ts`, `modules/scheduling/src/http/routes.ts`, `modules/scheduling/src/http/presenter.ts`, `apps/api/test/integration/scheduling/`

## Definition of Done

- [x] Integration tests return tables for the three scales (week: working days, day: hours, quarter: 15 min) with shifted neighbours on a fixture of A → B → gap → C, touchesPast set for steps before today, 403/404 for viewers/unknown ids, and the table for a 4-week window computed in ≤ 150 ms locally.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
- [x] `pnpm test:integration` passes

## Notes

Superseded tests of the old outcome table are deleted, not adapted.

Rulings taken in T10:
- Steps are of working time and anchored on the current position: `week` keeps the start's (or end's) minute of day on another working day; `day` / `quarter` add 60 / 15 working minutes. Drops are rounded down to the 15-minute grid, and positions that round together are listed once. `steps` numbers the listed positions from the current one, which is not listed.
- A move lists every start whose bar shows in the window (also starts before it); a resize every end inside the window, so on the one-day timeline an allocation ending at the day's end only shrinks.
- Each work step runs `changeWorkAllocation` on the queue read as the save reads it (`readQueue`, no lock); split parts a step would create carry `allocationId: null`.
- Leave steps by whole working days on every scale and runs the leave save plus its reflow; its `touchesPast` is the leave write's own. (At T10 the leave save asked no confirmation; on 2026-11-28 the owner ruled that leave past changes are confirmed too, see ADR-0003 «Drop».)

The step rules above were accepted by the owner on 2026-11-28 and are recorded in ADR-0003 «Steps per view».
- Window per scale: `week` the board's (1–12 weeks), `day` the week view's (1–4), `quarter` one day (`weeks` absent or 1).
- Budget: about 35 ms (move) / 70 ms (resize) for a 4-week hour table over a 40-allocation contiguous chain, run alone. The writes skip re-validation on construction (`writesOf`), which took most of the time.
- Until T15 the web gateway adapts the table to the island's stage 2 shape (`week` scale, no ripple shown; `start-edge` answers 400). The old `GestureOutcomeTable` schemas stay in `@arv/contracts` for it.
