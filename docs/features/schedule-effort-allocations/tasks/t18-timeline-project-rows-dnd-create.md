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
status: "todo"
---

# T18 — Timeline (day): project rows, drag/resize at 15 minutes, and select a time range to create an allocation

> UI · layer `ui` · estimate M · blocked by T12, T15, T14 · ACs AC-14, AC-09, AC-10, AC-12

## Why

BRIEF D-12, D-13, D-15, default «Create from the timeline»; finding R-5.

## What

`timeline-grid.tsx`: per person a summary row with working hours, one row per project, leave row. Blocks use the T15 layer with a 15-minute scale (an allocation continuing on other days shows its part for this day, with a «continues» mark). Press-and-drag on an empty part of a person's row selects a range; release opens the T14 dialog with person, start and estimate.

Files: `apps/web/app/features/scheduling/components/timeline-grid.tsx`, `apps/web/app/features/scheduling/components/timeline-block.tsx`, `apps/web/app/features/scheduling/timeline.ts`, `apps/web/app/features/scheduling/timeline.test.ts`, `apps/web/app/features/scheduling/components/timeline-grid.test.tsx`, `apps/web/app/features/scheduling/routes/timeline.tsx`

## Definition of Done

- [ ] Component tests show project rows (AC-14), a block moved by 15 minutes and resized changing the estimate (AC-09/AC-10), and selecting 13:00–16:30 opening the dialog with start 13:00 and estimate 3.5 h (AC-12); view-only users get no selection.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

The selection must not conflict with a drag started on a block: a press on a block is a gesture, on empty space a selection.

- Owner ruling 2026-11-29: ended bars become draggable when this view plugs into the shared layer (T15 still disables them). A drop that touches the past goes through the past-change confirmation like any other step.
