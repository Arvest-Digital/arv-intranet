---
id: T37
title: "Timeline: scroll the timeline while dragging leave towards its edge, so «past the day's end» is reachable on a narrow screen"
layer: "ui"
deps: ["T35"]
acs: ["AC-21"]
files_hint: ["apps/web/app/features/scheduling/timeline.ts", "apps/web/app/features/scheduling/components/timeline-block.tsx", "apps/web/app/features/scheduling/components/timeline-grid.tsx", "apps/web/app/features/scheduling/components/gesture-island.tsx", "e2e/tests/scheduling/timeline.spec.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S3"
status: "todo"
---

# T37 — Timeline: scroll the timeline while dragging leave towards its edge, so «past the day's end» is reachable on a narrow screen

> layer `ui` · estimate S · after T35 · AC-21 (amended 2026-12-09)

## Why

T35 made the timeline 00:00–24:00, opened at 08:00. Leave moves to the next working day when dragged past the day's end (`timeline.ts:336`), and that end is now off screen at 1280px until the reader scrolls right; T35's e2e test scrolls first. Owner ruling 2026-12-09: scroll the timeline automatically while dragging towards its edge.

## What

- While a drag (pointer) is within ~48px of the scroller's left or right edge, scroll the scroller in that direction at a steady speed (requestAnimationFrame), and keep the gesture's position following the scroll, so the block tracks the pointer.
- Stops at the axis edge; past it the existing «past the day's end / start» step applies as today.
- Same for work blocks moved or resized near the edge (so 15-minute moves late in the day don't need a scroll first).
- Keyboard moves unchanged.

## Definition of Done

- [ ] Component test: a drag held near the right edge scrolls the scroller; release past 24:00 moves leave one working day on.
- [ ] `e2e/tests/scheduling/timeline.spec.ts`: the leave-drag test drags without scrolling first.
- [ ] `docs/findings.md` row points to T37.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean; e2e at merge.
