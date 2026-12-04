---
id: T02
title: "Org domain: WORKING_DAY_RESERVE_MINUTES, workingDayEnd = start + capacity + 60, midnight check with the hour, ResourceTerms.reserveMinutes"
layer: "domain"
deps: ["T01"]
acs: ["AC-01", "AC-10", "AC-11"]
files_hint: ["modules/org/src/domain/employee-record.ts", "modules/org/src/domain/employee-record.test.ts", "modules/org/src/application/org-api.ts", "modules/org/src/http/presenter.test.ts", "packages/contracts/src/org/employee-records.ts", "apps/api/test/integration/org/employee-records.test.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "done"
---

# T02 — Org domain: WORKING_DAY_RESERVE_MINUTES, workingDayEnd = start + capacity + 60, midnight check with the hour, ResourceTerms.reserveMinutes

> layer `domain` · estimate S · blocked by T01 · ACs AC-01, AC-10, AC-11

## Why

ADR-0001 B1: org owns the window end and the reserve hour; scheduling reads them through `OrgApi`.

## What

`WORKING_DAY_RESERVE_MINUTES = 60` in `employee-record.ts`. `workingDayEnd` (`:91-97`) adds it; `workingDayStartViolations` (`:110-146`) compares start × days + contract + 60 × days ≤ 1440 × days, keeping the unchanged-hours skip. `ResourceTerms` (`org-api.ts:15-30`) gains `reserveMinutes`, set at `:133`. Contract and presenter keep their shape; the `workingDayEndMinute` doc comment (`packages/contracts/src/org/employee-records.ts:30-34`) says it is the window end. No migration (no database check on the start).

Files: `modules/org/src/domain/employee-record.ts`, `modules/org/src/domain/employee-record.test.ts`, `modules/org/src/application/org-api.ts`, `modules/org/src/http/presenter.test.ts`, `packages/contracts/src/org/employee-records.ts`, `apps/api/test/integration/org/employee-records.test.ts`

## Definition of Done

- [x] Domain tests: 40h/5 from 09:00 ends 18:00, 20h/5 ends 14:00, start 15:15 + 8h refused (ends 24:15), start 15:00 + 8h accepted (ends 24:00), unchanged stored hours past the new limit still save. OrgApi terms carry `reserveMinutes: 60`.
- [x] Integration: the record read gives `workingDayEndMinute: 1080` (written in `apps/api/test/integration/org/employee-records.test.ts`; ran at merge, 1183 passed)
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
- [x] `pnpm test:integration` clean (ran at merge: 38 files, 1183 tests)
