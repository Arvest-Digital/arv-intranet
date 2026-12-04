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
status: "todo"
---

# T08 — My Schedule weeks and day view: gesture layer, details popover (Edit, Remove, History), select to create, form with the person fixed and member projects

> layer `ui` · estimate L · blocked by T06 · ACs AC-01, AC-02, AC-03, AC-05, AC-06, AC-08, AC-09, AC-12, AC-14

## Why

BRIEF D-01, D-02: the board's gestures on the own schedule.

## What

When `canEdit`, the own weeks and day tables render bars through the shared gesture layer (T15 of schedule-effort-allocations) with the board's editing context: person fixed, project list from the read, leave bars static. Popover gives Edit / Remove / History; selection and «New allocation» open the form. Route action posts through the scheduling `hc` client. `READ_ONLY_NOTE` goes from desktop; phone cards keep a note «Change your schedule on a larger screen.» Without `canEdit` the page stays as today.

Files: `apps/web/app/features/scheduling/components/my-schedule.tsx`, `apps/web/app/features/scheduling/routes/my-schedule.tsx`, `apps/web/app/features/scheduling/scheduling.server.ts`, `apps/web/app/features/scheduling/components/my-schedule.test.tsx`, `apps/web/app/features/scheduling/routes/my-schedule.test.ts`

## Definition of Done

- [ ] Component tests: own work bar draggable and resizable, leave bar static, popover actions, form with fixed person and member projects only, no affordance without `canEdit`.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
