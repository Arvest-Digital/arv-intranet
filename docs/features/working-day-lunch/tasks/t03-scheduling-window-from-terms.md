---
id: T03
title: "Scheduling: work calendar and working hours = start + capacity + reserve from OrgApi terms (cut at 24:00) in every calendar; DayCell.workingHours on the wire"
layer: "app"
deps: ["T02"]
acs: ["AC-01", "AC-02", "AC-05", "AC-06", "AC-07", "AC-08", "AC-09"]
files_hint: ["modules/scheduling/src/domain/work-calendar.ts", "modules/scheduling/src/domain/work-calendar.test.ts", "modules/scheduling/src/domain/working-hours.ts", "modules/scheduling/src/domain/working-hours.test.ts", "modules/scheduling/src/domain/layout.test.ts", "modules/scheduling/src/application/allocations/queue.ts", "modules/scheduling/src/application/allocations/events.ts", "modules/scheduling/src/application/schedule-reflow-hook.ts", "modules/scheduling/src/application/import-preview.ts", "modules/scheduling/src/application/timeline.ts", "modules/scheduling/src/application/day-view.ts", "modules/scheduling/src/http/day-view-presenter.ts", "packages/contracts/src/scheduling/reads.ts", "apps/api/test/integration/scheduling/timeline.test.ts", "apps/api/test/integration/scheduling/day-view.test.ts", "docs/features/working-day-lunch/contracts/openapi.yaml"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "todo"
---

# T03 — Scheduling: work calendar and working hours = start + capacity + reserve from OrgApi terms (cut at 24:00) in every calendar; DayCell.workingHours on the wire

> layer `app` · estimate M · blocked by T02 · ACs AC-01, AC-02, AC-05, AC-06, AC-07, AC-08, AC-09

## Why

BRIEF F-5–F-7, D-04: every layout, gesture, reflow and timeline read goes through `workingSlotOn` or `workingHoursOn`; widening those two widens everything, as the ruling asks («no special logic»). ADR-0001 D1: the day view gets its window from the api.

## What

`WorkCalendar` gains `reserveMinutes`; `workingSlotOn` (`work-calendar.ts:39-48`) ends at start + capacity + reserve, cut at 24:00. `workingHoursOn` (`working-hours.ts:31-40`) takes the reserve and is cut at 24:00. Every builder passes `resource.reserveMinutes`: `queue.ts:124-133`, `events.ts:104-110` (`calendarOf`, both sides in `schedule-reflow-hook.ts:75-95`), `import-preview.ts:195-206`, `timeline.ts:124`. Day view: each `DayCell` gets `workingHours` (the window, null without one); contract `DayCell.workingHours` additive (`reads.ts:189-202`), presenter, openapi delta. Nothing else in layout, reflow or gesture outcomes changes.

Files: `modules/scheduling/src/domain/work-calendar.ts`, `modules/scheduling/src/domain/work-calendar.test.ts`, `modules/scheduling/src/domain/working-hours.ts`, `modules/scheduling/src/domain/working-hours.test.ts`, `modules/scheduling/src/domain/layout.test.ts`, `modules/scheduling/src/application/allocations/queue.ts`, `modules/scheduling/src/application/allocations/events.ts`, `modules/scheduling/src/application/schedule-reflow-hook.ts`, `modules/scheduling/src/application/import-preview.ts`, `modules/scheduling/src/application/timeline.ts`, `modules/scheduling/src/application/day-view.ts`, `modules/scheduling/src/http/day-view-presenter.ts`, `packages/contracts/src/scheduling/reads.ts`, `apps/api/test/integration/scheduling/timeline.test.ts`, `apps/api/test/integration/scheduling/day-view.test.ts`, `docs/features/working-day-lunch/contracts/openapi.yaml`

## Definition of Done

- [ ] Domain tests: «Mon 09:00 + 10h» → Mon 09:00–18:00, Tue 09:00–10:00; BRIEF §4 D-02 example (Mon 10–18, Tue 09–18, Wed 09–12); 20h/5 full day 09:00–14:00; window cut at 24:00; `estimateUntil(layout(...).end) === estimate`; a gesture end at 18:00 gives 9h. Integration: timeline band 09:00–18:00, leave fills it, a day booked 09:00–17:00 shows 17:00–18:00 free; day view cells carry `workingHours`. Contracts additive, openapi delta written. Existing scheduling tests updated from 17:00 to 18:00 where they assert a full day.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean
