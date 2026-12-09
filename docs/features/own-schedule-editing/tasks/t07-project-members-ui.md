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
status: "done"
---

# T07 — Projects page: members list per project with add (employee picker) and remove for manage-projects holders

> layer `ui` · estimate M · blocked by T04, open question 8 (ruled (a), 2026-12-05) · ACs AC-11

## Why

AC-11: managers maintain membership in the projects UI.

## What

A «Members» action on each project in `project-list.tsx` opens a dialog: members by name (unknown id → «Unknown employee»), an employee picker from the org list, remove per row. Read-only for edit-allocations holders, hidden otherwise.

Files: `apps/web/app/features/projects/components/project-members-dialog.tsx`, `apps/web/app/features/projects/components/project-list.tsx`, `apps/web/app/features/projects/routes/projects.tsx`, `apps/web/app/features/projects/projects.server.ts`, `apps/web/app/features/projects/components/project-dialogs.test.tsx`

## Definition of Done

- [x] Component tests: add, remove, unknown employee, read-only and hidden states.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## As built

- **Org read (open question 8, ruling (a)).** `GET /org/employee-directory` → `EmployeeDirectory` `{ items: EmployeeRef[] }`: every employee record (former ones included, so a member keeps a name) as id, full name and team, by name ignoring case. No dates, contract or login, so nothing to redact. Readers: `org:manage-employee-records`, `projects:manage-projects`, `scheduling:edit-allocations` (`EMPLOYEE_DIRECTORY_READERS` in `modules/org/src/application/employee-records/list-employee-directory.ts`; foreign keys spelled out as for `listTeams`, noted in `TODO.md`). Refusal: `403 org.missing_permission`. No new module edge: the web calls org directly. Delta openapi: `listEmployeeDirectory`, `EmployeeDirectory`.
- **Web.** The projects loader also loads the directory; a refusal or failure gives `employees: null` (no Members action for such viewers anyway). `ProjectList` takes `onMembers`: a «Members N» button on every non-leave project (closed ones included) for holders of manage-projects or edit-allocations; hidden otherwise. `ProjectMembersDialog`: members in the order added, with team; an id the directory doesn't know reads «Unknown employee». Managers search employees by name (up to 8 matches, non-members only) and add with one click, remove per row; planners see the list read-only. The action takes `add-member` / `remove-member`; `projects.member_not_found` reads «This person is no longer a member of the project.»; 403 goes to the refusal screen. The loader revalidates after each save, so the list follows.
- **Tests.** Org: `list-employee-directory.test.ts` (three readers, order, refusals); integration `apps/api/test/integration/org/employee-directory.test.ts`. Web: `project-members-dialog.test.tsx` (names, unknown, add, no match, remove + refusal, read-only, no directory), `project-list.test.tsx` (Members action, count, leave, hidden), `routes/projects.test.ts` (directory loaded or null, add/remove calls, member gone, 403).

