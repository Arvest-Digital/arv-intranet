---
id: T06
title: "Migrate scheduling storage to start + estimate + title with segments as the stored layout; guard and drop test work allocations"
layer: "migration"
deps: ["T05"]
acs: ["AC-01", "AC-16"]
files_hint: ["modules/scheduling/src/infrastructure/schema.ts", "modules/scheduling/src/infrastructure/drizzle-allocation-repository.ts", "modules/scheduling/src/infrastructure/history-snapshot.ts", "modules/scheduling/src/infrastructure/history-snapshot.test.ts", "packages/migrations/drizzle/", "packages/db/src/testing/seed-scheduling.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "done"
---

# T06 — Migrate scheduling storage to start + estimate + title with segments as the stored layout; guard and drop test work allocations

> Backend core · layer `migration` · estimate L · blocked by T05 · ACs AC-01, AC-16

## Why

BRIEF D-03, D-18, D-19; ADR-0002 of this feature. Migrations are drizzle-generated (memory: migrations are drizzle-generated).

## What

`schema.ts`: `allocations` + `starts_on DATE NULL`, `starts_at_minute INT NULL`, `estimate_minutes INT NULL`, `title VARCHAR(200) NULL` (all null exactly for leave — domain invariant, no CHECK). `allocation_segments` keeps its columns and now holds one row per laid-out day. `pnpm db:generate`, then prepend a guard DO block that aborts if any non-test work allocation exists, and delete work allocations + their history (as in schedule-daily-view release-stage-3). Repository maps the new columns and writes segments in bulk; `history-snapshot.ts` accepts the new snapshot shape; seed helpers gain the fields.

Files: `modules/scheduling/src/infrastructure/schema.ts`, `modules/scheduling/src/infrastructure/drizzle-allocation-repository.ts`, `modules/scheduling/src/infrastructure/history-snapshot.ts`, `modules/scheduling/src/infrastructure/history-snapshot.test.ts`, `packages/migrations/drizzle/`, `packages/db/src/testing/seed-scheduling.ts`

## Definition of Done

- [x] The generated migration (with the guard prepended) applies on arv_test, `pnpm db:generate` reports no changes and `pnpm db:status` is clean, the repository round-trips start/estimate/title and multi-day layouts, the snapshot decoder reads old leave snapshots and new ones, and `pnpm test:integration` passes.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
- [x] `pnpm test:integration` passes

## Notes

Index check: the queue read is `allocations.employee_id` (existing index) ordered by `starts_on, starts_at_minute`; add an index only if the plan shows a sort on 100+ rows.

### As implemented (T06)

**Migration `0008_scheduling_effort_allocations`** (drizzle-generated from `schema.ts`, journal + snapshot `meta/0008_snapshot.json`; `drizzle-kit generate` then reports no changes). Generated: `allocations` + `starts_on date`, `starts_at_minute integer`, `estimate_minutes integer`, `title varchar(200)` (all nullable, null exactly for leave, no CHECK); `allocation_history` + `split_of uuid` (the split origin of `HistoryEntry.splitOf`, AC-03; a reference, so a column, not jsonb). Hand-added before the ALTERs, as 0006 did:
1. Guard `DO` block: raises `effort allocations: work allocations still exist; delete the test work allocations first (ADR-0002)` while any `allocation_segments` row has a time (`starts_at_minute IS NOT NULL`, i.e. any work allocation). SQL can't tell test from real data, so — as in ADR-0002 and schedule-daily-view release step 0 — a person deletes the test work allocations before migrating (T23 runbook); the guard only stops a skipped step.
2. `DELETE` of history entries whose before/after snapshot holds a work segment (a time, or a legacy rate other than `full-day`): with no work allocation left they all belong to deleted test work allocations, and the new decoder refuses them. Leave history (surviving or removed leave) stays.

No new index: the queue read is `idx_allocations_employee_id`, and a person's queue is sorted in the adapter.

**Repository (`AllocationRepository`), two method sets on the same tables until T08:**
- New, on `effort-allocation.ts`: `findAllocation(id)`, `listForEmployee(employeeId)` (work and leave, by start), `applyWrites(writes, changedBy)` — stores a `QueueUpdate.writes` list: inserts with the aggregate's id and version, version-guarded updates/deletes (first miss → `AllocationVersionConflict` / `AllocationNotFound`, the caller's unit of work rolls back), segments of replaced allocations deleted in one statement and the new layouts inserted in batches. Work = terms on the row + one segment per laid-out day; leave = no terms + one whole-day segment.
- Old, on `allocation.ts` (`findById`, `listInWindow`, `insert`, `insertMany`, `update`, `delete`): unchanged; they write segments as given and leave the four new columns null. The new reader refuses such a work row as a defect.

**History (`AllocationHistoryRepository`):** new `appendTerms` / `listTermsForAllocation` (snapshots are `AllocationTerms` via `encodeTerms` / `decodeTerms`, `split_of` stored, `effective_from` null). `decodeTerms` also reads old leave snapshots (stage 3 `startsAtMinute: null` and the rate `ratePeriod: 'full-day'` shape) as leave terms on the row's project; old work snapshots are refused. The old `append` / `appendMany` / `listForAllocation` and `encodeSnapshot` / `decodeSnapshot` stay for the old use cases.

**Seed helpers:** `AllocationSeed` gains optional `startsOn`, `startsAtMinute`, `estimateMinutes`, `title`; `HistoryEntrySeed` gains `splitOf`, the new change kinds and terms-object snapshots. In-memory fakes (`application/testing.ts`) implement the new methods.

**Tests:** `history-snapshot.test.ts` (new + old leave shapes, refusals); integration `effort-repositories.test.ts` (round-trip of start/estimate/title and multi-day layouts, leave, queue order, multi-write update, stale version rolls back, history terms + `splitOf`, old leave snapshots) and `effort-allocations-migration.test.ts` (guard fires on work, leave and its history kept, work history deleted).

### Left for later tasks

- **T08:** move create/change/remove, leave and the history read (`history.ts` + presenter) onto `findAllocation` / `listForEmployee` / `applyWrites` / `appendTerms` / `listTermsForAllocation`; then delete the old repository methods, `encodeSnapshot`/`decodeSnapshot` (+ their tests and the `Segment` import), `NewAllocation`/`StoredAllocation`/`AllocationInWindow` if unused, and the fakes' old store. Per-employee lock (`listForEmployee` under `pg_advisory_xact_lock` or `FOR UPDATE`) is T08's. Dev DBs: work rows written through the old methods between T06 and T08 (estimate null, segments with a time) are test data and fail the new reader; delete them.
- **T09/T10/T11:** `project-closing-hook.ts`, `gesture-outcomes.ts`, `import-commit.ts` still use the old methods (`update`, `insertMany`).
- **T12:** board, day view, timeline, free list, capacity impact and own schedule read `listInWindow` (segment rows). Per-day work segments are valid one-day segments of the old shape, so these reads keep working on new rows; T12 adds start/estimate/title to the window read.
- **T23:** runbook step 0/1 must delete work allocations *before* `db:migrate` (the guard stops otherwise) and may drop the history clean-up SQL, which the migration now does.
