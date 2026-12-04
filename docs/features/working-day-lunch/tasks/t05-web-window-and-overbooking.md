---
id: T05
title: "Web: day view reads the window from DayCell.workingHours; org form hint shows the window; overbooking texts and popover follow the rule"
layer: "ui"
deps: ["T03", "T04"]
acs: ["AC-01", "AC-02", "AC-04", "AC-08", "AC-11"]
files_hint: ["apps/web/app/features/scheduling/day-view.ts", "apps/web/app/features/scheduling/day-view.test.ts", "apps/web/app/features/scheduling/board.ts", "apps/web/app/features/scheduling/board.test.ts", "apps/web/app/features/scheduling/components/allocation-popover.tsx", "apps/web/app/features/scheduling/components/day-grid.test.tsx", "apps/web/app/features/scheduling/test-data.ts", "apps/web/app/features/org/employee-record.ts", "apps/web/app/features/org/employee-record.test.ts", "apps/web/app/features/org/components/employee-record-dialog.tsx", "apps/web/app/features/org/components/employee-record-dialog.test.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "todo"
---

# T05 — Web: day view reads the window from DayCell.workingHours; org form hint shows the window; overbooking texts and popover follow the rule

> layer `ui` · estimate M · blocked by T03, T04 · ACs AC-01, AC-02, AC-04, AC-08, AC-11

## Why

BRIEF F-4, F-10, F-14: the day view computes the window as start + capacity, so 18:00 would clamp to the cell end and a resize to the day end would read 8h; the org form hint still adds no hour.

## What

`day-view.ts` `workingHoursOf`, `dayPosition`, `workingHoursScale` (`:138-222`) read `DayCell.workingHours` instead of `workingDayStartMinute` + `capacityMinutes`; `selectionTerms` (`:273-291`) keeps capacity as the estimate (open question 4) and its start from the first day's window. Org: `workingHoursText` live hint (`employee-record-dialog.tsx:555`) adds the reserve hour through one helper in `employee-record.ts:122`; the record row (`:640-644`) reads the end as given. Overbooking: `dayCellView` and `cellView` notes give the hours over the threshold from the over figures the api already sends (`daysOver[].overMinutes`) rather than allocated − capacity (`day-view.ts:102-104`, `board.ts:357-361`); the popover (`allocation-popover.tsx:166-169`), which reads «0h over capacity» today for a week over only by its days, names the days instead. Timeline (`timeline-grid.tsx:518-522`, `my-timeline-list.tsx:28-41`) and axis (`timeline.ts:98-123`) need no change (check only).

Files: `apps/web/app/features/scheduling/day-view.ts`, `apps/web/app/features/scheduling/day-view.test.ts`, `apps/web/app/features/scheduling/board.ts`, `apps/web/app/features/scheduling/board.test.ts`, `apps/web/app/features/scheduling/components/allocation-popover.tsx`, `apps/web/app/features/scheduling/components/day-grid.test.tsx`, `apps/web/app/features/scheduling/test-data.ts`, `apps/web/app/features/org/employee-record.ts`, `apps/web/app/features/org/employee-record.test.ts`, `apps/web/app/features/org/components/employee-record-dialog.tsx`, `apps/web/app/features/org/components/employee-record-dialog.test.tsx`

## Definition of Done

- [ ] Web tests: 14:00 lies 5/9 into an 09:00–18:00 cell; a pointer at the cell end reads 18:00; a 9h day cell reads «Fully booked · 9/8» (C2) and a 10h day «+1h over»; popover never reads «0h over»; org hint and record show 09:00–18:00 for 40h/5 and 09:00–14:00 for 20h/5; no reserve field. Light and dark, 1280 and 1920 px.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
