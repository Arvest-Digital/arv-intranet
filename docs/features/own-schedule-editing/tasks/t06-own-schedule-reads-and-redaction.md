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
status: "todo"
---

# T06 — Own-schedule reads carry the editing capability and the member projects; owner rows in the redaction matrix; integration tests for owner writes

> layer `ports` · estimate M · blocked by T05 · ACs AC-03, AC-07, AC-10, AC-13

## Why

The web needs to know it may edit and which projects to offer (AC-03), without a second call per gesture; redaction must hold on the new paths (AC-10).

## What

`MyScheduleByPerson`, `MyDayViewByPerson`, `MyTimelineByPerson` gain `canEdit: boolean` and `projects: ProjectOption[]` (member projects for owners, all open projects for planners). Redaction matrix: owner without manage-employee-records sees no employment end through layout preview, gesture outcomes or save results. Integration tests under `apps/api/test/integration/scheduling/own-writes.test.ts` cover AC-04 and AC-07 over HTTP.

Files: `modules/scheduling/src/application/my-schedule.ts`, `modules/scheduling/src/http/presenter.ts`, `packages/contracts/src/scheduling/`, `apps/api/test/integration/redaction/matrix.test.ts`, `apps/api/test/integration/scheduling/own-writes.test.ts`, `docs/features/own-schedule-editing/contracts/openapi.yaml`

## Definition of Done

- [ ] Redaction matrix passes with the new owner rows.
- [ ] Integration tests: owner 200 on own work, 403 on foreign/missing/leave/non-member.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean
