---
id: T09
title: "Reflow on events: holidays and employee terms through a host-wired org hook, project close and employment end trimming estimates, needs-attention overflow"
layer: "app"
deps: ["T08"]
acs: ["AC-07", "AC-08"]
files_hint: ["modules/org/src/application/ports.ts", "modules/org/src/application/holidays/", "modules/org/src/application/employee-records/", "modules/scheduling/src/application/capacity-impact-check.ts", "modules/scheduling/src/application/project-closing-hook.ts", "modules/projects/src/application/ports.ts", "apps/api/src/composition.ts", "ARCHITECTURE.md"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "todo"
---

# T09 — Reflow on events: holidays and employee terms through a host-wired org hook, project close and employment end trimming estimates, needs-attention overflow

> Backend core · layer `app` · estimate L · blocked by T08 · ACs AC-07, AC-08

## Why

BRIEF D-07, D-08, D-17. org and projects can't call scheduling (no cycle, resource-scheduling ADR-0007), so events reach it through ports owned by org/projects and implemented by scheduling, wired in the host.

## What

Replace org's read-only `CapacityImpactCheck` with `ScheduleReflowHook {preview, apply}` (owned by org, called inside the org unit of work for holiday add/remove and terms change: contract, working days, working-day start, employment end); scheduling implements it: reflow affected people from today (floor, D-08), `reflowed` history attributed to the changer. Adapt `ProjectClosingHook` and the employment-end path to trim estimates at the date (`trimmed`). preview returns «N allocations of M people will move» for the org dialogs. Wire in `composition.ts`; update ARCHITECTURE.md (ports section; module graph unchanged).

Files: `modules/org/src/application/ports.ts`, `modules/org/src/application/holidays/`, `modules/org/src/application/employee-records/`, `modules/scheduling/src/application/capacity-impact-check.ts`, `modules/scheduling/src/application/project-closing-hook.ts`, `modules/projects/src/application/ports.ts`, `apps/api/src/composition.ts`, `ARCHITECTURE.md`

## Definition of Done

- [ ] Integration tests through the real composition root show a holiday added next Tuesday reflowing every affected person from that day with past parts unchanged, a working-day start change reflowing from today, closing a project trimming estimates at the close date, an employment end trimming, and a reflow overflowing a close date marked needs attention; `pnpm check:modules` passes.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
- [ ] `pnpm test:integration` passes

## Notes

A holiday change can touch all ~100 people: one transaction, batch writes; measure it against the 500 ms save NFR and note the number.
