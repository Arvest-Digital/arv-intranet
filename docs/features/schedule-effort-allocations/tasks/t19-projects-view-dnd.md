---
id: T19
title: "Projects view: same bars and gestures on the board grouped by project (weeks and week zoom)"
layer: "ui"
deps: ["T16", "T17"]
acs: ["AC-09", "AC-10", "AC-21"]
files_hint: ["apps/web/app/features/scheduling/components/board-by-project.tsx", "apps/web/app/features/scheduling/components/day-grid.tsx", "apps/web/app/features/scheduling/components/board.test.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "todo"
---

# T19 — Projects view: same bars and gestures on the board grouped by project (weeks and week zoom)

> UI · layer `ui` · estimate M · blocked by T16, T17 · ACs AC-09, AC-10, AC-21

## Why

BRIEF D-12: drag-and-drop on every view, including the project grouping.

## What

`board-by-project.tsx` and the day-view project grouping render bars with the T15 layer (same scales as their zoom). Rows: project → person; a person's bars on that project share their row. Leave stays under the redacted «away» group with its own whole-day gestures.

Files: `apps/web/app/features/scheduling/components/board-by-project.tsx`, `apps/web/app/features/scheduling/components/day-grid.tsx`, `apps/web/app/features/scheduling/components/board.test.tsx`

## Definition of Done

- [ ] Component tests show drag and resize on the project grouping in weeks and week zoom saving through the same action, and the «away» group redacted for unentitled viewers (AC-21).
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

—
