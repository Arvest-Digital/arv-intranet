---
status: Superseded
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-11-27"
feature_size: L
stage: "S2"
ticket: "T28 (docs/features/schedule-daily-view/tasks/t28-decide-drag-and-drop-support.md)"
---

# 0006 — Build the gesture island on native pointer events, without a drag-and-drop package

- **Status:** Superseded
- **Superseded by:** [schedule-effort-allocations ADR-0003](../../schedule-effort-allocations/adr/0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md) (2026-11-28). Still native Pointer Events with no drag-and-drop package, but one shared gesture layer driven by a per-view time scale replaces the day-view-only island, the gestures are `move` and right-edge `end` only (keys M / E), and capture moves from the pressed element to one stable element owned by the layer, with no silent cancel on `lostpointercapture` (BRIEF D-12–D-14, R-3, R-6; T13 finding).
- **Date:** 2026-11-27
- **Deciders:** dmitro.b (author) for the Tech Lead, who owns PRD §8's drag-and-drop question. No dependency is added, so no package approval is needed.

## Context

Stage 2 adds a client island over the server-rendered day grid ([ADR-0001](./0001-render-day-view-and-timeline-as-ssr-zooms-of-the-board-url.md)). A user with edit-allocations can move an allocation, or drag its start or end edge, by whole working days (AC-13, AC-19). The same gestures must work from the keyboard (AC-20): focus a bar, choose move, start or end, step with the arrow keys, confirm with Enter, cancel with Escape.

PRD §8 asks which drag-and-drop support the web app adopts. A new package needs approval and is hard to reverse (SAD §2, §11).

What the island must do is narrow:
- **Input to steps only.** It turns pointer or key input into a signed number of working-day steps. Every preview (dates, weekly totals, days made worse, overlaps, refusals) is a lookup in the outcome table fetched once at gesture start ([ADR-0004](./0004-precompute-gesture-outcomes-once-per-gesture-on-the-server.md)). A step skips weekends, holidays and the resource's non-working days, so a step is not a fixed pixel width: the table's positions, not the grid geometry, define the steps.
- **One axis, one item, no drop targets.** There are no lists to reorder, no containers to drop into and no collision detection. The bar slides along its own row.
- **No gestures on phones** (PRD §3, §6; SAD §8). Touch matters only on desktop-class touch screens (tablets, touch laptops). The island is not rendered at 390 px.

What the web app has today (`apps/web/package.json`): React 19.2.0, React Router 7.18.4 (SSR), Base UI 1.9.0 under the shadcn components in `apps/web/app/shared/ui`, `lucide-react`. There is no drag-and-drop, gesture or react-aria package.

## Decision drivers

- **Accessibility** (PRD §6, SAD §8, QS-7): the keyboard flow of AC-20 exactly, focus kept on the bar, and screen-reader announcements that state the domain result («Wed 9 – Fri 11 Dec, week 50: 44 / 40 h, overbooked»), not «item moved over target».
- **300 ms per step** (PRD §6): the step must be a synchronous table lookup plus one render, with no work proportional to the board's 100 rows.
- **Touch** on desktop-class touch screens, without fighting page scroll.
- **SSR**: nothing may touch `window` or `document` during server render; the island stays off the phone and server paths (ADR-0001).
- **Bundle size** on the client island.
- **Maintenance and reversibility**: versions are pinned, no package without approval, pnpm's minimum release age applies (CLAUDE.md).

## Considered options

1. **Native Pointer Events plus our own keyboard handling.** A small hook in `apps/web/app/features/scheduling/` uses `pointerdown` / `pointermove` / `pointerup` / `pointercancel` with `setPointerCapture` and `touch-action: none` on the bar and its edge handles. It converts the pointer's x offset into the nearest day column, then into a step index through the outcome table. A `keydown` handler implements AC-20's mode and keys. One visually hidden `aria-live="polite"` region announces each step from the table.
2. **`@dnd-kit/react` 0.5.3** (the current dnd-kit line; published 2026-10-31; peer React 18 or 19). It has pointer and keyboard sensors, `RestrictToHorizontalAxis` and `SnapModifier` modifiers, and an `Accessibility` plugin with a live region and configurable announcements (checked in the dnd-kit docs through Context7).
3. **`@dnd-kit/core` 6.3.1** (the legacy dnd-kit line; last release 2024-12-05). It has the same concepts as option 2 in the older API.
4. **react-aria `useMove`** (`@react-aria/interactions` 3.28.1 or `react-aria` 3.53.1). One hook gives move deltas from mouse, touch and arrow keys, ignores emulated mouse events on touch, and disables text selection while dragging (checked in the React Aria docs through Context7). React Aria's full drag-and-drop (`useDrag` / `useDrop`) is aimed at drop targets and data transfer.

## Decision outcome

**Chosen: Option 1, native Pointer Events plus our own keyboard handling. No package is added.**

