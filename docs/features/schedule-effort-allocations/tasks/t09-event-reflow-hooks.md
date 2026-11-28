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
status: "done"
---

# T09 — Reflow on events: holidays and employee terms through a host-wired org hook, project close and employment end trimming estimates, needs-attention overflow

> Backend core · layer `app` · estimate L · blocked by T08 · ACs AC-07, AC-08

## Why

BRIEF D-07, D-08, D-17. org and projects can't call scheduling (no cycle, resource-scheduling ADR-0007), so events reach it through ports owned by org/projects and implemented by scheduling, wired in the host.

## What

Replace org's read-only `CapacityImpactCheck` with `ScheduleReflowHook {preview, apply}` (owned by org, called inside the org unit of work for holiday add/remove and terms change: contract, working days, working-day start, employment end); scheduling implements it: reflow affected people from today (floor, D-08), `reflowed` history attributed to the changer. Adapt `ProjectClosingHook` and the employment-end path to trim estimates at the date (`trimmed`). preview returns «N allocations of M people will move» for the org dialogs. Wire in `composition.ts`; update ARCHITECTURE.md (ports section; module graph unchanged).

Files: `modules/org/src/application/ports.ts`, `modules/org/src/application/holidays/`, `modules/org/src/application/employee-records/`, `modules/scheduling/src/application/capacity-impact-check.ts`, `modules/scheduling/src/application/project-closing-hook.ts`, `modules/projects/src/application/ports.ts`, `apps/api/src/composition.ts`, `ARCHITECTURE.md`

## Definition of Done

- [x] Integration tests through the real composition root show a holiday added next Tuesday reflowing every affected person from that day with past parts unchanged, a working-day start change reflowing from today, closing a project trimming estimates at the close date, an employment end trimming, and a reflow overflowing a close date marked needs attention; `pnpm check:modules` passes.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
- [x] `pnpm test:integration` passes

## Notes

A holiday change can touch all ~100 people: one transaction, batch writes; measure it against the 500 ms save NFR and note the number.

### As implemented (T09)

**Port.** org's read-only `CapacityImpactCheck` is replaced by `ScheduleReflowHook { preview, apply }` (`modules/org/src/application/ports.ts`, exported from the facade, `ScheduleReflowHookNoop` from `./layer`). A `ScheduleChange` is `holiday_added` / `holiday_removed` (date) or `terms_changed` (employee, terms before and after), so the hook gives the same answer whether it runs before or after org's write. `preview` and `apply` return `ReflowPreview { allocations, people }`. Called inside org's unit of work by `addPublicHoliday` (preview unless `confirm`, write, apply), `removePublicHoliday` (now in a unit of work: read the date, delete, apply; no confirmation, the contract has none) and `changeEmployeeRecord` (when contract hours, working days, working-day start or employment start/end change: preview unless `confirm`, update, apply). Module graph unchanged.

**Scheduling** (`application/schedule-reflow-hook.ts`, shared steps in `application/allocations/events.ts`; `capacity-impact-check.ts` and its test deleted). A holiday on or after today moves the people with work laid out on or after it (`AllocationRepository.employeesWithWorkFrom`), floor = the holiday's date; one before today moves nothing. A terms change moves that person from today. Calendars before/after are built from the change (holiday added to / taken from the stored list; terms from `before` / `after`), then `recalculateQueue` per person, moved allocations `reflowed` by the changer. A new or earlier employment end then trims (`withTrimAt`: one write per allocation from its stored state, `trimmed` / `removed`; an end before today trims from today only, D-08). `apply` locks all people in one statement in id order (`lockEmployees`, a `VALUES` list of `pg_advisory_xact_lock`s), reads every queue in one go (`listForEmployees`), terms/holidays/close dates once each, and writes once (`applyWrites` + `appendTerms`).

**Project close** (`project-closing-hook.ts`) moved onto start + estimate: people with work of the project after the close date, locked like above; `trimAt` per allocation (`trimmed` estimate cut at the close date, `removed` when nothing is left), history by the closer. The port shape (`ClosingImpact`) is unchanged. **Ruling taken here:** the chain behind a cut allocation is *not* pulled back (other projects' work stays put); flag for the owner.

**Overflow (AC-08).** Reflowed work pushed past a close date or employment end is saved; reads already mark it (`needsAttention`), verified through `GET /scheduling/allocations/{id}`.

**HTTP.** The org confirmation keeps its code `org.capacity_confirmation_required` and `CapacityImpact` gains an optional `reflow: ReflowPreview` (additive, `@arv/contracts/org`; delta in this feature's `contracts/openapi.yaml`). The api sends `overbookedWeeks: []` + `reflow`, message «N allocations of M people will move». Web is untouched: the dialogs show their confirm view with an empty table until T21 reads `reflow`. Domain error `ReflowConfirmationRequired` replaces `CapacityConfirmationRequired`; `OverbookedWeek`, `withoutFigures` and the figure redaction for holiday keepers are gone (counts reveal no employment end).

**Batched guarded writes.** `applyWrites` now guards updates and deletes in batched `UPDATE … FROM (VALUES …)` / `DELETE … USING (VALUES …)` statements (500 rows each) and names the first miss afterwards, instead of one statement per write. Same semantics for T08's saves.

**NFR measurement.** A holiday next week over 100 people × 3 allocations (300 moved, 300 history rows), whole `POST /org/public-holidays` with `confirm` through the Worker against local docker Postgres: **150, 159, 159, 174, 178 ms (one outlier 608 ms on a loaded machine)** — median ≈ 160 ms, under the 500 ms save NFR. Before batching the guarded writes it was ≈ 450 ms (outliers 1.5–1.9 s). The integration test asserts < 1000 ms as a regression guard (`scheduling/event-reflow.test.ts`). Hyperdrive/Neon round trips will add per statement; the event path issues a fixed number of statements (~10) whatever the head count.

**Open points.** (1) Holiday removal asks no confirmation. (2) A holiday's people are found before their locks are taken: work another save adds for someone new in that instant is laid out by that save over the new list. (3) Project close does not pull chains (above). (4) Leave saves (T08) stay on their own reflow; nothing new here.
