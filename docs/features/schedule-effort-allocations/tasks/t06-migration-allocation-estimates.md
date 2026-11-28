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
status: "todo"
---

# T06 — Migrate scheduling storage to start + estimate + title with segments as the stored layout; guard and drop test work allocations

> Backend core · layer `migration` · estimate L · blocked by T05 · ACs AC-01, AC-16

## Why

BRIEF D-03, D-18, D-19; ADR-0002 of this feature. Migrations are drizzle-generated (memory: migrations are drizzle-generated).

## What

`schema.ts`: `allocations` + `starts_on DATE NULL`, `starts_at_minute INT NULL`, `estimate_minutes INT NULL`, `title VARCHAR(200) NULL` (all null exactly for leave — domain invariant, no CHECK). `allocation_segments` keeps its columns and now holds one row per laid-out day. `pnpm db:generate`, then prepend a guard DO block that aborts if any non-test work allocation exists, and delete work allocations + their history (as in schedule-daily-view release-stage-3). Repository maps the new columns and writes segments in bulk; `history-snapshot.ts` accepts the new snapshot shape; seed helpers gain the fields.

Files: `modules/scheduling/src/infrastructure/schema.ts`, `modules/scheduling/src/infrastructure/drizzle-allocation-repository.ts`, `modules/scheduling/src/infrastructure/history-snapshot.ts`, `modules/scheduling/src/infrastructure/history-snapshot.test.ts`, `packages/migrations/drizzle/`, `packages/db/src/testing/seed-scheduling.ts`

## Definition of Done

- [ ] The generated migration (with the guard prepended) applies on arv_test, `pnpm db:generate` reports no changes and `pnpm db:status` is clean, the repository round-trips start/estimate/title and multi-day layouts, the snapshot decoder reads old leave snapshots and new ones, and `pnpm test:integration` passes.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
- [ ] `pnpm test:integration` passes

## Notes

Index check: the queue read is `allocations.employee_id` (existing index) ordered by `starts_on, starts_at_minute`; add an index only if the plan shows a sort on 100+ rows.