The libraries solve what this feature does not need: drop targets, collision detection, sortable lists, free 2D movement. They do not solve what it does need. Their snapping is in pixels, while our steps are working days taken from the outcome table. Their keyboard model is generic: dnd-kit starts and ends a drag with Space or Enter (Tab also ends it) and moves 10 px per arrow press by default, and `useMove` moves on any arrow key with no mode. AC-20 needs its own mode (choose move, start or end), working-day steps, Enter to save through the ordinary action, and Escape to cancel. Their announcements would be rewritten anyway to state dates and weekly totals from the table. With a library we would still write the step mapping, the keyboard mode and the announcements, and we would add a dependency.

Against the drivers:
- **Accessibility:** the keyboard flow and announcements are written once to the AC-20 wording and tested directly (T32). The bar stays the focusable `button` it is in stage 1 (`day-bar.tsx`), whose Enter and Space already open the edit form (click-to-edit). Entering AC-20's mode choice therefore needs its own key or bar action, distinct from Enter and Space on an idle bar; Enter means «confirm» only while stepping. T32 fixes that key. Mode, keys and Escape are described through `aria-describedby`. The live region announces only the step result and any refusal reason.
- **300 ms:** a step is an index lookup into an in-memory array and a state update on one bar and its preview. No sensor, collision pass or provider re-render touches the rest of the grid.
- **Touch:** Pointer Events unify mouse, pen and touch. `touch-action: none` on the bar and handles only, so the page still scrolls everywhere else. `pointercancel` reverts like Escape.
- **SSR:** the hook attaches listeners in effects and event handlers only, so nothing runs during server render. The island is rendered only for edit-allocations holders above the phone breakpoint (ADR-0001).
- **Bundle size:** a few hundred lines of our own code instead of a library's core.
- **Maintenance:** no pinning, no release-age wait, no 0.x upgrade churn. The cost is owning pointer-capture edge cases, which are tested (see Consequences).

## Rejected alternatives

- **Option 2, `@dnd-kit/react` 0.5.3:** pre-1.0, with frequent releases and API changes between minors, so pinning it means planned upgrade work. It brings `@dnd-kit/dom`, `@dnd-kit/state` and `@dnd-kit/abstract`. It would be the choice if the board later needed drop targets, such as dragging an allocation to another resource's row. That is a new ADR.
- **Option 3, `@dnd-kit/core` 6.3.1:** stable but legacy. It has had no release since 2024-12, and dnd-kit's development has moved to the new line, so adopting it now means a later migration. It has the same pixel-snap and generic-keyboard mismatch as option 2 (see Decision outcome).
- **Option 4, react-aria `useMove`:** the closest fit, because it is a pointer-plus-arrow-keys delta hook with no drop-target machinery. It adds a second headless UI system beside Base UI, and `@react-aria/interactions` now depends on the `react-aria` umbrella package, a large dependency for one hook. It shares the pixel-delta and modeless-keys mismatch above, and what it saves (Pointer Events normalisation and text-selection suppression) is small, given that phones are out of scope.

## Consequences

**Positive**
- No new dependency. PRD §8's question closes without a package approval or a minimum-release-age wait.
- Pointer and keyboard drive one state machine (idle → choosing mode (keyboard) → stepping → saving or cancelled) over one outcome table, so AC-20's «same preview, same rules, same warnings» holds by construction.
- Announcements and keys are in our own words and tested in jsdom (T31, T32) and Playwright (T33).

**Negative**
- We own the pointer edge cases: `pointercancel`, lost capture, a second pointer during a gesture, the window losing focus mid-drag, right-click and modifier keys, and scrolling the grid while dragging. T31's component tests and T33's e2e tests must cover cancel and revert on each.
- No auto-scroll at the grid edge. A drag beyond the visible window stops at its last column, matching the outcome table, which covers only the visible window (ADR-0004). Keyboard users step the same way.
- jsdom has only partial Pointer Events support. Component tests dispatch pointer events with explicit `clientX` and `pointerId` and stub `setPointerCapture`. Real pointer behaviour is checked in Playwright.

**Neutral**
- The gesture hook's interface is «pointer or key input in, step index out». If a drag-and-drop package becomes necessary later, for example for cross-row drops or timeline block dragging (PRD §8, stage 3 question), it can replace the hook's internals without changing the preview, the outcome table or the save path. Adding it would need a new ADR and the user's approval.
- T31's DoD line «only the package approved in T28 is added» means no package is added.

## Links

- PRD: [../PRD.md](../PRD.md) §3, §5 AC-13–AC-20, §6, §8
- SAD: [../sad.md](../sad.md) §2, §8, §9, §11
- Tasks: [T31](../tasks/t31-pointer-gesture-island.md), [T32](../tasks/t32-keyboard-gestures.md), [T33](../tasks/t33-s2-e2e-and-perf.md)
- Related ADR: [0001](./0001-render-day-view-and-timeline-as-ssr-zooms-of-the-board-url.md), [0004](./0004-precompute-gesture-outcomes-once-per-gesture-on-the-server.md)
