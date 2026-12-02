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
status: "done"
---

# T16 — Rebuild the weeks board as person summary + project rows + leave row with bars across weeks, and wire drag/resize at a working-day step

> UI · layer `ui` · estimate L · blocked by T12, T15 · ACs AC-14, AC-09, AC-10, AC-08, AC-21

## Why

BRIEF D-12, D-13, D-15; findings R-3, R-8.

## What

`board-grid.tsx`: per person a summary row (week cells: allocated/capacity, states as today), then one row per project with bars spanning their laid-out weeks (fractional position by working days), then the leave row. Bars use the T15 layer with a working-day scale. Needs-attention overflow shown on the bar. Popover shows title, start, end, estimate.

Files: `apps/web/app/features/scheduling/components/board-grid.tsx`, `apps/web/app/features/scheduling/components/board-cell.tsx`, `apps/web/app/features/scheduling/components/allocation-popover.tsx`, `apps/web/app/features/scheduling/board.ts`, `apps/web/app/features/scheduling/board.test.ts`, `apps/web/app/features/scheduling/components/board.test.tsx`, `apps/web/app/features/scheduling/routes/board.tsx`

## Definition of Done

- [x] Component tests render a person with two projects as two project rows plus a leave row (AC-14), a bar spanning Wed–Tue of the next week, drag moving by working days and resize changing the estimate through the layer (AC-09/AC-10), overflow marked (AC-08), and redacted leave for an unentitled viewer (AC-21).
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Keep the summary row's existing a11y states (text + icon, not colour only).

- Owner ruling 2026-11-29: ended bars become draggable when this view plugs into the shared layer (T15 still disables them). A drop that touches the past goes through the past-change confirmation like any other step.

### As implemented (T16)

- **Read.** The gateway decodes `getBoard` as `BoardByPerson` with no bridge. The by-project grouping (T19) still regroups the flat list: the route builds it with `boardFromPersonRows` in the view. `groupByTeam` takes any rows with `employee` and `cells`.
- **Rows.** Per person: the summary row (week cells with state text + icon, «New allocation» in current and future weeks, the 1-week zoom's detail cell), then one row per project and the leave row. The leave row is always shown, as on the own schedule (T20). The rows are always expanded (D-15), so the old per-person expand toggle is gone.
- **Geometry.** A week column holds seven calendar days. A bar runs from its start's day to its last working day (an end at midnight counts for the day before), clipped to the window, and is placed by whole days. A Wed–Tue bar covers 5/7 of one week and 2/7 of the next. This is the same geometry as `dayColumnsScale`, so the layer's `extent` matches what is drawn. Weekends take room in the column, and the step is still one working day (the outcome table only lists working days). Bars that share a day stack in lanes. Only old date-range rows can share a day.
- **Overflow (AC-08).** The bar is outlined dashed from its first piece with `needsAttention: true` to its end. It shows the `CalendarXIcon` and says «needs attention» in its name. A viewer who may not see the mark gets none of these (null pieces).
- **Gestures.** `BoardTable` takes `gestures` and builds a `dayColumnsScale` (`week` scale, window days, column = first week header width / 7) inside `GestureScope`. Work bars move and resize by the right edge (estimate). Leave moves by whole days. Ended bars drag too, and a drop that touches the past opens `PastChangeView`. The route now sets `gestures.report` on every zoom.
- **Details.** A press opens the details popover (also for editors). For work, the popover shows Title, Start, End and Estimate on every view, in place of Dates / Time. Leave keeps Dates.
- **Leave confirm.** Since T15, a leave drag into the past answers `confirm-past`, and the layer opens `PastChangeView` listing every write. The api's `affected` is non-empty and includes the leave itself, so the legacy empty confirm is gone.
