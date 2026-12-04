---
id: T05
title: "Add scheduling.allocation_segments.work_minutes (nullable) and its backfill through drizzle-generated migrations; adapter and history snapshot"
layer: "migration"
deps: ["T03"]
acs: ["AC-05", "AC-11"]
files_hint: ["modules/scheduling/src/infrastructure/schema.ts", "modules/scheduling/src/infrastructure/drizzle-allocation-repository.ts", "modules/scheduling/src/infrastructure/history-snapshot.ts", "modules/scheduling/src/infrastructure/history-snapshot.test.ts", "packages/migrations/drizzle/", "apps/api/test/integration/scheduling/work-minutes-migration.test.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "todo"
---

# T05 — Add scheduling.allocation_segments.work_minutes (nullable) and its backfill through drizzle-generated migrations; adapter and history snapshot

> layer `migration` · estimate M · blocked by T03 · ACs AC-05, AC-11

## Why

ADR-0001 B1: stored work minutes keep every existing piece's load and keep the past from moving.

## What

`workMinutes: integer()` on `allocationSegments` (`schema.ts:47-67`), nullable, null for leave. `pnpm db:generate` → ADD COLUMN; `drizzle-kit generate --custom` → backfill `work_minutes = ends_at_minute - starts_at_minute WHERE starts_at_minute IS NOT NULL AND work_minutes IS NULL`. The adapter reads and writes it; history snapshots carry it (old snapshots read without it). New: `apps/api/test/integration/scheduling/work-minutes-migration.test.ts`.

Files: `modules/scheduling/src/infrastructure/schema.ts`, `modules/scheduling/src/infrastructure/drizzle-allocation-repository.ts`, `modules/scheduling/src/infrastructure/history-snapshot.ts`, `modules/scheduling/src/infrastructure/history-snapshot.test.ts`, `packages/migrations/drizzle/`, `apps/api/test/integration/scheduling/work-minutes-migration.test.ts`

## Definition of Done

- [ ] ADD COLUMN by `pnpm db:generate`, backfill by `drizzle-kit generate --custom`; `pnpm db:generate` then reports no changes, `pnpm db:migrate` and `pnpm db:status` clean. Adapter writes and reads `work_minutes`, falls back to the wall length on null. Integration test: backfill gives the wall length, leave stays null.
- [ ] `pnpm test:integration` clean
