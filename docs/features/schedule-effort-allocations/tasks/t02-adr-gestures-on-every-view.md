---
id: T02
title: "Revise the gesture ADRs: one gesture layer for all views, step by view scale, outcome table with ripple, right-edge resize = estimate"
layer: "docs"
deps: ["T01"]
acs: ["AC-09", "AC-10", "AC-11", "AC-19"]
files_hint: ["docs/features/schedule-effort-allocations/adr/0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md", "docs/features/schedule-daily-view/adr/0004-precompute-gesture-outcomes-once-per-gesture-on-the-server.md", "docs/features/schedule-daily-view/adr/0006-build-the-gesture-island-on-native-pointer-events-without-a-drag-and-drop-package.md"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "done"
---

# T02 — Revise the gesture ADRs: one gesture layer for all views, step by view scale, outcome table with ripple, right-edge resize = estimate

> Backend core · layer `docs` · estimate S · blocked by T01 · ACs AC-09, AC-10, AC-11, AC-19

## Why

BRIEF D-12–D-14, D-16 and finding R-3/R-4/R-6. schedule-daily-view ADR-0004 (outcome table once per gesture) and ADR-0006 (native pointer events, no package) still hold in spirit but their shape changes.

## What

ADR-0003: a shared gesture layer driven by a per-view **time scale** (weeks → working day, week → hour, day → 15 min) that maps pointer x to a time position; gestures are `move` (start) and `end` (estimate) only; the server outcome table per gesture now carries, per step, the new start/end/estimate, the shifted neighbours, the past flag (D-09) and limit flags (D-17); still native Pointer Events, capture on the bar root (R-6). Supersede schedule-daily-view ADR-0004/0006 where they differ.

Files: `docs/features/schedule-effort-allocations/adr/0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md`, `docs/features/schedule-daily-view/adr/0004-precompute-gesture-outcomes-once-per-gesture-on-the-server.md`, `docs/features/schedule-daily-view/adr/0006-build-the-gesture-island-on-native-pointer-events-without-a-drag-and-drop-package.md`

## Definition of Done

- [x] ADR-0003 is Accepted with the step per view, the outcome-table shape (sketch) and its size bound per scale (≤ ~200 steps per gesture), and the two older ADRs point to it.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Takes T13's root cause of the drop bug as input if T13 finished first; otherwise records the hypothesis.
