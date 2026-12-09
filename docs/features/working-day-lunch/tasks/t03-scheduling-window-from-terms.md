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
status: "done"
---

# T03 — Scheduling: work calendar and working hours = start + capacity + reserve from OrgApi terms (cut at 24:00) in every calendar; DayCell.workingHours on the wire

> layer `app` · estimate M · blocked by T02 · ACs AC-01, AC-02, AC-05, AC-06, AC-07, AC-08, AC-09

## Why

BRIEF F-5–F-7, D-04: every layout, gesture, reflow and timeline read goes through `workingSlotOn` or `workingHoursOn`; widening those two widens everything, as the ruling asks («no special logic»). ADR-0001 D1: the day view gets its window from the api.

## What

`WorkCalendar` gains `reserveMinutes`; `workingSlotOn` (`work-calendar.ts:39-48`) ends at start + capacity + reserve, cut at 24:00. `workingHoursOn` (`working-hours.ts:31-40`) takes the reserve and is cut at 24:00. Every builder passes `resource.reserveMinutes`: `queue.ts:124-133`, `events.ts:104-110` (`calendarOf`, both sides in `schedule-reflow-hook.ts:75-95`), `import-preview.ts:195-206`, `timeline.ts:124`. Day view: each `DayCell` gets `workingHours` (the window, null without one); contract `DayCell.workingHours` additive (`reads.ts:189-202`), presenter, openapi delta. Nothing else in layout, reflow or gesture outcomes changes.

Files: `modules/scheduling/src/domain/work-calendar.ts`, `modules/scheduling/src/domain/work-calendar.test.ts`, `modules/scheduling/src/domain/working-hours.ts`, `modules/scheduling/src/domain/working-hours.test.ts`, `modules/scheduling/src/domain/layout.test.ts`, `modules/scheduling/src/application/allocations/queue.ts`, `modules/scheduling/src/application/allocations/events.ts`, `modules/scheduling/src/application/schedule-reflow-hook.ts`, `modules/scheduling/src/application/import-preview.ts`, `modules/scheduling/src/application/timeline.ts`, `modules/scheduling/src/application/day-view.ts`, `modules/scheduling/src/http/day-view-presenter.ts`, `packages/contracts/src/scheduling/reads.ts`, `apps/api/test/integration/scheduling/timeline.test.ts`, `apps/api/test/integration/scheduling/day-view.test.ts`, `docs/features/working-day-lunch/contracts/openapi.yaml`

## Definition of Done

- [x] Domain tests: «Mon 09:00 + 10h» → Mon 09:00–18:00, Tue 09:00–10:00; BRIEF §4 D-02 example (Mon 10–18, Tue 09–18, Wed 09–12); 20h/5 full day 09:00–14:00; window cut at 24:00; `estimateUntil(layout(...).end) === estimate`; a gesture end at 18:00 gives 9h. Integration: timeline band 09:00–18:00, leave fills it, a day booked 09:00–17:00 shows 17:00–18:00 free; day view cells carry `workingHours` (written; run at merge). Contracts additive, openapi delta written. Existing scheduling tests updated from 17:00 to 18:00 where they assert a full day.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
- [x] `pnpm test:integration` clean (ran at merge: 1191 passed; one unrelated flaky host timing test, see findings G-4)

## As built

- `WorkCalendar.reserveMinutes`; `workingSlotOn` = start + whole minutes of capacity + reserve, cut at 24:00. A day with no whole minute of capacity (weekend, holiday, zero hours) still has no slot: the reserve is added only to a day with capacity. `workingHours(start, capacity, reserve)` and `workingHoursOn(…, start, reserve)` are cut at 24:00 too.
- Every builder passes org's `ResourceTerms.reserveMinutes`: `queue.ts` (`loadQueue`), `events.ts` (`calendarOf` takes it), `schedule-reflow-hook.ts` (both sides of a terms change use the person's current `reserveMinutes`: `EmployeeTerms` carries no reserve, and it is one org constant), `timeline.ts`, `day-view.ts`.
- `DayViewCell.workingHours` (application) and `DayCell.workingHours: TimeSpan | null` (contract, additive, required): the window on days with capacity as the viewer sees it, so null on non-working days, for an incomplete record and after a hidden employment end; a leave day keeps it. On the timeline it equals the row's `workingHours`. `markTimeOverlaps` takes a `hoursOf` function. `TimeSpan` moved above `DayCell` in `reads.ts`.
- Delta contract: `../contracts/openapi.yaml` (`DayCell` replaced, four reads marked CHANGED additive).
- Tests: domain mechanics suites that pin reflow, gestures and the aggregate (`reflow.test.ts`, `gesture-outcomes.test.ts`, `effort-allocation.test.ts`) keep a calendar with `reserveMinutes: 0` (09:00–17:00) so their scenarios stay as written; the window itself is covered in `work-calendar.test.ts`, `working-hours.test.ts`, `layout.test.ts`, `import-queue.test.ts` and one gesture case at 60. Application and integration tests run on org's terms (60): full days there are now 9 h of work.
- Not changed: `apps/web` reads nothing new yet (T05); its `test-data.ts` fixture fills `workingHours` so it typechecks.
- **Open — import preview.** `import-preview.ts` lays out the queue of records the import would create; no `ResourceTerms` exist for them yet, so nothing carries org's reserve and the docs name no other source. The preview keeps laying out without the reserve (`PREVIEW_RESERVE_MINUTES = 0`), while the confirmed import lays out over org's terms with it: for the same file the preview's row ends differ from what is stored (pinned in `import-commit.test.ts` and `apps/api/test/integration/scheduling/import.test.ts`). Needs a ruling on where the preview takes the reserve from.
