---
id: T08
title: "My Schedule weeks and day view: gesture layer, details popover (Edit, Remove, History), select to create, form with the person fixed and member projects"
layer: "ui"
deps: ["T06"]
acs: ["AC-01", "AC-02", "AC-03", "AC-05", "AC-06", "AC-08", "AC-09", "AC-12", "AC-14"]
files_hint: ["apps/web/app/features/scheduling/components/my-schedule.tsx", "apps/web/app/features/scheduling/routes/my-schedule.tsx", "apps/web/app/features/scheduling/scheduling.server.ts", "apps/web/app/features/scheduling/components/my-schedule.test.tsx", "apps/web/app/features/scheduling/routes/my-schedule.test.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S2"
status: "done"
---

# T08 — My Schedule weeks and day view: gesture layer, details popover (Edit, Remove, History), select to create, form with the person fixed and member projects

> layer `ui` · estimate L · blocked by T06 · ACs AC-01, AC-02, AC-03, AC-05, AC-06, AC-08, AC-09, AC-12, AC-14

## Why

BRIEF D-01, D-02: the board's gestures on the own schedule.

## What

When `canEdit`, the own weeks and day tables render bars through the shared gesture layer (T15 of schedule-effort-allocations) with the board's editing context: person fixed, project list from the read, leave bars static. Popover gives Edit / Remove / History; selection and «New allocation» open the form. Route action posts through the scheduling `hc` client. `READ_ONLY_NOTE` goes from desktop; phone cards keep a note «Change your schedule on a larger screen.» Without `canEdit` the page stays as today.

Files: `apps/web/app/features/scheduling/components/my-schedule.tsx`, `apps/web/app/features/scheduling/routes/my-schedule.tsx`, `apps/web/app/features/scheduling/scheduling.server.ts`, `apps/web/app/features/scheduling/components/my-schedule.test.tsx`, `apps/web/app/features/scheduling/routes/my-schedule.test.ts`

## Definition of Done

- [x] Component tests: own work bar draggable and resizable, leave bar static, popover actions, form with fixed person and member projects only, no affordance without `canEdit`.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## As built

- **No fork of the gesture layer (ADR-0003).** With `canEdit` the own weeks draw the board's
  `PersonRows` in `BoardTable` (now exported from `board-grid.tsx`) and the own days the day view's
  `DayPersonRows` in `DayTable`, for the one own row; the read-only `MyWeekStrip` / `MyDayGrid`
  bodies stay as they were for `canEdit: false` (AC-13). The editing context comes from the new
  `components/own-schedule-editing.tsx` (`OwnScheduleEditing`, `NewOwnAllocationButton`), which
  also holds the form, the history panel and the saved / refused line above the grid. Tests:
  `components/own-schedule-editing.test.tsx`.
- **One minimal extension: `AllocationEditing.leaveStatic`** (absent on the board). When set, a
  leave bar renders without the layer (`GestureBar` returns the plain control: no drag, handle or
  M/E keys), its popover offers only History (`AllocationPopover`), and selected days offer no
  «Book leave» (`DaySelectionMenu`). My Schedule sets it for everyone, planners included: leave is
  booked on the board (AC-08; AC-12 covers work only).
- **Writes.** No new route action: the gestures, the form and the remove dialog already post to the
  board's resource route `PATHS.allocations` (`routes/board-actions.ts`), which calls the
  scheduling `hc` gateway; the api applies the owner rule (ADR-0001). Refusals (403
  `scheduling.missing_permission`) show as on the board: in the form's alert, or the red line above
  the grid after a gesture (the bar goes back on revalidation). Past changes get the board's
  confirmation (AC-06). `scheduling.server.ts` and `routes/my-schedule.test.ts` needed no change.
- **Form.** `AllocationDialog` takes `person` (fixed person, shown read-only instead of the picker)
  and `FilterOption.closeDate` (from `ProjectOption`): the list is `projectOptions` minus those
  closed before the chosen start date; a chosen project the start date rules out counts as none
  chosen (no preview, «Choose an open project»). With nothing to offer, the hint says no project
  you can book is open on that date and who can add you (owners until T04 lands membership). The
  board passes no `person` and no `closeDate`, so it is unchanged.
- **Project not in `projectOptions`** (closed, or no longer a member): the edit form never changes
  the project, so it is shown read-only as the current value and the save goes to the api, which
  refuses a closed project with the board's message. Such a project is never offered for a new
  allocation. No extra UX was needed.
- **Selection.** Weeks: the board's «New allocation for … from W48» cell buttons (current week on).
  Days: the day view's day selection (from today on), «New allocation» only. A desktop toolbar
  «New allocation» opens the form from today.
- **AC-14 copy.** `PHONE_NOTE` = «Change your schedule on a larger screen.» under the phone day
  cards, the phone week cards and `MyTimelineList` when `canEdit`; `READ_ONLY_NOTE` stays without
  it. The desktop note under «My allocations» is gone when `canEdit`. The phone heading keeps
  «· read-only».
- **For T09.** The desktop timeline (`zoom=timeline`) is untouched and still shows `READ_ONLY_NOTE`
  under it on desktop; T09 drops it when the timeline gets the layer. Wrap `MyTimelineScreen` in
  `OwnScheduleEditing` (it takes `canEdit`, `employee`, `projectOptions` from the read); the
  context carries `leaveStatic`, and its `startFromDays` handles days only, so a timeline
  time-range selection needs its own hook-up as on the board timeline (T18).
- **For T10.** The editable own day region is no longer a `tabIndex=0` scroll stop (its days and
  bars take the focus); the read-only one still is. A bar in the layer opens its details through the
  layer's own press handling, so e2e should click as a user does (or Enter on the focused bar).
