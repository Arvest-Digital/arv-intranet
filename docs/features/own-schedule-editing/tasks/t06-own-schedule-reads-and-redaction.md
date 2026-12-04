---
id: T06
title: "Own-schedule reads carry the editing capability and the member projects; owner rows in the redaction matrix; integration tests for owner writes"
layer: "ports"
deps: ["T05"]
acs: ["AC-03", "AC-07", "AC-10", "AC-13"]
files_hint: ["modules/scheduling/src/application/my-schedule.ts", "modules/scheduling/src/http/presenter.ts", "packages/contracts/src/scheduling/", "apps/api/test/integration/redaction/matrix.test.ts", "apps/api/test/integration/scheduling/own-writes.test.ts", "docs/features/own-schedule-editing/contracts/openapi.yaml"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "done"
---

# T06 — Own-schedule reads carry the editing capability and the member projects; owner rows in the redaction matrix; integration tests for owner writes

> layer `ports` · estimate M · blocked by T05 · ACs AC-03, AC-07, AC-10, AC-13

## Why

The web needs to know it may edit and which projects to offer (AC-03), without a second call per gesture; redaction must hold on the new paths (AC-10).

## What

`MyScheduleByPerson`, `MyDayViewByPerson`, `MyTimelineByPerson` gain `canEdit: boolean` and `projects: ProjectOption[]` (member projects for owners, all open projects for planners). Redaction matrix: owner without manage-employee-records sees no employment end through layout preview, gesture outcomes or save results. Integration tests under `apps/api/test/integration/scheduling/own-writes.test.ts` cover AC-04 and AC-07 over HTTP.

Files: `modules/scheduling/src/application/my-schedule.ts`, `modules/scheduling/src/http/presenter.ts`, `packages/contracts/src/scheduling/`, `apps/api/test/integration/redaction/matrix.test.ts`, `apps/api/test/integration/scheduling/own-writes.test.ts`, `docs/features/own-schedule-editing/contracts/openapi.yaml`

## Definition of Done

- [x] Redaction matrix passes with the new owner rows.
- [x] Integration tests: owner 200 on own work, 403 on foreign/missing/leave/non-member.
- [x] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean

## As built

- **Contract (additive).** `MyScheduleByPerson`, `MyDayViewByPerson`, `MyTimelineByPerson` gain
  `canEdit: boolean` and `projectOptions: ProjectOption[]`. The field is `projectOptions`, not
  `projects` as planned above: `MySchedule.projects` already holds the own project rows.
  `ProjectOption` is new (`ProjectRef` + `closeDate`, no existing schema carried the close date the
  form needs to filter by the start date; a project has no open date). Delta contract:
  [`../contracts/openapi.yaml`](../contracts/openapi.yaml).
- **Which projects.** A planner gets every non-leave project open today, by name (what the board's
  form offers: open, not leave). An employee gets their member projects, non-leave, open today
  (`ProjectsApi.listMemberProjects`, which answers `[]` until T04). `canEdit` is `true` on every own
  read (a planner, or the owner of their own work); «not set up» stays 404 `scheduling.not_a_resource`.
- **Redaction leak was real (AC-10).** Before T06, an owner without manage-employee-records got, on
  their own work: gesture positions past their employment end with `overflow.pastEmploymentEnd: true`
  and refusals carrying `lastBookableDate` = the end; layout previews ending past it; save results
  and past confirmations whose `shifted` / `affected` moves ran past it, marked. And `late`
  (wholly after the end) could be changed, removed, previewed and gestured. Fixed in the scheduling
  application layer with the reads' own cut-off (`employmentEndView(...).allocationsUntil`):
  `AllocationWriter.Owner` carries `allocationsUntil`; `requireOwnWork` refuses an allocation wholly
  after it as if missing; `stepUntil` / `writesUntil` / `refusalUntil` (domain `visibility.ts`) cut
  positions, previews and moves at it, clear the overflow mark and drop the last bookable day;
  `failuresSeenBy` / `shiftedSeenBy` (`application/viewer.ts`) apply them to save results and
  failures. Planners and owners with manage-employee-records see exactly what they saw before. The
  matrix fails on 24 owner rows (gesture outcomes, layout preview, save results) with the cut
  switched off.
- **Before T04.** Membership answers «no», so the 201 of an owner's create on a member project
  (and a non-empty `projectOptions` for an owner) can't be tested over HTTP yet; the repo has no
  `it.todo` style, so T04 adds that case to `apps/api/test/integration/scheduling/own-writes.test.ts`
  when it records membership. The create refusals (someone else, non-member) are covered.
