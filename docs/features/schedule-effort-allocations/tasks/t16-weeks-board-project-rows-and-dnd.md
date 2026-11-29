---
id: T16
title: "Rebuild the weeks board as person summary + project rows + leave row with bars across weeks, and wire drag/resize at a working-day step"
layer: "ui"
deps: ["T12", "T15"]
acs: ["AC-14", "AC-09", "AC-10", "AC-08", "AC-21"]
files_hint: ["apps/web/app/features/scheduling/components/board-grid.tsx", "apps/web/app/features/scheduling/components/board-cell.tsx", "apps/web/app/features/scheduling/components/allocation-popover.tsx", "apps/web/app/features/scheduling/board.ts", "apps/web/app/features/scheduling/board.test.ts", "apps/web/app/features/scheduling/components/board.test.tsx", "apps/web/app/features/scheduling/routes/board.tsx"]
owner: "TBD lead"
estimate: "L"
stage: "S2"
status: "todo"
---

# T16 — Rebuild the weeks board as person summary + project rows + leave row with bars across weeks, and wire drag/resize at a working-day step

> UI · layer `ui` · estimate L · blocked by T12, T15 · ACs AC-14, AC-09, AC-10, AC-08, AC-21

## Why

BRIEF D-12, D-13, D-15; findings R-3, R-8.

## What

`board-grid.tsx`: per person a summary row (week cells: allocated/capacity, states as today), then one row per project with bars spanning their laid-out weeks (fractional position by working days), then the leave row. Bars use the T15 layer with a working-day scale. Needs-attention overflow shown on the bar. Popover shows title, start, end, estimate.

Files: `apps/web/app/features/scheduling/components/board-grid.tsx`, `apps/web/app/features/scheduling/components/board-cell.tsx`, `apps/web/app/features/scheduling/components/allocation-popover.tsx`, `apps/web/app/features/scheduling/board.ts`, `apps/web/app/features/scheduling/board.test.ts`, `apps/web/app/features/scheduling/components/board.test.tsx`, `apps/web/app/features/scheduling/routes/board.tsx`

## Definition of Done

- [ ] Component tests render a person with two projects as two project rows plus a leave row (AC-14), a bar spanning Wed–Tue of the next week, drag moving by working days and resize changing the estimate through the layer (AC-09/AC-10), overflow marked (AC-08), and redacted leave for an unentitled viewer (AC-21).
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Keep the summary row's existing a11y states (text + icon, not colour only).

- Owner ruling 2026-11-29: ended bars become draggable when this view plugs into the shared layer (T15 still disables them). A drop that touches the past goes through the past-change confirmation like any other step.
