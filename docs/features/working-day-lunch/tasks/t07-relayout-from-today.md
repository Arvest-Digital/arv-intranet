---
id: T07
title: "One-off re-layout from today for every person over the new window (release command through the terms-change reflow)"
layer: "app"
deps: ["T06"]
acs: ["AC-11"]
files_hint: ["modules/scheduling/src/application/schedule-reflow-hook.ts", "modules/scheduling/src/application/scheduling-api.ts", "apps/api/test/integration/scheduling/event-reflow.test.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "todo"
---

# T07 — One-off re-layout from today for every person over the new window (release command through the terms-change reflow)

> layer `app` · estimate M · blocked by T06 · ACs AC-11

## Why

BRIEF default and open question 4: existing layouts end at 17:00 until laid out again; schedule-effort-allocations D-08 forbids moving the past.

## What

A facade command (or a planner-only route) that runs the terms-change reflow from today for every person with work after today, in id-ordered batches like a holiday reflow (`AllocationRepository.lockEmployees`). Pieces before today untouched; `reflowed` history entries by the running user. Idempotent. Dropped if the owner answers «leave existing work as it is».

Files: `modules/scheduling/src/application/schedule-reflow-hook.ts`, `modules/scheduling/src/application/scheduling-api.ts`, `apps/api/test/integration/scheduling/event-reflow.test.ts`

## Definition of Done

- [ ] The command lays out every person's work from today with estimates kept; pieces before today untouched; each moved allocation gets a `reflowed` entry; a second run changes nothing. Integration test on a 09:00–17:00 layout.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean
