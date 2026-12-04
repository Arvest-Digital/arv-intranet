---
id: T05
title: "requireAllocationWriter: planner or owner of a work allocation on create, change, remove, layout preview and gesture outcomes; owner reads its allocation and history"
layer: "app"
deps: ["T01"]
acs: ["AC-01", "AC-02", "AC-04", "AC-05", "AC-06", "AC-07", "AC-08", "AC-09", "AC-12"]
files_hint: ["modules/scheduling/src/application/viewer.ts", "modules/scheduling/src/application/allocations/create-allocation.ts", "modules/scheduling/src/application/allocations/change-allocation.ts", "modules/scheduling/src/application/allocations/remove-allocation.ts", "modules/scheduling/src/application/layout-preview.ts", "modules/scheduling/src/application/gesture-outcomes.ts", "modules/scheduling/src/application/get-allocation.ts", "modules/scheduling/src/application/history.ts", "modules/scheduling/src/application/allocations.test.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "todo"
---

# T05 — requireAllocationWriter: planner or owner of a work allocation on create, change, remove, layout preview and gesture outcomes; owner reads its allocation and history

> layer `app` · estimate L · blocked by T01 · ACs AC-01, AC-02, AC-04, AC-05, AC-06, AC-07, AC-08, AC-09, AC-12

## Why

ADR-0001 option 1: one write path for planners and owners.

## What

`application/viewer.ts`: `requireAllocationWriter` → `Planner | Owner { employeeId }` (via `OrgApi.employeeByLogin`), else `PermissionDenied`. Replace `requirePermission(EDIT_ALLOCATIONS)` in `create-allocation`, `change-allocation`, `remove-allocation`, `layout-preview`, `gesture-outcomes`: an owner may only target their own work; unknown or foreign id → `PermissionDenied` before version and rules checks; create also needs `ProjectsApi.isMember`. Leave and import stay planner-only. `get-allocation` and `history` also admit the owner. The past confirmation is unchanged.

Needs T01 only, not T04: scheduling's tests use fakes for other modules' facades, so T05 builds against the `ProjectsApi.isMember` signature recorded in ARCHITECTURE.md. Whichever of T04 and T05 lands second adds the method to the `ProjectsApi` tag.

Files: `modules/scheduling/src/application/viewer.ts`, `modules/scheduling/src/application/allocations/create-allocation.ts`, `modules/scheduling/src/application/allocations/change-allocation.ts`, `modules/scheduling/src/application/allocations/remove-allocation.ts`, `modules/scheduling/src/application/layout-preview.ts`, `modules/scheduling/src/application/gesture-outcomes.ts`, `modules/scheduling/src/application/get-allocation.ts`, `modules/scheduling/src/application/history.ts`, `modules/scheduling/src/application/allocations.test.ts`

## Definition of Done

- [ ] Use-case tests per AC: owner moves/resizes/retitles/creates/removes own work; foreign, missing, leave and non-member targets are `PermissionDenied` with nothing written; planner behavior unchanged; past change by owner needs `confirmPast`.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
