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
status: "todo"
---

# T20 — Own schedule (week and day): project rows and titles, read-only

> UI · layer `ui` · estimate S · blocked by T12 · ACs AC-15, AC-16

## Why

BRIEF D-15: employees read their own history by project.

## What

`my-schedule.tsx` and `my-timeline-list.tsx` render the person's project rows and leave row from the T12 read; bars show title, start, end, estimate; no gesture layer.

Files: `apps/web/app/features/scheduling/components/my-schedule.tsx`, `apps/web/app/features/scheduling/components/my-timeline-list.tsx`, `apps/web/app/features/scheduling/routes/my-schedule.tsx`, `apps/web/app/features/scheduling/components/my-schedule.test.tsx`

## Definition of Done

- [ ] Component tests show project rows with titles and no edit affordance (AC-15, AC-16), and the 390 px vertical list keeping project grouping.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

—
