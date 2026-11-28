---
id: T03
title: "Lay out an estimate over a person's working time: work calendar (hours, non-working days, holidays, leave, employment) and layout/estimateUntil in scheduling/domain"
layer: "domain"
deps: ["T01"]
acs: ["AC-01", "AC-02"]
files_hint: ["modules/scheduling/src/domain/work-calendar.ts", "modules/scheduling/src/domain/work-calendar.test.ts", "modules/scheduling/src/domain/layout.ts", "modules/scheduling/src/domain/layout.test.ts", "modules/scheduling/src/domain/working-hours.ts", "modules/scheduling/src/domain/capacity.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "todo"
---

# T03 — Lay out an estimate over a person's working time: work calendar (hours, non-working days, holidays, leave, employment) and layout/estimateUntil in scheduling/domain

> Backend core · layer `domain` · estimate M · blocked by T01 · ACs AC-01, AC-02

## Why

BRIEF D-01, D-02, D-13, D-14. The layout is the single definition of where an allocation's hours fall; reads keep using the stored per-day pieces.

## What

`work-calendar.ts`: free working slots per day from `working-hours.ts` + `capacity.ts` (working days, holidays, leave days, employment bounds). `layout.ts`: `layout(start, estimateMinutes, calendar)` → ordered day pieces `{date, startsAtMinute, endsAtMinute}` and the end instant; `estimateUntil(start, end, calendar)` for resize; `snap(instant, scale)` for the three view steps. Pure, integer minutes, 15-minute grid (ADR-0009).

Files: `modules/scheduling/src/domain/work-calendar.ts`, `modules/scheduling/src/domain/work-calendar.test.ts`, `modules/scheduling/src/domain/layout.ts`, `modules/scheduling/src/domain/layout.test.ts`, `modules/scheduling/src/domain/working-hours.ts`, `modules/scheduling/src/domain/capacity.ts`

## Definition of Done

- [ ] Rule-table tests pass: AC-01 (Mon 10:00 + 20 h over 09–17 → 7/8/5 h, end Wed 14:00), AC-02 rows skipping weekend, holiday, leave day, non-working weekday and a part-timer's 6 h 24 min day, estimateUntil being the inverse of layout, and snap for day/hour/15-min; lint + typecheck clean.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Past employment end the layout keeps going and flags the overflow (needs attention, D-17) instead of stopping.
