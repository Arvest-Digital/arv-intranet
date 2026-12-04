---
id: T09
title: "My Schedule desktop timeline: drag and resize at 15 minutes and select a time range to create, as on the board timeline"
layer: "ui"
deps: ["T08"]
acs: ["AC-01", "AC-02", "AC-03", "AC-06"]
files_hint: ["apps/web/app/features/scheduling/routes/my-schedule.tsx", "apps/web/app/features/scheduling/components/timeline-grid.tsx", "apps/web/app/features/scheduling/person-rows.ts", "apps/web/app/features/scheduling/components/my-schedule.test.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "done"
---

# T09 — My Schedule desktop timeline: drag and resize at 15 minutes and select a time range to create, as on the board timeline

> layer `ui` · estimate M · blocked by T08 · ACs AC-01, AC-02, AC-03, AC-06

## Why

AC-01 names the desktop timeline; the board timeline already has the gestures (schedule-effort-allocations T18).

## What

The own desktop timeline draws project rows with the T18 editing context when `canEdit` and drops the `myTimelineFromPersonRows` bridge. The phone list (`my-timeline-list.tsx`) stays read-only.

Files: `apps/web/app/features/scheduling/routes/my-schedule.tsx`, `apps/web/app/features/scheduling/components/timeline-grid.tsx`, `apps/web/app/features/scheduling/person-rows.ts`, `apps/web/app/features/scheduling/components/my-schedule.test.tsx`

## Definition of Done

- [x] Component tests: own timeline gestures and selection, phone list unchanged.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## As built

- **Task text correction.** There was no `myTimelineFromPersonRows` bridge to drop: the own
  timeline already rendered `TimelineGrid` with `{ date, rows: [row] }` straight from the read in
  `routes/my-schedule.tsx`. The intent (draw the own row with the board timeline's editing
  context) is done by wrapping `MyTimelineScreen` in T08's `OwnScheduleEditing`; `person-rows.ts`
  needed no change, `timeline-grid.tsx` only a doc comment.
- **No fork of the gesture layer (ADR-0003).** `TimelineGrid` already plugs its bars into the
  shared layer whenever an `AllocationEditingContext` is present; `OwnScheduleEditing` provides it
  when `canEdit`, so work bars drag and resize by 15 minutes, a bar's popover offers Edit, Remove
  and History, leave stays static (`leaveStatic`: plain bar, popover with History only), and past
  changes get the board's confirmation (AC-06). Writes go to the board's `PATHS.allocations`
  action, as in T08.
- **Selection.** `OwnScheduleEditing`'s render prop now passes a second argument, `selectTime`
  (undefined without `canEdit`), which the timeline hands to `TimelineGrid`'s `onSelect`, as the
  board timeline's `startFromTime` (T18): «New allocation» with the person fixed, start date and
  time from the range, its length as the estimate, `fromSelection`. A project row's project is
  kept when `projectOptions` offers it (the form drops it if it closed before the start date);
  otherwise none is chosen. Phones get no selection (`useIsPhone` in `TimelineGrid`).
- **Toolbar.** `NewOwnAllocationButton` takes an optional `startsOn`; the timeline passes its day,
  the weeks and day screens still open from today.
- **AC-14.** With `canEdit` the desktop `READ_ONLY_NOTE` is gone and the «My timeline» region is no
  longer a `tabIndex=0` scroll stop (its bars take the focus); without `canEdit` both stay as
  before. The phone list (`MyTimelineList`) is unchanged: read only, with T08's `PHONE_NOTE`.
- **Tests.** `components/own-timeline-editing.test.tsx` (11): gesture layer and static leave,
  15-minute move and right-edge resize through the allocation action, past confirmation,
  selection on the summary row (person fixed, 13:00, 3.5 h, create posts the own `employeeId`)
  and on a project row (project kept), toolbar from the timeline's day, popover on work and on
  leave, no affordance without `canEdit`, phone list unchanged.
- **For T10.** On `/schedule/mine?zoom=timeline` the own row behaves as the board timeline: press
  and drag on empty space in the summary or a project row to select (desktop only); bars open
  their details on a click or Enter. «New allocation» in the toolbar starts on the timeline's day.
