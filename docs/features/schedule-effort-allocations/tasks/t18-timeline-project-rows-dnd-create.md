---
id: T18
title: "Timeline (day): project rows, drag/resize at 15 minutes, and select a time range to create an allocation"
layer: "ui"
deps: ["T12", "T15", "T14"]
acs: ["AC-14", "AC-09", "AC-10", "AC-12"]
files_hint: ["apps/web/app/features/scheduling/components/timeline-grid.tsx", "apps/web/app/features/scheduling/components/timeline-block.tsx", "apps/web/app/features/scheduling/timeline.ts", "apps/web/app/features/scheduling/timeline.test.ts", "apps/web/app/features/scheduling/components/timeline-grid.test.tsx", "apps/web/app/features/scheduling/routes/timeline.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "done"
---

# T18 — Timeline (day): project rows, drag/resize at 15 minutes, and select a time range to create an allocation

> UI · layer `ui` · estimate M · blocked by T12, T15, T14 · ACs AC-14, AC-09, AC-10, AC-12

## Why

BRIEF D-12, D-13, D-15, default «Create from the timeline»; finding R-5.

## What

`timeline-grid.tsx`: per person a summary row with working hours, one row per project, leave row. Blocks use the T15 layer with a 15-minute scale (an allocation continuing on other days shows its part for this day, with a «continues» mark). Press-and-drag on an empty part of a person's row selects a range; release opens the T14 dialog with person, start and estimate.

Files: `apps/web/app/features/scheduling/components/timeline-grid.tsx`, `apps/web/app/features/scheduling/components/timeline-block.tsx`, `apps/web/app/features/scheduling/timeline.ts`, `apps/web/app/features/scheduling/timeline.test.ts`, `apps/web/app/features/scheduling/components/timeline-grid.test.tsx`, `apps/web/app/features/scheduling/routes/timeline.tsx`

## Definition of Done

- [x] Component tests show project rows (AC-14), a block moved by 15 minutes and resized changing the estimate (AC-09/AC-10), and selecting 13:00–16:30 opening the dialog with start 13:00 and estimate 3.5 h (AC-12); view-only users get no selection.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

The selection must not conflict with a drag started on a block: a press on a block is a gesture, on empty space a selection.

- Owner ruling 2026-11-29: ended bars become draggable when this view plugs into the shared layer (T15 still disables them). A drop that touches the past goes through the past-change confirmation like any other step.

### As implemented (T18)

- **Read.** The gateway decodes `getTimeline` as `TimelineByPerson` with no bridge. `timelineDay(row, date)` turns a person row into the day: each work bar's pieces on the day as one block (first piece's start to last piece's end), leave covering the day filling the working hours (none on a day without them), and the overlaps between work blocks (old date-range rows only, D-04). The own timeline (AC-30) draws the same grid from its person row; its phone list still uses `myTimelineFromPersonRows`.
- **Rows.** Per person a `<tbody>`: the summary row (name, working hours, the working-hours band, free time, the day's state when there are none, the «Booked twice» hatch and note, the day figure), one row per project («Name · Project», bars in lanes where they share time), then the leave row, always shown. A block is named by its title, else its project; its hours are that day's, exact to 15 minutes. A part of an allocation that runs on other days shows `ChevronsLeft` / `ChevronsRight` («continues» mark, in the legend) and says «continues from / to <day>» in its name.
- **Gestures.** `timelineScale` (in `timeline.ts`) is the `quarter` scale over the one day (`from` = the day, `weeks` = 1), measured from the axis header. Work bars move by 15 working minutes; a bar that ends this day has a right-edge handle (estimate). A span reaching into another day is drawn to the axis edge, so the preview of a bar continuing from the day before is offset by the gap between the axis start and its first piece. Ended bars drag; a drop into the past opens `PastChangeView`. Leave is not draggable here: it moves by whole days and the window is one day.
- **Selection (AC-12).** A press on empty space in a person's summary or project row (not on a block, a button or a link) starts a selection; both ends snap to the nearest quarter, either way round. Release with at least 15 minutes opens «New allocation» with the person, the day, the start and the selection's length as the estimate (wall-clock length; a selection over non-working time is not reduced), «Filled from your selection», and a project row's project when it is an open work project. A press on a bar is the layer's. The selection is only offered when the route passes `onSelect` (edit-allocations holders) and not on phones. The summary row's track keeps its one-lane height, so the part of the row under the name's working-hours line is not selectable.
- **Editors / viewers.** The route provides the board's editing context only to edit-allocations holders: their blocks open `AllocationPopover` (title, start, end, estimate; Edit, Remove, History), the toolbar offers «New allocation» (the keyboard way to create), and saves and gesture outcomes show above the grid. Viewers keep the read-only details («The timeline is view only.»), with no layer and no selection.
