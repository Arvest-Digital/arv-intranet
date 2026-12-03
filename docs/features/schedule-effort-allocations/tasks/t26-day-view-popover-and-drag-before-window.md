---
id: T26
title: "Day view: a click on a bar opens the details popover like the weeks board; pointer drag reaches days before the window's first day"
layer: "ui"
deps: ["T22"]
acs: ["AC-09", "AC-11"]
files_hint: ["apps/web/app/features/scheduling/components/day-bar.tsx", "apps/web/app/features/scheduling/components/day-grid.tsx", "apps/web/app/features/scheduling/components/allocation-popover.tsx", "apps/web/app/features/scheduling/components/gesture-island.tsx", "apps/web/app/features/scheduling/components/day-grid.test.tsx", "e2e/tests/scheduling/day-view.spec.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S4"
status: "todo"
---

# T26 — Day view: a click on a bar opens the details popover like the weeks board; pointer drag reaches days before the window's first day

> ui · estimate M · blocked by T22 · ACs AC-09, AC-11

## Why

Owner ruling 12 and housekeeping in [open-questions.md](./open-questions.md#owner-rulings-2026-12-03): one click behaviour on every view, and the pointer reaches what the keyboard reaches (ADR-0003).

## What

- Q12: `day-bar.tsx` opens the same details popover as the weeks board (Edit / History / Remove for editors, History for viewers) instead of «Edit allocation».
- Pointer drag past the window's first day: holding the pointer on the window's leading edge steps earlier (or the window scrolls), so earlier positions are reachable without the keyboard. Same for the trailing edge if it stops too.

Files: `apps/web/app/features/scheduling/components/day-bar.tsx`, `apps/web/app/features/scheduling/components/day-grid.tsx`, `apps/web/app/features/scheduling/components/allocation-popover.tsx`, `apps/web/app/features/scheduling/components/gesture-island.tsx`, `apps/web/app/features/scheduling/components/day-grid.test.tsx`, `e2e/tests/scheduling/day-view.spec.ts`

## Definition of Done

- [ ] Component test: a click on a day-view bar opens the popover; e2e updated
- [ ] e2e: a pointer drag lands before the window's first day and saves
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes
