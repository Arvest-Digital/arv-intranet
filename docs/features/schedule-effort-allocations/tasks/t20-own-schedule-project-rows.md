---
id: T20
title: "Own schedule (week and day): project rows and titles, read-only"
layer: "ui"
deps: ["T12"]
acs: ["AC-15", "AC-16"]
files_hint: ["apps/web/app/features/scheduling/components/my-schedule.tsx", "apps/web/app/features/scheduling/components/my-timeline-list.tsx", "apps/web/app/features/scheduling/routes/my-schedule.tsx", "apps/web/app/features/scheduling/components/my-schedule.test.tsx"]
owner: "TBD lead"
estimate: "S"
stage: "S2"
status: "done"
---

# T20 — Own schedule (week and day): project rows and titles, read-only

> UI · layer `ui` · estimate S · blocked by T12 · ACs AC-15, AC-16

## Why

BRIEF D-15: employees read their own history by project.

## What

`my-schedule.tsx` and `my-timeline-list.tsx` render the person's project rows and leave row from the T12 read; bars show title, start, end, estimate; no gesture layer.

Files: `apps/web/app/features/scheduling/components/my-schedule.tsx`, `apps/web/app/features/scheduling/components/my-timeline-list.tsx`, `apps/web/app/features/scheduling/routes/my-schedule.tsx`, `apps/web/app/features/scheduling/components/my-schedule.test.tsx`

## Definition of Done

- [x] Component tests show project rows with titles and no edit affordance (AC-15, AC-16), and the 390 px vertical list keeping project grouping.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

### As implemented (T20)

- The gateway decodes `getMySchedule` / `getMyDayView` / `getMyTimeline` as `MyScheduleByPerson` / `MyDayViewByPerson` / `MyTimelineByPerson` with no bridge; `myScheduleFromPersonRows` and `myDayViewFromPersonRows` are gone from `person-rows.ts`.
- Weeks (desktop): the load row, then one row per project with its bars across the weeks they touch, then the leave row (always shown). Days (desktop): the same rows on the board's `DayTable`, read-only bars drawn in `my-schedule.tsx` (no `DayBar`, no popover, no selection). A bar shows its title (or the project when untitled) and estimate; title, project, start – end and estimate are in its tooltip and accessible name. «My allocations» is grouped by project with Starts / Ends / Estimate (the Rate column went with the daily interval).
- Phone: week and day cards group the work by project, each bar by title; the 390 px own timeline is one group per project (pieces by time), then the leave row, then free time.
- Left for T18: the desktop own timeline still draws the shared `TimelineGrid` through `myTimelineFromPersonRows` (the bridge function stays for it).
- `mySchedule()` in `test-data.ts` now returns the person rows with titles; `myDayViewByPerson` / `myTimelineByPerson` decode the older fixtures.
