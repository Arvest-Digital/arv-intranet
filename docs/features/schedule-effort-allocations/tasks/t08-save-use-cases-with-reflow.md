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
status: "done"
---

# T08 — Run create/change/remove and leave through the per-person reflow in one unit of work, with a per-employee lock and the past confirmation

> Backend core · layer `app` · estimate L · blocked by T05, T06, T07 · ACs AC-01, AC-03, AC-04, AC-05, AC-06, AC-17, AC-18, AC-20

## Why

BRIEF D-04–D-06, D-09–D-11, D-16, defaults «Concurrency». Ripple writes several allocations per save, so lost updates and interleaving saves for one person must be impossible.

## What

Use cases load the person's queue under a per-employee lock (`pg_advisory_xact_lock` or `SELECT … FOR UPDATE` through the repository port), check the edited allocation's version, call the aggregate, write all changed allocations (version bump each) and their history in one `UnitOfWork`. A result with `touchesPast` and no `confirmPast` returns `PastChangeNeedsConfirmation` listing the affected. Leave booking/changes reflow the person's work (D-11). Remove the overbooking/time-overlap impact from work saves. Presenter maps the new result and error.

Files: `modules/scheduling/src/application/allocations/create-allocation.ts`, `modules/scheduling/src/application/allocations/change-allocation.ts`, `modules/scheduling/src/application/allocations/remove-allocation.ts`, `modules/scheduling/src/application/allocations/conflict.ts`, `modules/scheduling/src/application/leave.ts`, `modules/scheduling/src/application/ports.ts`, `modules/scheduling/src/http/presenter.ts`, `apps/api/test/integration/scheduling/`

## Definition of Done

- [x] Integration tests show AC-03 split, AC-04/AC-05 chain moves persisted with `shifted` history, AC-06 409 confirmation listing the past neighbours then saved with confirmPast, AC-17 two concurrent saves for one person serialized with no lost update and a stale version refused with current values, leave booked over work reflowing it, and no overbooking prompt on any work save (AC-18).
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
- [x] `pnpm test:integration` passes

## Notes

Rate limit (120 changes/min/user) counts one per user action, not per shifted allocation.

### As implemented (T08)

**Use cases** (`application/allocations/`, `application/leave.ts`) run on the start + estimate aggregate and the new repository methods. `queue.ts` holds the shared steps: `loadQueue` takes the person's lock (`AllocationRepository.lockEmployee`), reads their queue (`listForEmployee`), their terms and the public holidays from the earliest date touched to two years past the latest (`HOLIDAY_HORIZON_DAYS`), and the queue's project close dates, and builds the `WorkCalendar` / `QueueContext`; `requirePastConfirmation`, `storeWrites` (`applyWrites` + `appendTerms`, one history entry per write by the saving user), `withLeaveReflow` (leave write + `recalculateQueue` from today with the new leave days, moved work `reflowed`). Everything runs in one `UnitOfWork`. New ids are UUIDv7 drawn in the application (`application/new-id.ts`, passed as `ctx.newId`).

**Lock.** `pg_advisory_xact_lock(hashtextextended('scheduling.employee:<id>', 0))`, taken first inside the unit of work, released when it commits or rolls back. No migration. Integration: two simultaneous creates for one person at the same start never overlap and keep both estimates; two changes of one allocation from the same version keep one (the other 409 with the winner's values).

**Past confirmation.** Work create, change and remove fail `PastChangeNeedsConfirmation` (409 `scheduling.past_change_needs_confirmation`, `details.affected` = every write as `AllocationMove`, the edited one first) when the aggregate's `touchesPast` is set and `confirmPast` is not. **Create is treated like change and remove** (the owner has not ruled; flagged). Leave saves ask no past confirmation: their reflow floors at today, so they never move work before today (open point for the owner).

**Endpoints.** `POST /scheduling/allocations` takes `AllocationTerms`, `PATCH` `AllocationTermsChange`, `DELETE` `AllocationTermsRemovalQuery`; create / change / leave answer `AllocationSaveResult`, remove `AllocationRemovalResult`, `GET /scheduling/allocations/{id}` `AllocationDetail`, a stale version `AllocationTermsConflictDetails`. `AllocationTermsChange` gained `endsOn` for leave (whole days, D-11): sent for work it is refused with the new rule `end_date_on_work`; a time, estimate or title sent for leave with `interval_on_leave`. `work_on_leave_project` (and the import-only rules) joined the contract's `AllocationTermsRule` and map to `scheduling.invalid_allocation`. `WorkAllocationDetail.pieces` may be empty (incomplete record). `LeaveBooking.confirm` is accepted and ignored. History reads `listTermsForAllocation`: work as one segment per laid-out day, leave as one segment; `ChangeKind` gained `split`, `shifted`, `reflowed`; `effectiveFrom` is always null. Closed-project allocations: edits refused (T05), fixed blocks in reflow.

**Web stopgap (until T14/T15).** The gateway and the board action speak the new contract: the dialog's dates + daily time become start + estimate (daily hours × weekdays of the range); a started allocation without a start in the form is not changed («cannot be changed from this form yet»); a gesture move sends only the new start; an end-edge drop sends `endsOn`, which the api refuses for work until the outcome table names an estimate; the past confirmation reuses the dialog's confirm view with empty tables and resends with `confirmPast`; history labels for the new kinds.

**Deleted:** repository `insert`, history `listForAllocation`, `decodeSnapshot` (+ the legacy segment reader and its tests), the fakes' `insert` / `listForAllocation`, `requireConfirmation` / `isEmptyImpact`, the domain `OverbookingConfirmationRequired` and its presenter, contract `Allocation`, `AllocationCreate`, `AllocationChange`, `AllocationRemovalQuery`, `AllocationRemoval`, `AllocationConflictDetails`; integration `allocations-time.test.ts` and the drop tests of `gestures.test.ts` (date-range PATCH).

**Still there, and who owes them:**
- T09: `project-closing-hook.ts` reads `findById` and writes `update` / `delete` / `append` (segment-list snapshots via `encodeSnapshot`) and takes no lock. History of a closing-trimmed work allocation written that way no longer reads (`decodeTerms` refuses old work snapshots). Should take the person's lock and use `trimAt` + `applyWrites`.
- T10: `gesture-outcomes.ts` (+ domain) reads `findById`, `loadSchedule`, `loadResource`, `bookingContext`, `impactDetails`; contract `AllocationImpact`, `WeekOver`, `WorkOnLeaveDays`, `GestureOutcomeTable`; domain `OverbookedDay` / `OverbookedWeekOfSave` / `WorkOnLeaveDays` / `TimeOverlapOfSave`; the web end-edge drop.
- T11: `import-commit.ts` writes `insertMany` + `appendMany` (old shape: such rows fail `findAllocation`, so they cannot be edited until T11).
- T12: `listInWindow`, `AllocationInWindow`, the fakes' old store, `seedAllocation`, `StoredAllocation`, `NewAllocation` (also T11), the board/day/timeline reads. The redaction fixture's `work` / `late` are now seeded by start + estimate (one segment per working day); the matrix compares their last day with `lastWorkdayFrom`.
- T14: the dialog itself (start, estimate, title, the affected list), `AllocationRule` / `AllocationRuleViolations` (still used by leave and the gesture refusal), `overbooking-tables.tsx`.
- When the last consumer moves: `allocation.ts`, `encodeSnapshot`, `AllocationRule` cleanup per the T05 notes.

**Rate limit:** each request is one user action however many allocations it shifts (no per-write counting in the use cases).
