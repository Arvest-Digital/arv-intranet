---
id: T06
title: "Scheduling reads and writes: calendars from OrgApi lunchMinutes, free time trimmed to free capacity, LayoutPiece.minutes and DayCell.workingHours, redacted estimate by work minutes"
layer: "ports"
deps: ["T02", "T04", "T05"]
acs: ["AC-01", "AC-02", "AC-05", "AC-06", "AC-07", "AC-14"]
files_hint: ["modules/scheduling/src/application/allocations/queue.ts", "modules/scheduling/src/application/allocations/events.ts", "modules/scheduling/src/application/import-preview.ts", "modules/scheduling/src/application/day-view.ts", "modules/scheduling/src/application/timeline.ts", "modules/scheduling/src/application/board.ts", "modules/scheduling/src/application/history.ts", "modules/scheduling/src/http/presenter.ts", "modules/scheduling/src/http/day-view-presenter.ts", "packages/contracts/src/scheduling/reads.ts", "apps/api/test/integration/scheduling/timeline.test.ts", "apps/api/test/integration/redaction/matrix.test.ts", "docs/features/working-day-lunch/contracts/openapi.yaml"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "todo"
---

# T06 — Scheduling reads and writes: calendars from OrgApi lunchMinutes, free time trimmed to free capacity, LayoutPiece.minutes and DayCell.workingHours, redacted estimate by work minutes

> layer `ports` · estimate L · blocked by T02, T04, T05 · ACs AC-01, AC-02, AC-05, AC-06, AC-07, AC-14

## Why

BRIEF F-5, F-10, F-13, F-14 and ADR-0001 consequences: the window reaches every read, the web stops repeating the formula, and the redacted estimate counts work.

## What

Build every `WorkCalendar` with `resource.lunchMinutes` (`queue.ts:127`, `events.ts:107`, `import-preview.ts:195`) and `workingHoursOn` in `day-view.ts` and `timeline.ts`. Timeline free time (`timeline.ts:124-139`) trimmed from the end to the free capacity; leave fills the window (`:71-79`). `board.ts:303`, `:323` and `history.ts:71` use work minutes. Contracts: `LayoutPiece.minutes`, `DayCell.workingHours` (additive, `reads.ts`). New: `docs/features/working-day-lunch/contracts/openapi.yaml` (delta).

Files: `modules/scheduling/src/application/allocations/queue.ts`, `modules/scheduling/src/application/allocations/events.ts`, `modules/scheduling/src/application/import-preview.ts`, `modules/scheduling/src/application/day-view.ts`, `modules/scheduling/src/application/timeline.ts`, `modules/scheduling/src/application/board.ts`, `modules/scheduling/src/application/history.ts`, `modules/scheduling/src/http/presenter.ts`, `modules/scheduling/src/http/day-view-presenter.ts`, `packages/contracts/src/scheduling/reads.ts`, `apps/api/test/integration/scheduling/timeline.test.ts`, `apps/api/test/integration/redaction/matrix.test.ts`, `docs/features/working-day-lunch/contracts/openapi.yaml`

## Definition of Done

- [ ] Calendars built with `lunchMinutes` in queue, events, import preview, day view and timeline. Timeline: full day without free time, 09:00–13:00 booked gives 4h free, leave fills 09:00–18:00. Board and history cut the estimate by work minutes; redaction matrix row for a cut lunch piece. Contracts additive, openapi delta written.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean
