---
id: T19
title: "Projects view: same bars and gestures on the board grouped by project (weeks and week zoom)"
layer: "ui"
deps: ["T16", "T17"]
acs: ["AC-09", "AC-10", "AC-21"]
files_hint: ["apps/web/app/features/scheduling/components/board-by-project.tsx", "apps/web/app/features/scheduling/components/day-grid.tsx", "apps/web/app/features/scheduling/components/board.test.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "done"
---

# T19 — Projects view: same bars and gestures on the board grouped by project (weeks and week zoom)

> UI · layer `ui` · estimate M · blocked by T16, T17 · ACs AC-09, AC-10, AC-21

## Why

BRIEF D-12: drag-and-drop on every view, including the project grouping.

## What

`board-by-project.tsx` and the day-view project grouping render bars with the T15 layer (same scales as their zoom). Rows: project → person; a person's bars on that project share their row. Leave stays under the redacted «away» group with its own whole-day gestures.

Files: `apps/web/app/features/scheduling/components/board-by-project.tsx`, `apps/web/app/features/scheduling/components/day-grid.tsx`, `apps/web/app/features/scheduling/components/board.test.tsx`

## Definition of Done

- [x] Component tests show drag and resize on the project grouping in weeks and week zoom saving through the same action, and the «away» group redacted for unentitled viewers (AC-21).
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

### As implemented (T19)

- **Read.** Both groupings read the person rows as they come. `groupByProject(rows)` in `board.ts` regroups `BoardPersonRow` or `DayViewPersonRow`: work projects by type, then name, then leave. Each group holds one row per person with their `bars` on it, or their `leave`. Leave the viewer may not name (`project: null`) goes into one «Away» group with no type (AC-21, AC-29). Totals: `projectWeekTotals` sums the bars' `minutesPerWeek`, and a leave group sums the cells' `leaveDays`. `projectDayTotals` sums the pieces laid out on each day, and a leave group counts the people away. The bridges are deleted: `boardFromPersonRows`, `dayViewFromPersonRows`, `timelineFromPersonRows`, and `myTimelineFromPersonRows`, which nothing used after T18. So are the flat-list `groupDaysByProject`, `minutesPerDay` and `DayFigure`. `person-rows.ts` keeps only `barAllocation` / `leaveAllocation` / `flatAllocations`, which the details popover, the form and the 1-week detail cell still take.
- **Weeks (`board-by-project.tsx`).** Each project has a header with its weekly totals. Under it, one row per person reuses `BarRows` / `WorkBar` / `LeaveBlock` from `board-grid.tsx`, so bars are placed by day and the needs-attention outline is the same. `BoardTable` always builds the `week`-scale `dayColumnsScale` (its `gestures` prop is gone), so both groupings drag at the working-day step.
- **Week zoom (`day-grid.tsx`).** Each project has a header with its daily totals. Under it, one row per person uses `DayWorkBar` / `DayLeaveBar` with the person's own `workingHoursScale` (hour step, as T17). `DayBarRows` gained an optional `dayCell`, so these rows keep a real cell per day with its selection button. The bars lie in a layer over the cells, above the buttons. The first lane is 56 px tall: the bars sit at the top and leave a 24 px strip to select days in (axe `target-size`, WCAG 2.5.8). A selection prefills the project, and now also the first day's working-day start and the days' working hours (AC-13). That matches the person's own row.
- **Changed from the old by-project grid.** The per-week cells with «hours on the project beside the whole-week state», the «Away · 2d» chips and the per-day figure with the «booked twice» mark are gone from the project grouping. The bars replace them. The person's load and states stay on the by-people summary rows.
- **Tests.** The weeks-board gesture tests (`board.test.tsx`) and the week-view hour-step tests (`day-grid.test.tsx`) run with `describe.each` on both groupings. Each covers move, right-edge resize, leave by whole days (weeks), and an ended bar whose drop into the past asks to confirm. All save through the same `PATHS.allocations` action. There are new component tests for project → person rows, bar placement, and the redacted «Away» group on both zooms. Unit tests cover `groupByProject`, `projectWeekTotals` and `projectDayTotals`.
- **e2e.** No spec changed. The by-project axe audit in `day-view.spec` passes after the 24 px strip. Four failures in `board` / `day-view` predate T19 and are left for T22: overbooking confirms (2), the old details text and the own day view's «8h/day».
