---
id: T15
title: "Build the shared gesture layer: time scale per view, move and right-edge resize, live ripple preview from the outcome table, drop, past confirm, keyboard"
layer: "ui"
deps: ["T10", "T13", "T02"]
acs: ["AC-09", "AC-10", "AC-11", "AC-19", "AC-06", "AC-17"]
files_hint: ["apps/web/app/features/scheduling/components/gesture-island.tsx", "apps/web/app/features/scheduling/components/gesture-preview.tsx", "apps/web/app/features/scheduling/gesture.ts", "apps/web/app/features/scheduling/gesture.test.ts", "apps/web/app/features/scheduling/components/gesture-island.test.tsx", "apps/web/app/features/scheduling/components/gesture-keyboard.test.tsx", "apps/web/app/features/scheduling/routes/board-actions.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S2"
status: "todo"
---

# T15 — Build the shared gesture layer: time scale per view, move and right-edge resize, live ripple preview from the outcome table, drop, past confirm, keyboard

> UI · layer `ui` · estimate L · blocked by T10, T13, T02 · ACs AC-09, AC-10, AC-11, AC-19, AC-06, AC-17

## Why

BRIEF D-12–D-14, D-16; ADR-0003. One implementation for four views instead of four islands.

## What

Replace `gesture-island.tsx` internals with a view-agnostic layer: a `TimeScale` (pointer x ↔ step index, step = working day / hour / 15 min) supplied by each grid; pointer capture on the bar root (T13); `move` and `end` handles only; preview renders the dragged bar and the shifted neighbours from the outcome table; drop sends the version the bar showed; `PastChangeNeedsConfirmation` opens the T14 confirmation; refusal/conflict reverts with the server's message. Keyboard: M / E, arrows by one step, Enter, Escape. `gesture.ts` state machine keeps idle → loading → stepping → saving (+ confirming for past).

Files: `apps/web/app/features/scheduling/components/gesture-island.tsx`, `apps/web/app/features/scheduling/components/gesture-preview.tsx`, `apps/web/app/features/scheduling/gesture.ts`, `apps/web/app/features/scheduling/gesture.test.ts`, `apps/web/app/features/scheduling/components/gesture-island.test.tsx`, `apps/web/app/features/scheduling/components/gesture-keyboard.test.tsx`, `apps/web/app/features/scheduling/routes/board-actions.ts`

## Definition of Done

- [ ] Component tests on a stub scale show the table fetched once per gesture, each step updating the bar and shifted neighbours, right-edge resize changing the estimate, no left-edge handle, a horizontal drag + release saving at the pointer's step (AC-11), the past confirmation, revert on conflict (AC-17), and the keyboard path with Escape (AC-19); no island at 390 px.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

No new package (ADR-0003).

Carried over (2026-11-28/29):
- Leave drops confirm past changes too (owner ruling, ADR-0003 «Drop»): a leave step with `touchesPast` opens the same past-change confirmation as work. The api already answers `scheduling.past_change_needs_confirmation` for leave book, change and remove.
- The `gesture` intent in `routes/board-actions.ts` still turns `confirm-past` into the empty legacy `confirm` for the old island (T14). Switch the island to `confirm-past` with `PastChangeView`, then delete the legacy `confirm` result kind, `OverbookingView`, and the old `GestureOutcomeTable` / `GestureKind` / `GestureRefusal` / `GestureOutcomesQuery` schemas in `@arv/contracts` (T10). The leave dialog still renders `LeaveConflictView` for the legacy `confirm`; remove it with them.
- The web gateway adapts the T10 table to the stage 2 shape (`week` scale, no ripple); replace it with the real table.
