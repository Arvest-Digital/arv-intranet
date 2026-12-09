---
id: T01
title: "Accept ADR-0001 (window = start + capacity + 60, owned by org; overbooking above the window); update ARCHITECTURE.md, CONTEXT.md and supersede pointers"
layer: "docs"
deps: []
acs: ["AC-01", "AC-03", "AC-04"]
files_hint: ["docs/features/working-day-lunch/adr/0001-widen-the-working-window-by-one-hour-capacity-unchanged.md", "ARCHITECTURE.md", "CONTEXT.md", "docs/features/schedule-daily-view/PRD.md", "docs/features/schedule-daily-view/BRIEF.md", "docs/features/schedule-effort-allocations/BRIEF.md", "docs/features/schedule-effort-allocations/adr/0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "done"
---

# T01 — Accept ADR-0001 (window = start + capacity + 60, owned by org; overbooking above the window); update ARCHITECTURE.md, CONTEXT.md and supersede pointers

> layer `docs` · estimate S · blocked by none (open question 1 ruled C2, 2026-12-04) · ACs AC-01, AC-03, AC-04

## Why

BRIEF D-01–D-08 and the owner ruling of 2026-12-04: the window rule changes the working-hours definition that three earlier features rely on, and the overbooking threshold is an owner call (open question 1).

## What

Owner reviews ADR-0001 → Accepted (or amended), ruling on open question 1 (C1 or C2). ARCHITECTURE.md: `org` catalog row names the window (start + capacity + 60, `WORKING_DAY_RESERVE_MINUTES` on the employee record, `ResourceTerms.reserveMinutes`); «Scheduling reads» says the timeline band and day cells are the window and `DayCell.workingHours` is sent. Module graph unchanged. CONTEXT.md: «working hours» amended (start + daily capacity + one reserve hour), «overbooking» amended to the rule ruled on, «daily capacity» unchanged. «Superseded by working-day-lunch» pointers on the items of BRIEF §4.

Files: `docs/features/working-day-lunch/adr/0001-widen-the-working-window-by-one-hour-capacity-unchanged.md`, `ARCHITECTURE.md`, `CONTEXT.md`, `docs/features/schedule-daily-view/PRD.md`, `docs/features/schedule-daily-view/BRIEF.md`, `docs/features/schedule-effort-allocations/BRIEF.md`, `docs/features/schedule-effort-allocations/adr/0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md`

## Definition of Done

- [x] ADR-0001 Accepted with open question 1 ruled or the default confirmed. ARCHITECTURE.md describes the window and where it comes from; `pnpm check:modules` passes with the graph unchanged. CONTEXT.md «working hours» and «overbooking» amended. Supersede pointers on every item of BRIEF §4.
