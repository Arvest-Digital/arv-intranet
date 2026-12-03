---
id: T25
title: "Timeline: fix the drag preview offset for a bar continuing from an earlier day, drag leave by whole days, History for viewers"
layer: "ui"
deps: ["T22"]
acs: ["AC-09", "AC-20"]
files_hint: ["apps/web/app/features/scheduling/components/timeline-grid.tsx", "apps/web/app/features/scheduling/components/timeline-block.tsx", "apps/web/app/features/scheduling/routes/timeline.tsx", "apps/web/app/features/scheduling/components/gesture-island.tsx", "apps/web/app/features/scheduling/components/gesture-preview.tsx", "apps/web/app/features/scheduling/components/timeline-grid.test.tsx", "e2e/tests/scheduling/timeline.spec.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S4"
status: "todo"
---

# T25 — Timeline: fix the drag preview offset for a bar continuing from an earlier day, drag leave by whole days, History for viewers

> ui · estimate L · blocked by T22 · ACs AC-09, AC-20

## Why

Owner rulings 4, 5, 6 in [open-questions.md](./open-questions.md#owner-rulings-2026-12-03). ADR-0003 stands: leave drags on every view.

## What

- Q4: the preview of a bar whose first piece is on an earlier day is drawn at the axis start plus the gap to that piece (e.g. 08:00 vs 09:00). Draw it from the outcome's own pieces; the save is already right.
- Q5: leave on the timeline moves by whole days. The window is one day, so the drop target must reach the neighbouring days; decide the gesture first (e.g. drop on the window edge = ±1 day, or a day strip around the axis) and record it in ADR-0003 Notes. Keyboard: ←/→ move by a day. Past days confirm as for work.
- Q6: viewers get History on the timeline (as on the weeks board); editing stays for editors only.

Files: `apps/web/app/features/scheduling/components/timeline-grid.tsx`, `apps/web/app/features/scheduling/components/timeline-block.tsx`, `apps/web/app/features/scheduling/routes/timeline.tsx`, `apps/web/app/features/scheduling/components/gesture-island.tsx`, `apps/web/app/features/scheduling/components/gesture-preview.tsx`, `apps/web/app/features/scheduling/components/timeline-grid.test.tsx`, `e2e/tests/scheduling/timeline.spec.ts`

## Definition of Done

- [ ] A component test fails on the old preview offset and passes now
- [ ] e2e: leave dragged a day forward on the timeline saves, keyboard too; a viewer opens History on the timeline
- [ ] The leave gesture on the timeline is recorded in ADR-0003
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes
