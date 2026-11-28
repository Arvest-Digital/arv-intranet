---
id: T08
title: "Run create/change/remove and leave through the per-person reflow in one unit of work, with a per-employee lock and the past confirmation"
layer: "app"
deps: ["T05", "T06", "T07"]
acs: ["AC-01", "AC-03", "AC-04", "AC-05", "AC-06", "AC-17", "AC-18", "AC-20"]
files_hint: ["modules/scheduling/src/application/allocations/create-allocation.ts", "modules/scheduling/src/application/allocations/change-allocation.ts", "modules/scheduling/src/application/allocations/remove-allocation.ts", "modules/scheduling/src/application/allocations/conflict.ts", "modules/scheduling/src/application/leave.ts", "modules/scheduling/src/application/ports.ts", "modules/scheduling/src/http/presenter.ts", "apps/api/test/integration/scheduling/"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "todo"
---

# T08 — Run create/change/remove and leave through the per-person reflow in one unit of work, with a per-employee lock and the past confirmation

> Backend core · layer `app` · estimate L · blocked by T05, T06, T07 · ACs AC-01, AC-03, AC-04, AC-05, AC-06, AC-17, AC-18, AC-20

## Why

BRIEF D-04–D-06, D-09–D-11, D-16, defaults «Concurrency». Ripple writes several allocations per save, so lost updates and interleaving saves for one person must be impossible.

## What

Use cases load the person's queue under a per-employee lock (`pg_advisory_xact_lock` or `SELECT … FOR UPDATE` through the repository port), check the edited allocation's version, call the aggregate, write all changed allocations (version bump each) and their history in one `UnitOfWork`. A result with `touchesPast` and no `confirmPast` returns `PastChangeNeedsConfirmation` listing the affected. Leave booking/changes reflow the person's work (D-11). Remove the overbooking/time-overlap impact from work saves. Presenter maps the new result and error.

Files: `modules/scheduling/src/application/allocations/create-allocation.ts`, `modules/scheduling/src/application/allocations/change-allocation.ts`, `modules/scheduling/src/application/allocations/remove-allocation.ts`, `modules/scheduling/src/application/allocations/conflict.ts`, `modules/scheduling/src/application/leave.ts`, `modules/scheduling/src/application/ports.ts`, `modules/scheduling/src/http/presenter.ts`, `apps/api/test/integration/scheduling/`

## Definition of Done

- [ ] Integration tests show AC-03 split, AC-04/AC-05 chain moves persisted with `shifted` history, AC-06 409 confirmation listing the past neighbours then saved with confirmPast, AC-17 two concurrent saves for one person serialized with no lost update and a stale version refused with current values, leave booked over work reflowing it, and no overbooking prompt on any work save (AC-18).
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
- [ ] `pnpm test:integration` passes

## Notes

Rate limit (120 changes/min/user) counts one per user action, not per shifted allocation.
