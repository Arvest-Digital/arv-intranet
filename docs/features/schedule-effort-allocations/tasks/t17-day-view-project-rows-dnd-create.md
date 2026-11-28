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
status: "todo"
---

# T17 — Day view (week): replace lane packing with project rows, drag/resize at an hour step, select days to create with start + estimate

> UI · layer `ui` · estimate M · blocked by T12, T15 · ACs AC-14, AC-09, AC-10, AC-13

## Why

BRIEF D-13, D-15, default «Create from the day view»; finding R-7.

## What

Remove `lanesOf` packing; rows per project as T12 returns them. Bars sit inside day cells at hour precision (a cell = the person's working hours). T15 layer with an hour scale. `day-selection.tsx`: start = first selected day's working-day start, estimate = working hours of the selection (from the read's day capacity).

Files: `apps/web/app/features/scheduling/components/day-grid.tsx`, `apps/web/app/features/scheduling/components/day-bar.tsx`, `apps/web/app/features/scheduling/components/day-selection.tsx`, `apps/web/app/features/scheduling/day-view.ts`, `apps/web/app/features/scheduling/day-view.test.ts`, `apps/web/app/features/scheduling/components/day-grid.test.tsx`, `apps/web/app/features/scheduling/components/day-selection.test.tsx`

## Definition of Done

- [ ] Component tests show two projects on different days in two rows (AC-14), a bar ending at 14:00 drawn to that hour, drag by hour and resize changing the estimate (AC-09/AC-10), and selecting Tue–Thu opening the dialog with start Tue 09:00 and estimate 24 h for an 8 h day (AC-13).
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

lanesOf and its tests are deleted.
