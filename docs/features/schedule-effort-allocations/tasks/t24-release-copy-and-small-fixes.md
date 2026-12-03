---
id: T24
title: "Release fixes, copy and small UI: drop «view only» for the past, show Edit on ended allocations, honest working-day hint, slimmer 1-week summary, housekeeping"
layer: "ui"
deps: ["T22"]
acs: ["AC-06", "AC-07", "AC-14"]
files_hint: ["apps/web/app/features/scheduling/components/allocation-popover.tsx", "apps/web/app/features/scheduling/components/board-grid.tsx", "apps/web/app/features/scheduling/components/board-legend.tsx", "apps/web/app/features/scheduling/routes/board.tsx", "apps/web/app/features/scheduling/components/day-bar.tsx", "apps/web/app/features/org/components/employee-record-dialog.tsx", "apps/web/app/features/org/routes/holidays.test.ts", "docs/features/resource-scheduling/contracts/openapi.yaml", "e2e/tests/scheduling/effort-allocations.spec.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S4"
status: "todo"
---

# T24 — Release fixes, copy and small UI: drop «view only» for the past, show Edit on ended allocations, honest working-day hint, slimmer 1-week summary, housekeeping

> ui · estimate M · blocked by T22 · ACs AC-06, AC-07, AC-14

## Why

Owner rulings 1, 2, 3, 11 and housekeeping in [open-questions.md](./open-questions.md#owner-rulings-2026-12-03). Past and ended bars are editable (D-09), so the copy must not say otherwise.

## What

- Q1: replace every «view only» on past weeks/days (board headers and title, banner in `board.tsx`, legend, popover «Past weeks are view only») with copy saying that changes before today ask for confirmation. The phone (`day-selection.tsx`) and own-schedule «view only» stay: they are really read-only.
- Q2: `allocation-popover.tsx` shows Edit for editors whatever `terms.ended`; the edit of a past allocation goes through the normal past-change confirmation.
- Q3: the employee-record hint says that work from today on is laid out again over the new hours and that start times stay (ADR-0001).
- Q11: the person summary cell at 1-week zoom drops the per-allocation hours list; it keeps load and state.
- Housekeeping: bump `info.version` in the base openapi (T17 `workingDayStartMinute`); remove the unused import in `holidays.test.ts`.

Files: `apps/web/app/features/scheduling/components/allocation-popover.tsx`, `apps/web/app/features/scheduling/components/board-grid.tsx`, `apps/web/app/features/scheduling/components/board-legend.tsx`, `apps/web/app/features/scheduling/routes/board.tsx`, `apps/web/app/features/scheduling/components/day-bar.tsx`, `apps/web/app/features/org/components/employee-record-dialog.tsx`, `apps/web/app/features/org/routes/holidays.test.ts`, `docs/features/resource-scheduling/contracts/openapi.yaml`, `e2e/tests/scheduling/effort-allocations.spec.ts`

## Definition of Done

- [ ] Unit tests and T22 e2e assert the new copy, Edit on an ended allocation (opens the form; save into the past asks to confirm), and the 1-week summary without the list
- [ ] `pnpm lint` has no warning from `holidays.test.ts`
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes
