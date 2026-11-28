---
id: T01
title: "Record the effort-allocation model as ADRs: start + estimate laid out over working hours, per-person queue with ripple and split"
layer: "docs"
deps: []
acs: ["AC-01", "AC-02", "AC-03", "AC-04", "AC-05", "AC-07", "AC-08"]
files_hint: ["docs/features/schedule-effort-allocations/adr/0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md", "docs/features/schedule-effort-allocations/adr/0002-replace-test-allocations-without-conversion.md", "docs/features/resource-scheduling/adr/0008-model-allocation-as-effective-dated-segments.md", "docs/features/schedule-daily-view/adr/0002-store-daily-time-interval-as-minutes-on-segments-and-drop-the-rate.md", "CONTEXT.md"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "todo"
---

# T01 — Record the effort-allocation model as ADRs: start + estimate laid out over working hours, per-person queue with ripple and split

> Backend core · layer `docs` · estimate S · blocked by — · ACs AC-01, AC-02, AC-03, AC-04, AC-05, AC-07, AC-08

## Why

BRIEF D-01–D-08, D-17, D-19 overturn resource-scheduling ADR-0008 (effective-dated segments, AC-09b) and schedule-daily-view ADR-0002 (one daily interval per allocation). Every later task builds on this model, so it is fixed first.

## What

ADR-0001 (model): an allocation stores start (date + minute) + estimate minutes + optional title; the per-day layout is materialised into `allocation_segments` on save; a person's work allocations form a non-overlapping queue; insert splits, growth/shrink moves the contiguous chain (gaps absorb, D-05); events reflow from today (D-08); limits mark needs attention, close/end trims (D-17). ADR-0002 (data): drop test work allocations behind a guard (ADR-0003 pattern), no conversion (D-19). Mark the superseded ADRs/ACs (BRIEF §5) with a pointer. Add glossary terms to CONTEXT.md: **estimate**, **layout**, **queue**, **ripple**, **reflow**, **split**; update **allocation**.

Files: `docs/features/schedule-effort-allocations/adr/0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md`, `docs/features/schedule-effort-allocations/adr/0002-replace-test-allocations-without-conversion.md`, `docs/features/resource-scheduling/adr/0008-model-allocation-as-effective-dated-segments.md`, `docs/features/schedule-daily-view/adr/0002-store-daily-time-interval-as-minutes-on-segments-and-drop-the-rate.md`, `CONTEXT.md`

## Definition of Done

- [x] Both ADRs are Accepted, name the rejected alternatives from the interview (recompute on read, overlap with warning, compact queue, shift-by-delta), the superseded ADRs carry a «Superseded by» line, and CONTEXT.md defines the six terms.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

No code. Keep the ADR format of docs/features/schedule-daily-view/adr/.
