---
id: T07
title: "Projects page: members list per project with add (employee picker) and remove for manage-projects holders"
layer: "ui"
deps: ["T04"]
acs: ["AC-11"]
files_hint: ["apps/web/app/features/projects/components/project-members-dialog.tsx", "apps/web/app/features/projects/components/project-list.tsx", "apps/web/app/features/projects/routes/projects.tsx", "apps/web/app/features/projects/projects.server.ts", "apps/web/app/features/projects/components/project-dialogs.test.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "todo"
---

# T07 — Projects page: members list per project with add (employee picker) and remove for manage-projects holders

> layer `ui` · estimate M · blocked by T04, open question 8 · ACs AC-11

## Why

AC-11: managers maintain membership in the projects UI.

## What

A «Members» action on each project in `project-list.tsx` opens a dialog: members by name (unknown id → «Unknown employee»), an employee picker from the org list, remove per row. Read-only for edit-allocations holders, hidden otherwise.

Files: `apps/web/app/features/projects/components/project-members-dialog.tsx`, `apps/web/app/features/projects/components/project-list.tsx`, `apps/web/app/features/projects/routes/projects.tsx`, `apps/web/app/features/projects/projects.server.ts`, `apps/web/app/features/projects/components/project-dialogs.test.tsx`

## Definition of Done

- [ ] Component tests: add, remove, unknown employee, read-only and hidden states.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
