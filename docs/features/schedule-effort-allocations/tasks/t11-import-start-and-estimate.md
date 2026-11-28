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
status: "todo"
---

# T11 — Accept start date, start time, estimate and optional title per import row; refuse range and interval rows

> Backend core · layer `app` · estimate S · blocked by T08 · ACs AC-22

## Why

BRIEF default «Import». The import is one-time, but its parser must match the model or a re-run on a fresh environment breaks.

## What

`import-rows.ts` / `csv.ts`: new columns; preview lays rows out through `layout` and the person's queue in file order (ripple applies); commit writes through the same path as T08.

Files: `modules/scheduling/src/domain/import-rows.ts`, `modules/scheduling/src/domain/csv.ts`, `modules/scheduling/src/application/import-preview.ts`, `modules/scheduling/src/application/import-commit.ts`, `apps/api/test/integration/scheduling/import.test.ts`

## Definition of Done

- [ ] Preview and commit tests accept start/estimate/title rows, show the laid-out end per row, refuse range and interval rows with an explanation, and the integration test reads the stored layout.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
- [ ] `pnpm test:integration` passes

## Notes

Lowest priority of S1: can ship after the UI if time is short.
