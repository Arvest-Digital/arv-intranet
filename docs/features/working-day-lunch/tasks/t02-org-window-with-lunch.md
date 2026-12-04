---
id: T02
title: "Org domain: LUNCH_MINUTES, workingDayEnd = start + capacity + lunch, midnight check with lunch, ResourceTerms.lunchMinutes"
layer: "domain"
deps: ["T01"]
acs: ["AC-01", "AC-12", "AC-13"]
files_hint: ["modules/org/src/domain/employee-record.ts", "modules/org/src/domain/employee-record.test.ts", "modules/org/src/application/org-api.ts", "modules/org/src/http/presenter.test.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "todo"
---

# T02 — Org domain: LUNCH_MINUTES, workingDayEnd = start + capacity + lunch, midnight check with lunch, ResourceTerms.lunchMinutes

> layer `domain` · estimate S · blocked by T01 · ACs AC-01, AC-12, AC-13

## Why

ADR-0001 A1: org owns the window and the lunch length; scheduling reads both through `OrgApi`.

## What

`LUNCH_MINUTES = 60` in `employee-record.ts`. `workingDayEnd` (`:91-97`) adds it; `workingDayStartViolations` (`:121-146`) compares start × days + contract + lunch × days ≤ 1440 × days, keeping the unchanged-hours skip. `ResourceTerms` (`org-api.ts:15-30`) gains `lunchMinutes`, set at `:133`. The presenter needs no change (`workingDayEndMinute` now means the window end).

Files: `modules/org/src/domain/employee-record.ts`, `modules/org/src/domain/employee-record.test.ts`, `modules/org/src/application/org-api.ts`, `modules/org/src/http/presenter.test.ts`

## Definition of Done

- [ ] Domain tests: 40h/5 from 09:00 ends 18:00, 20h/5 ends 14:00, start 15:15 + 8h refused, unchanged stored hours past 24:00 still save. OrgApi terms carry `lunchMinutes: 60`.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
