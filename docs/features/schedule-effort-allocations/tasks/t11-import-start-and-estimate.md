---
id: T11
title: "Accept start date, start time, estimate and optional title per import row; refuse range and interval rows"
layer: "app"
deps: ["T08"]
acs: ["AC-22"]
files_hint: ["modules/scheduling/src/domain/import-rows.ts", "modules/scheduling/src/domain/csv.ts", "modules/scheduling/src/application/import-preview.ts", "modules/scheduling/src/application/import-commit.ts", "apps/api/test/integration/scheduling/import.test.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "done"
---

# T11 — Accept start date, start time, estimate and optional title per import row; refuse range and interval rows

> Backend core · layer `app` · estimate S · blocked by T08 · ACs AC-22

## Why

BRIEF default «Import». The import is one-time, but its parser must match the model or a re-run on a fresh environment breaks.

## What

`import-rows.ts` / `csv.ts`: new columns; preview lays rows out through `layout` and the person's queue in file order (ripple applies); commit writes through the same path as T08.

Files: `modules/scheduling/src/domain/import-rows.ts`, `modules/scheduling/src/domain/csv.ts`, `modules/scheduling/src/application/import-preview.ts`, `modules/scheduling/src/application/import-commit.ts`, `apps/api/test/integration/scheduling/import.test.ts`

## Definition of Done

- [x] Preview and commit tests accept start/estimate/title rows, show the laid-out end per row, refuse range and interval rows with an explanation, and the integration test reads the stored layout.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
- [x] `pnpm test:integration` passes

## Notes

Lowest priority of S1: can ship after the UI if time is short.

### As implemented (T11)

**Format** (`domain/import-rows.ts`): work rows give `Start` (date), `Start time`, `Estimate` (hours) and an optional `Title`; leave rows give `Start` and `End` only. `End` is no longer a required column. A work row with an `End` date (range), an `End time` (daily interval) or `Hours` / `Per` (rate) is refused with an explanation (`RANGE_ROW_MESSAGE`, `INTERVAL_ROW_MESSAGE`, `RATE_ROW_MESSAGE`); a missing start time or estimate is `empty_hours`. `checkImport` now checks cells only; `ImportAllocation` is `ImportWorkRow | ImportLeaveRow`.

**Layout** (`domain/import-queue.ts`, new): `queueImport` lays one person's rows out through their queue with the aggregate's own commands — leave first (`bookLeave`, so work skips every leave day the file books), then work in file order (`createWorkAllocation`: split and ripple apply, a later row can move or split an earlier one). Rule breaks (15-minute steps, estimate > 0, title ≤ 200, start in the employment period, start not after a reused project's close date; leave: end before start, employment period, close date) are worded per row. Many writes on one allocation fold into one; an allocation the import creates is inserted at version 1 with one `imported` entry holding its final terms (moves inside the import are not recorded, `splitOf` null). Per-row result: laid-out start, computed end, parts (split), needs attention (past employment end / close date, or no working time).

**Preview** (`application/import-preview.ts`): runs `queueImport` on each new record's terms (org's default working-day start) and the holidays up to `HOLIDAY_HORIZON_DAYS` past the last date, on placeholder ids. `ImportPreview` gained `rows` (contract `ImportPreviewRow`, openapi delta here); `allocationsToCreate` counts split parts; `overbookedWeeks` is always empty (D-16). Past rows are imported without the past confirmation: the preview is the confirmation (AC-30).

**Commit** (`application/import-commit.ts`): after `importRecords` / `importProjects`, per person: `loadQueue` (their lock, queue, terms, holidays — same unit of work), `queueImport(importQueueOf(queue), …)`, `storeNewWrites` — the T08 save path. One `applyWrites` per person.

**Open:** `AllocationRepository.insertMany`, `AllocationHistoryRepository.appendMany`, `NewAllocation` (ports) and their adapters / fakes / repository tests are now unused by production code — left in place to avoid colliding with parallel T09/T10 edits; remove in a cleanup. An incomplete record's work is stored with no segments (as the manual create does), so it does not show on window reads until the record gets hours. The web import page lists the new columns but does not render `rows` yet.
