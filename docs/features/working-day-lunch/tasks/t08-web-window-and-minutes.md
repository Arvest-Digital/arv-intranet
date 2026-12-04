---
id: T08
title: "Web: day view cells and timeline read the window and piece minutes from the api; org dialog shows the window"
layer: "ui"
deps: ["T06"]
acs: ["AC-01", "AC-02", "AC-06", "AC-07", "AC-09", "AC-10", "AC-13"]
files_hint: ["apps/web/app/features/scheduling/day-view.ts", "apps/web/app/features/scheduling/day-view.test.ts", "apps/web/app/features/scheduling/timeline.ts", "apps/web/app/features/scheduling/timeline.test.ts", "apps/web/app/features/scheduling/components/timeline-grid.tsx", "apps/web/app/features/scheduling/components/timeline-block.tsx", "apps/web/app/features/scheduling/components/my-timeline-list.tsx", "apps/web/app/features/org/employee-record.ts", "apps/web/app/features/org/components/employee-record-dialog.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "todo"
---

# T08 — Web: day view cells and timeline read the window and piece minutes from the api; org dialog shows the window

> layer `ui` · estimate M · blocked by T06 · ACs AC-01, AC-02, AC-06, AC-07, AC-09, AC-10, AC-13

## Why

BRIEF F-4, F-13, F-14: the web computes the end and a block's hours itself; after T06 it reads both from the api.

## What

`day-view.ts` `workingHoursOf` / `dayPosition` / `workingHoursScale` (`:141-142`, `:169-181`, `:214-218`) read `DayCell.workingHours`. `timeline.ts:206-220` sums `piece.minutes`; `timeline-block.tsx:124` shows work hours. `timeline-grid.tsx:162`, `:518-522` and `my-timeline-list.tsx:31-34` already use the api band (check only). Org: `workingHoursText` live hint (`employee-record-dialog.tsx:555`) adds the lunch hour; the record row (`:640-644`) reads the end as given. Axis unchanged (`timeline.ts:98-123`).

Files: `apps/web/app/features/scheduling/day-view.ts`, `apps/web/app/features/scheduling/day-view.test.ts`, `apps/web/app/features/scheduling/timeline.ts`, `apps/web/app/features/scheduling/timeline.test.ts`, `apps/web/app/features/scheduling/components/timeline-grid.tsx`, `apps/web/app/features/scheduling/components/timeline-block.tsx`, `apps/web/app/features/scheduling/components/my-timeline-list.tsx`, `apps/web/app/features/org/employee-record.ts`, `apps/web/app/features/org/components/employee-record-dialog.tsx`

## Definition of Done

- [ ] Web tests: 14:00 lies 5/9 into an 09:00–18:00 cell, a 09:00–18:00 block reads «8h», band 09:00–18:00, selection 09:00–18:00 offers 9h, org dialog live hint and record show 09:00–18:00, no lunch field. Light and dark, 1280 and 1920 px.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
