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
status: "todo"
---

# T09 — My Schedule desktop timeline: drag and resize at 15 minutes and select a time range to create, as on the board timeline

> layer `ui` · estimate M · blocked by T08 · ACs AC-01, AC-02, AC-03, AC-06

## Why

AC-01 names the desktop timeline; the board timeline already has the gestures (schedule-effort-allocations T18).

## What

The own desktop timeline draws project rows with the T18 editing context when `canEdit` and drops the `myTimelineFromPersonRows` bridge. The phone list (`my-timeline-list.tsx`) stays read-only.

Files: `apps/web/app/features/scheduling/routes/my-schedule.tsx`, `apps/web/app/features/scheduling/components/timeline-grid.tsx`, `apps/web/app/features/scheduling/person-rows.ts`, `apps/web/app/features/scheduling/components/my-schedule.test.tsx`

## Definition of Done

- [ ] Component tests: own timeline gestures and selection, phone list unchanged.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
