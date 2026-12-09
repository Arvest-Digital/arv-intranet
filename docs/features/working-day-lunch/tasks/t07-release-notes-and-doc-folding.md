---
id: T07
title: "Release notes and runbook (deploy order, count of records past 24:00), fold the openapi delta and ARCHITECTURE.md"
layer: "docs"
deps: ["T06"]
acs: []
files_hint: ["docs/features/working-day-lunch/release.md", "docs/features/resource-scheduling/contracts/openapi.yaml", "ARCHITECTURE.md"]
owner: "TBD lead"
estimate: "S"
stage: "S3"
status: "done"
---

# T07 — Release notes and runbook (deploy order, count of records past 24:00), fold the openapi delta and ARCHITECTURE.md

> layer `docs` · estimate S · blocked by T06 · ACs —

## Why

Everyone's working hours on the board change at release, and stored queues keep ending at 17:00 until touched (open question 2, ruled 2026-12-04: no re-layout at release).

## What

New: `docs/features/working-day-lunch/release.md`: deploy api and web back to back (no migration); a read-only query counting records whose start + capacity + 60 passes 24:00 (open question 3); what planners see on stored queues until the next save or event (17:00 ends, 17:00–18:00 free on the timeline, pulls stopping at stored day ends); no re-layout at release (open question 2). Release notes for planners and employees (the extra hour, capacity unchanged, how a 9h day reads). Fold the openapi delta into the base and the delta into ARCHITECTURE.md.

Files: `docs/features/working-day-lunch/release.md`, `docs/features/resource-scheduling/contracts/openapi.yaml`, `ARCHITECTURE.md`

## Definition of Done

- [x] Runbook lists the deploy order and the count of records past 24:00.
- [ ] Release notes reviewed by the owner.
- [x] Openapi delta folded; `info.version` bumped.

## As built

- **`../release.md`**: deploy api then web back to back with `pnpm --filter … run deploy` (no migration, `db:status` must show nothing pending); a read-only SQL count (`BEGIN READ ONLY … ROLLBACK`) of employee records whose start + contract ÷ distinct working days + 60 passes 24:00, compared in whole minutes × days as the org domain does, with two breakdowns (employed today; already past by capacity alone) and a per-record list for the owner; a smoke check; a table of how stored queues look until their next save or event (17:00 ends, 17:00–18:00 free on the timeline, 8/8 fills 8/9 of a day-view cell, pulls stop at the first stored day end; no re-layout, open question 2); the import-preview limitation (B-2); what each half-deployed state looks like and the rollback order; release notes for planners and employees (draft, waiting for the owner). The leave block's «9h» label (T06 finding) is stated in the planner notes as shipped.
- **Base contract** `../../resource-scheduling/contracts/openapi.yaml` 0.2.0 → **0.3.0**, with a fold note and a changelog line in its header (`.claude/rules/openapi.md`: no bump without one). Folded: `DayCell.workingHours` (required); the window in the `info` description, `TimelinePersonRow.workingHours` / `freeTime`, `EmployeeRecord.workingDayEndMinute` (not cut at 24:00, as org computes it), the org midnight rule on create / update / `WorkingDayStartMinute`; the operations' `x-stage`. Also folded, though the delta held only T03's shape change: T04's overbooking rule in `CellState`, `BoardCell` and `DayOver.overMinutes` (above the window). Every `DayCell` example carries `workingHours`; record and timeline examples moved to the 18:00 / 17:00 window ends. The delta's header says it is folded. Parsed with Ruby's YAML (no spectral installed).
- **ARCHITECTURE.md**: the org catalog row, the timeline row and the «Working hours and overbooking» paragraph now describe what was built (builders that pass the reserve, `overbookingThreshold`, the preview at reserve 0 and B-2, the org hint's web copy of the 60); the contract pointer names the 0.3.0 fold. **CONTEXT.md**: «daily capacity», «overbooking» and «working hours» state the current rule, the pre-feature rule as history.
- `pnpm lint` clean; `spectral` is not installed, so the contract was not linted.

