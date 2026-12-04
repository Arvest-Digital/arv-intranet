---
id: T01
title: "Accept ADR-0001 (window and lunch owned by org, lunch once per day, work minutes per piece); update ARCHITECTURE.md, CONTEXT.md and supersede pointers"
layer: "docs"
deps: []
acs: ["AC-01", "AC-02", "AC-03", "AC-04"]
files_hint: ["docs/features/working-day-lunch/adr/0001-widen-the-working-window-by-a-lunch-hour-and-store-work-minutes-per-piece.md", "ARCHITECTURE.md", "CONTEXT.md", "docs/features/schedule-daily-view/PRD.md", "docs/features/schedule-daily-view/BRIEF.md", "docs/features/schedule-effort-allocations/BRIEF.md", "docs/features/schedule-effort-allocations/adr/0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "todo"
---

# T01 — Accept ADR-0001 (window and lunch owned by org, lunch once per day, work minutes per piece); update ARCHITECTURE.md, CONTEXT.md and supersede pointers

> layer `docs` · estimate S · blocked by none · ACs AC-01, AC-02, AC-03, AC-04

## Why

BRIEF D-01–D-08: the window, the lunch rule and a new column are structural; the owner reviews them before code. Open question 1 settles the rule T03 builds.

## What

Owner reviews ADR-0001 → Accepted (or amended), ruling on open question 1. ARCHITECTURE.md: `org` catalog row names the window (start + capacity + lunch, `LUNCH_MINUTES` on the employee record, `ResourceTerms.lunchMinutes`); «Scheduling reads» says the timeline band and day cells are the window; Data notes `allocation_segments.work_minutes`. Module graph unchanged. CONTEXT.md «working hours» amended («start + daily capacity + one hour of lunch»). «Superseded by working-day-lunch» pointers on the five items of BRIEF §4.

Files: `docs/features/working-day-lunch/adr/0001-widen-the-working-window-by-a-lunch-hour-and-store-work-minutes-per-piece.md`, `ARCHITECTURE.md`, `CONTEXT.md`, `docs/features/schedule-daily-view/PRD.md`, `docs/features/schedule-daily-view/BRIEF.md`, `docs/features/schedule-effort-allocations/BRIEF.md`, `docs/features/schedule-effort-allocations/adr/0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md`

## Definition of Done

- [ ] ADR-0001 Accepted, with open question 1 ruled or the default confirmed. ARCHITECTURE.md describes the window (start + capacity + lunch, from OrgApi terms) and `work_minutes`; `pnpm check:modules` passes with the graph unchanged. CONTEXT.md «working hours» amended. Supersede pointers on the items of BRIEF §4.
