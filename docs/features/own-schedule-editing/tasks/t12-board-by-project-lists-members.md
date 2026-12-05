---
id: T12
title: "Board and day view by project: list open projects with their members, members without work on empty rows, as By people lists everyone"
layer: "ui"
deps: ["T04"]
acs: ["AC-15"]
files_hint: ["packages/contracts/src/projects/projects.ts", "modules/projects/src/application/projects/list-projects.ts", "modules/projects/src/http/presenter.ts", "apps/web/app/features/scheduling/scheduling.server.ts", "apps/web/app/features/scheduling/board.ts", "apps/web/app/features/scheduling/components/board-by-project.tsx", "apps/web/app/features/scheduling/components/day-grid.tsx", "apps/web/app/features/scheduling/routes/board.tsx", "apps/web/app/features/scheduling/routes/board.test.ts", "apps/web/app/features/scheduling/components/board.test.tsx", "apps/web/app/features/scheduling/components/day-grid.test.tsx", "e2e/tests/scheduling/board.spec.ts", "docs/features/own-schedule-editing/contracts/openapi.yaml"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "done"
---

# T12 — Board and day view by project: list open projects with their members, members without work on empty rows, as By people lists everyone

> layer `ui` · estimate M · blocked by T04 · ACs AC-15 · defaults in open question 9

## Why

Owner request 2026-12-04: with no allocations in the window, By projects shows only the header «Projects 0» over the «No allocations …» line, while By people lists every person with free cells. The owner chose to list the projects and the people on them (membership, ADR-0002), not only a message.

Cause today: `groupByProject` (`apps/web/app/features/scheduling/board.ts:497-543`) builds groups only from `row.projects` and `row.leave`, and `ProjectGrid` / `ProjectDayGrid` have no empty branch. The api is fine: the board read returns every resource in the window.

## What

- **Data.** The project list the board loader already reads (`gateway.listProjects()`, `scheduling.server.ts:334`) gains `memberIds: EmployeeId[]` per project, from `ProjectMemberRepository.listByProject` (T02/T04). Same readers as today (view-whole-board, edit-allocations, manage-projects), leave projects carry none. No new module edge, no new board query (AC-02b: grouping stays a view of the board's data). Openapi delta in this feature's `contracts/openapi.yaml`.
- **Names come from the board rows**, not from org: a member is drawn only if their `EmployeeId` is a row of the board response, so redaction, employment window and team filter apply as they do in By people. Members outside the window or unknown ids are not drawn. Open question 8 doesn't block this task.
- **Grouping.** `groupByProject` takes the projects with their members: a group for every project open in the window (default, open question 9) that has at least one member or one allocation; inside it every member on a row, with 0h and free cells when they have no work on it, plus anyone with work on it who isn't a member (as today). Group totals unchanged (leave excluded). «Away» group unchanged.
- **Empty state.** When no group remains (no members and no allocations), By projects shows the same `EmptyWindow` line as By people instead of a bare header; with filters and no rows, `NoResults` as today.
- Weekly board and day view both (`ProjectGrid`, `ProjectDayGrid`).

## Definition of Done

- [x] Web tests: by project with no allocations lists projects with their members on empty rows (weeks and day); a member without a board row is not drawn; non-member with work still listed; team and project filters; no members and no allocations → `EmptyWindow`, not an empty table; By people unchanged.
- [ ] Projects unit and integration tests: `memberIds` in the list, empty for leave projects, same permission answers as before. (Unit tests pass; integration tests written, run at merge.)
- [ ] e2e in `board.spec.ts`: empty window by project shows the member rows. (Written; run at merge.)
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean (lint, typecheck, test clean; integration run at merge)

## As built

- **Data.** `ProjectMemberRepository.listByProjects(ids)` (port, Drizzle adapter with `inArray` on the PK's leading `project_id`, in-memory fake): the members of many projects in one query, ordered by project, `addedAt`, employee id; no ids reads nothing. `listProjects` calls it once per page for the page's non-leave projects and returns `ProjectListView` (`ProjectView` + `memberIds`); leave projects carry `[]`. Readers and the leave rule are unchanged. No new module edge, no new board query.
- **Contract.** `ProjectListItem` (`Project` + `memberIds: uuid[]`) in `packages/contracts/src/projects/projects.ts`; `ProjectPage.items` now uses it. Additive: `memberIds` is `optionalWith(default [])` on decode, so a body without it still decodes (as no members); the presenter always sends it. `Project` (create/close answers) is unchanged. Delta in `contracts/openapi.yaml`: `GET /projects` (CHANGED), `ProjectListItem`, `ProjectListPage`.
- **Web.** The gateway's `listProjects` now keeps `closeDate` and `memberIds` on each `FilterOption`. `groupByProject(rows, membership?)` adds, for every work project open in the window (no close date, or closing on or after the window's first day) and, under a project filter, only for that project, a row for each member who is a row of the read. A member without a board row is not drawn (redaction, employment window, team filter apply as in By people); a project with no drawn member and no work gets no group. Totals and «Away» unchanged. `ProjectGrid` / `ProjectDayGrid` take `membership` and `empty`; with no group they render `empty` instead of a table: nothing (the route's «No allocations …» line shows below) without filters, `NoResults` («No projects match these filters.») with filters.
- **Side effect.** Because the board's project options now carry `closeDate`, the planner's «New allocation» form on the board also hides a project closing before the chosen start, as the own schedule's form already does (own-schedule-editing AC-03); the api refused such a save anyway.
- **Tests.** Projects: `list-projects.test.ts` (members per project, leave empty, same readers), `presenter.test.ts`; contracts: `projects.test.ts`. Web: `board.test.ts` (grouping), `components/board.test.tsx` (weeks), `components/day-grid.test.tsx` (day), `routes/board.test.ts` (loader keeps `memberIds`; weeks and day by project; member without a row; team and project filters; `EmptyWindow` without a table; `NoResults`; By people unchanged). Integration (run at merge): `apps/api/test/integration/projects/projects.test.ts`, `project-member-repository.test.ts`. e2e (run at merge): `e2e/tests/scheduling/board.spec.ts`, last test.
