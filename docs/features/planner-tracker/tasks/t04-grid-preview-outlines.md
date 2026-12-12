---
id: T04
title: "Draw what a gesture step moves on the grid: outlines with ±Nh, joins as one outline (AC-09)"
layer: "ui"
deps: ["T01"]
acs: ["AC-09"]
files_hint: ["apps/web/app/features/scheduling/gesture.ts", "apps/web/app/features/scheduling/components/timeline-grid.tsx", "apps/web/app/features/scheduling/components/day-grid.tsx", "apps/web/app/features/scheduling/components/board-grid.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "review"
---

# T04 — Grid preview outlines (AC-09)

- From the step's `shifted` writes (the outcome table already holds them), draw each moved allocation's new pieces as a dashed outline on its project row, labelled with the start delta («+30m», «−1h») and hide or dim its current bar. Removed or joined-away allocations are drawn crossed out. A kept part that grows by a join is one outline.
- The same helper serves the timeline, the week view and the weeks board (one function from writes to per-row outlines in `gesture.ts`, tested without the DOM).
- The bottom panel stays as the text and accessibility channel.
