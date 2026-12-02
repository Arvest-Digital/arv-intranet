---
id: T17
title: "Day view (week): replace lane packing with project rows, drag/resize at an hour step, select days to create with start + estimate"
layer: "ui"
deps: ["T12", "T15"]
acs: ["AC-14", "AC-09", "AC-10", "AC-13"]
files_hint: ["apps/web/app/features/scheduling/components/day-grid.tsx", "apps/web/app/features/scheduling/components/day-bar.tsx", "apps/web/app/features/scheduling/components/day-selection.tsx", "apps/web/app/features/scheduling/day-view.ts", "apps/web/app/features/scheduling/day-view.test.ts", "apps/web/app/features/scheduling/components/day-grid.test.tsx", "apps/web/app/features/scheduling/components/day-selection.test.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "done"
---

# T17 — Day view (week): replace lane packing with project rows, drag/resize at an hour step, select days to create with start + estimate

> UI · layer `ui` · estimate M · blocked by T12, T15 · ACs AC-14, AC-09, AC-10, AC-13

## Why

BRIEF D-13, D-15, default «Create from the day view»; finding R-7.

## What

Remove `lanesOf` packing; rows per project as T12 returns them. Bars sit inside day cells at hour precision (a cell = the person's working hours). T15 layer with an hour scale. `day-selection.tsx`: start = first selected day's working-day start, estimate = working hours of the selection (from the read's day capacity).

Files: `apps/web/app/features/scheduling/components/day-grid.tsx`, `apps/web/app/features/scheduling/components/day-bar.tsx`, `apps/web/app/features/scheduling/components/day-selection.tsx`, `apps/web/app/features/scheduling/day-view.ts`, `apps/web/app/features/scheduling/day-view.test.ts`, `apps/web/app/features/scheduling/components/day-grid.test.tsx`, `apps/web/app/features/scheduling/components/day-selection.test.tsx`

## Definition of Done

- [x] Component tests show two projects on different days in two rows (AC-14), a bar ending at 14:00 drawn to that hour, drag by hour and resize changing the estimate (AC-09/AC-10), and selecting Tue–Thu opening the dialog with start Tue 09:00 and estimate 24 h for an 8 h day (AC-13).
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

lanesOf and its tests are deleted.

- Owner ruling 2026-11-29: ended bars become draggable when this view plugs into the shared layer (T15 still disables them). A drop that touches the past goes through the past-change confirmation like any other step.
- Owner ruling 2026-11-29: switch the day view from the working-day step (`week` scale, kept by T15) to the hour step (`day` scale) here, and keep the 300 ms preview perf test green.

### As implemented (T17)

- **Read (owner decision, 2026-12-02).** The day-view read had no working-day start, so «a cell = the working hours» and «start at the working-day start» could not be built. `DayViewPersonRow` gained `workingDayStartMinute: MinuteOfDay | null` (row only, not `DayCell`, which the timeline shares). It is null when no day of the window has working hours the viewer may see, the same days the timeline sends `workingHours: null`. Covered by contracts, the effort openapi delta, the day-view use case and presenter (own day view too), an integration test and the redaction matrix. This feature has no api-sync-report; the delta was checked by hand.
- **Rows.** The gateway decodes `getDayView` as `DayViewByPerson` with no bridge. Per person: the summary row of day cells (where days are selected), one row per project and the leave row, always expanded. `lanesOf`, `lanePieces`, `barsOf` and their tests are deleted. Bars that share time on one project row (only old date-range rows) stack via `dayLanes`. The by-project grouping (T19) still regroups the flat list with `dayViewFromPersonRows` in the route.
- **Geometry.** `dayPosition` places an instant inside its day cell, where the cell is that day's working hours (start + capacity). A day without working hours (weekend, holiday, incomplete record) spreads the whole day over its cell. Bars are positioned by fractional days.
- **Gestures.** The grid's `GestureScope` uses `dayColumnsScale` at the `day` scale (step and window of the outcome table). Each person's bars get their own `workingHoursScale` through `GestureBar`'s new optional `scale` prop, so the pointer is read against that person's working hours. Ended bars drag too; a drop into the past opens `PastChangeView`. A pointer cannot aim at positions before the window (the drag stops at its edge, ADR-0003); the keyboard reaches them.
- **Bars.** Work bars read «Title/Project Nh estimate, Mon 16 Nov 09:00 – Tue 17 Nov 14:00» (the weeks board's `barDescription`). For editors a bar that has not ended still opens «Edit allocation»; others get the details popover.
- **Create (AC-13).** `selectionTerms`: start = the row's `workingDayStartMinute`, estimate = the capacity of the selected days that are working (not non-working, needs-attention or away). `DayRange` gained optional `startsAtMinute` / `estimateMinutes`, and the route passes them to the dialog. Leave selections are unchanged.
- **e2e.** `day-view.spec` (bar names, AC-13 form values), `gestures.spec` (bar names, hour spans, keyboard steps of one hour) and `gestures-perf.spec` (hour-step expectations; person rows only) follow. Three day-view failures remain from before (overbooking confirm, details text, own day view) for T22.
