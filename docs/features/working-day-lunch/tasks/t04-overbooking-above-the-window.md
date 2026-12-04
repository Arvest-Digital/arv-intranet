---
id: T04
title: "Scheduling domain: a day is overbooked above its window (capacity + reserve), a week above capacity + reserve per day with capacity (open question 1, ruled C2)"
layer: "domain"
deps: ["T02"]
acs: ["AC-04"]
files_hint: ["modules/scheduling/src/domain/overbooking.ts", "modules/scheduling/src/domain/overbooking.test.ts", "modules/scheduling/src/domain/daily-figures.ts", "modules/scheduling/src/domain/daily-figures.test.ts", "modules/scheduling/src/domain/weekly-figures.ts", "modules/scheduling/src/domain/weekly-figures.test.ts", "modules/scheduling/src/domain/free-list.test.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "todo"
---

# T04 — Scheduling domain: a day is overbooked above its window (capacity + reserve), a week above capacity + reserve per day with capacity (open question 1, ruled C2)

> layer `domain` · estimate S · blocked by T02 (open question 1 ruled C2, 2026-12-04) · ACs AC-04

## Why

ADR-0001 C2: without it every fully laid-out day reads «Overbooked · +1h over» on every view (BRIEF F-9, F-10). The owner ruled C2 on open question 1 (2026-12-04).

## What

One rule in `overbooking.ts` (`overbookedDays`, `overbookedWeeks`, `:37-82`), `daily-figures.ts` (`isDayOverbooked`, `:33-44`) and `weekly-figures.ts` (`cellState`, `:141-158`): a day with capacity is overbooked when allocated > capacity + reserve; a leave day when it carries any work (allocated > capacity, unchanged); a day without capacity when anything is allocated (unchanged). A week when allocated > capacity + reserve × its days with capacity, or it holds an overbooked day. `DayOver.over` / `WeekOver.over` give the hours over the threshold. `DayFigures` / `WeekFigures` carry the reserve they were judged with. The reserve reaches the figures through scheduling's `EmploymentTerms` (`termsOf(resource)`). Free hours (`free-list.ts:30-53`) unchanged.

Files: `modules/scheduling/src/domain/overbooking.ts`, `modules/scheduling/src/domain/overbooking.test.ts`, `modules/scheduling/src/domain/daily-figures.ts`, `modules/scheduling/src/domain/daily-figures.test.ts`, `modules/scheduling/src/domain/weekly-figures.ts`, `modules/scheduling/src/domain/weekly-figures.test.ts`, `modules/scheduling/src/domain/free-list.test.ts`

## Definition of Done

- [ ] Domain tests: 9/8 day partly booked (not overbooked); 9h15/8 overbooked by 15 min; leave day + 1h work overbooked; holiday + work overbooked; 45/40 week of five 9h days not overbooked; a week with one 10h day overbooked naming it; free list unchanged (a 40h allocation from Monday leaves 4h free on Friday).
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
