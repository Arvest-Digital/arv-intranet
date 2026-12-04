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
status: "todo"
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

- [ ] Web tests: by project with no allocations lists projects with their members on empty rows (weeks and day); a member without a board row is not drawn; non-member with work still listed; team and project filters; no members and no allocations → `EmptyWindow`, not an empty table; By people unchanged.
- [ ] Projects unit and integration tests: `memberIds` in the list, empty for leave projects, same permission answers as before.
- [ ] e2e in `board.spec.ts`: empty window by project shows the member rows.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean
