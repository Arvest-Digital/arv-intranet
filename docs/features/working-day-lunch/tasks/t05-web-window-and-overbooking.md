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
status: "done"
---

# T05 — Web: day view reads the window from DayCell.workingHours; org form hint shows the window; overbooking texts and popover follow the rule

> layer `ui` · estimate M · blocked by T03, T04 · ACs AC-01, AC-02, AC-04, AC-08, AC-11

## Why

BRIEF F-4, F-10, F-14: the day view computes the window as start + capacity, so 18:00 would clamp to the cell end and a resize to the day end would read 8h; the org form hint still adds no hour.

## What

`day-view.ts` `workingHoursOf`, `dayPosition`, `workingHoursScale` (`:138-222`) read `DayCell.workingHours` instead of `workingDayStartMinute` + `capacityMinutes`; `selectionTerms` (`:273-291`) keeps capacity as the estimate (open question 4) and its start from the first day's window. Org: `workingHoursText` live hint (`employee-record-dialog.tsx:555`) adds the reserve hour through one helper in `employee-record.ts:122`; the record row (`:640-644`) reads the end as given. Overbooking: `dayCellView` and `cellView` notes give the hours over the threshold from the over figures the api already sends (`daysOver[].overMinutes`) rather than allocated − capacity (`day-view.ts:102-104`, `board.ts:357-361`); the popover (`allocation-popover.tsx:166-169`), which reads «0h over capacity» today for a week over only by its days, names the days instead. Timeline (`timeline-grid.tsx:518-522`, `my-timeline-list.tsx:28-41`) and axis (`timeline.ts:98-123`) need no change (check only).

Files: `apps/web/app/features/scheduling/day-view.ts`, `apps/web/app/features/scheduling/day-view.test.ts`, `apps/web/app/features/scheduling/board.ts`, `apps/web/app/features/scheduling/board.test.ts`, `apps/web/app/features/scheduling/components/allocation-popover.tsx`, `apps/web/app/features/scheduling/components/day-grid.test.tsx`, `apps/web/app/features/scheduling/test-data.ts`, `apps/web/app/features/org/employee-record.ts`, `apps/web/app/features/org/employee-record.test.ts`, `apps/web/app/features/org/components/employee-record-dialog.tsx`, `apps/web/app/features/org/components/employee-record-dialog.test.tsx`

## Definition of Done

- [x] Web tests: 14:00 lies 5/9 into an 09:00–18:00 cell; a pointer at the cell end reads 18:00; a 9h day cell reads «Fully booked · 9/8» (C2) and a 10h day «+1h over»; popover never reads «0h over»; org hint and record show 09:00–18:00 for 40h/5 and 09:00–14:00 for 20h/5; no reserve field. Light and dark, 1280 and 1920 px. (Text-only change, no new classes or tokens; not checked in a browser here: no dev server was run. T06 covers it in the real app.)
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## As built

- **Day view window** (`day-view.ts`): `workingHoursOf(cell)` reads `DayCell.workingHours`; `dayPosition` and `workingHoursScale` place bars and read the pointer against it (14:00 is 5/9 into an 09:00–18:00 cell; the right edge of a cell reads 18:00). A day with `workingHours: null` still spreads the whole day over its cell. Left of the window the pointer takes the first window in the row. The web no longer computes start + capacity anywhere in scheduling.
- **Selection** (`selectionTerms`): estimate = the selected working days' capacity (open question 4); start = the first selected working day's window start, else the row's `workingDayStartMinute`.
- **Day notes** (`dayCellView`): the api's state decides overbooked (C2). A 9/8 day comes as `partly-booked` and the web shows «Fully booked · 9/8», fill 100%. An overbooked day's note is the minutes above its threshold, rounded up to the half hour (never «+0h over»): the window length (`workingHours`) on a day with capacity, the capacity on a leave day (no reserve there, as T04). `DayCell` carries no `overMinutes`, so this is derived from `workingHours` rather than from `daysOver` (which only week cells carry); for a record whose window is cut at 24:00 the web's figure can be larger than the api's (window shorter than capacity + 60), never smaller.
- **Week notes** (`cellView`): an overbooked week names its days over their window from `daysOver[].overMinutes` («Wed +1h», «Wed +1h, Fri +2h», «Over on 3 days»; without `daysOver` «Over on Wed»). It no longer reads allocated − capacity: under C2 a week is above its threshold only when one of its days is, and the web has no week reserve to subtract. An overbooked week without named days shows no note.
- **Popover** (`allocation-popover.tsx`): «Taras is overbooked in W47 2026 (40/40): Wed +1h.» (`daysOverText`, shared with the week note); no «Nh over capacity» text any more.
- **Team totals** (`groupByTeam`, `groupDaysByTeam`) and the timeline / own timeline / axis: unchanged, checked; they count the api's `overbooked` state and read `TimelineRow.workingHours`.
- **Org** (`employee-record.ts`): `WORKING_DAY_RESERVE_MINUTES = 60` (web copy of org's constant, used only by the live hint of unsaved hours) and `workingHoursText(start, daily)` = start – min(24:00, start + daily + 60); the record row («Their values» card) reads `workingDayEndMinute` as given through `clockSpanText`. Org fixture `olena.workingDayEndMinute` is now 1080.
- **For T06 (e2e)**: on the day view a full 09:00–18:00 day reads «Fully booked» and «9/8», no overload icon; a 10h day «Overbooked · 10/8 · +1h over»; a week of five 9h days «Fully booked · 45/40»; an overbooked week's note names days («Wed +1h»), never «+Nh over»; the popover text is «<first name> is overbooked in W<n> <year> (<a>/<c>): <Day> +<h>h.»; the org edit dialog hint for 40h / 5 from 09:00 reads «09:00–18:00», 20h / 5 «09:00–14:00», and changing the start to 08:00 reads «08:00–17:00». Stored queues from before the release still end at 17:00 and now fill 8/9 of a day cell (no re-layout, open question 2).
