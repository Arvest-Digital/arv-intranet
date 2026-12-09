---
id: T13
title: "Reproduce and root-cause the «drag up to make the drop apply» bug on the current gesture island; add a failing e2e"
layer: "ui"
deps: []
acs: ["AC-11"]
files_hint: ["apps/web/app/features/scheduling/components/gesture-island.tsx", "e2e/tests/scheduling/gestures.spec.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S2"
status: "done"
---

# T13 — Reproduce and root-cause the «drag up to make the drop apply» bug on the current gesture island; add a failing e2e

> UI · layer `ui` · estimate S · blocked by — · ACs AC-11

## Why

Finding R-6. The rewrite (T15) must not carry the cause over, so it is found first on today's code.

## What

Reproduce with Playwright (`e2e/tests/scheduling/gestures.spec.ts`, real mouse moves, horizontal only). Check the hypothesis: `begin()` captures on `event.target` (inner element) and `onLostPointerCapture={onPointerCancel}` cancels silently when the preview re-renders that element; also check `geometry()` using `closest('td')` with `bar.span`. Write the finding into ADR-0003 (T02) or its Notes; fix in place only if the fix is ≤ 10 lines.

Files: `apps/web/app/features/scheduling/components/gesture-island.tsx`, `e2e/tests/scheduling/gestures.spec.ts`

## Definition of Done

- [x] A horizontal-only drag e2e fails on main before the fix (or a written proof it can't be reproduced, with the trace), the root cause is written down with the file:line, and if fixed in place the e2e passes.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Independent of everything else: can start today.

## Finding

**Not reproducible on `feature/schedule-daily-view` (b7aa5dd) with real pointer moves in Chromium, Firefox or WebKit. Neither hypothesis explains the report on today's code. Hypothesis (a) is a real silent-cancel path, but nothing in the island triggers it.** `gesture-island.tsx` is unchanged.

### What was tried

All runs used `page.mouse`, which goes through each browser's own pointer pipeline, on the day view. The setup was a 4h/day Mon–Wed bar dragged to Wednesday at one constant `y`. A capture-phase logger recorded `pointerdown`, `gotpointercapture`, `lostpointercapture`, `pointercancel`, `pointerup` and `click` with their targets. A `MutationObserver` on `[data-gesture-bar]` recorded removed nodes. All of these were temporary probes and have been removed.

| Variant | Chromium | Firefox | WebKit |
|---|---|---|---|
| release at once, 8 or 40 intermediate moves | saved | saved | saved |
| release after the preview shows the target | saved | saved | saved |
| grab 30 px right of the column centre, or 8 px above or below the bar's middle | saved | saved | — |
| outcome table answered 1.5 s late (release while `loading`) | saved | — | — |
| two drags in a row on the same bar | saved | saved | saved |
| across the weekend into the next week | saved | saved | saved |
| with a day selection open in the row | saved | saved | saved |

Grabbing 30 px left of centre lands on the start handle and runs a start-edge gesture, as designed.

Every run produced the same event log, `pointerdown → gotpointercapture → pointerup → lostpointercapture → click`, all on the same pressed element (`SPAN.truncate`, still connected):

- `lostpointercapture` fired only *after* `pointerup`, when `press.current` is already null.
- The observer saw no node under the bar removed or replaced during a drag. The first removal was the dashed outline, after the drop.
- The `click` that follows was swallowed by `onClickCapture`, so no edit form opened.

The WebKit runs needed the `__Host-` session cookie temporarily made non-secure, because WebKit drops secure cookies on `http://localhost`.

### Hypothesis (a): capture on `event.target`, silent cancel on `lostpointercapture`. Mechanism confirmed, no trigger found.

- `gesture-island.tsx:462` captures on `event.target`. That is the innermost pressed element (`SPAN.truncate`, `SPAN[data-bar]` or a handle), not the bar's root.
- `gesture-island.tsx:612` routes `onLostPointerCapture` to `onPointerCancel` (`:513-515`), which calls `cancel()` (`:421-425`). That puts the bar back with **no notice at all**: the `cancel` reducer returns `IDLE`, not a notice.
- A probe confirmed it. It started a drag and waited for the preview. It then called `releasePointerCapture` on the pressed span (`hasPointerCapture` was `true` before) and released the mouse. The preview vanished, nothing was saved and no message appeared.
- So the drop would be lost silently, exactly as reported, *if* the pressed element were ever unmounted or replaced mid-drag, or if another element took the capture.
- On today's code no render during a drag does that:
  - Only the dragged bar subscribes to the store (`useGestureStateOf`).
  - `children(keys)` keeps the same element tree, and the dashed outline is inserted as a sibling.
  - The preview moves the bar with a `transform` on the wrapper, which does not release capture.
  - No polling or revalidation runs during a gesture, and no other code calls `setPointerCapture`.

### Hypothesis (b): `geometry()` with `closest('td')` and `bar.span`. Refuted.

`gesture-island.tsx:403-408` divides the bar's `<td>` width by `bar.span`. The `<td>` is rendered with `colSpan={piece.bar.span}` (`day-grid.tsx:215`). The table is `table-fixed` with equal day columns (`day-grid.tsx:72`), so the column width is exact apart from the cell's 2 px padding. Every drop in the table above landed on the column under the pointer, including across the weekend.

### Why vertical movement cannot matter here

`onPointerMove` and `onPointerUp` read only `clientX`, and `DRAG_THRESHOLD` checks only the horizontal distance (`:491`). While the capture is held, what lies under the pointer does not matter. So in the test browsers, "moving up makes it work" cannot come from this code path. It points at something outside it: a difference in the real device or browser that loses the capture, or an older build. That fits the silent cancel in (a): the user sees nothing happen and tries again with a different motion.

### Evidence and regression test

- New e2e in `e2e/tests/scheduling/gestures.spec.ts`: «a plain horizontal drag, let go without waiting for the preview, saves where the pointer is (AC-11 …)». It presses, makes 10 moves at one `y` and releases at once. It then checks for the saved notice, no edit form, and the bar at Wed–Fri. It passes on the unmodified code, so it guards against a regression rather than reproducing the bug.
- Trace of that run, recorded with `--trace on`: `e2e/test-results/scheduling-gestures-a-plai-06134-chedule-effort-allocations--chromium/trace.zip`. It is local only (git-ignored).

### Recommendation for T15 (not fixed in place)

Without a repro this is not a ≤ 10-line change. Capturing on the root instead would retarget the native `click` of a short press, which is why the code captures on the pressed element (`:458-460`). In the shared gesture layer:

1. Capture on one stable element owned by the layer (the bar root or the grid). Handle a short press directly: open the form on `pointerup` under the threshold, instead of relying on the native `click` reaching the inner control.
2. Never cancel *silently* on `lostpointercapture` once the drag has started. Either treat it as a drop at the last aim, or cancel and announce a "Put back" notice. Only `pointercancel` should cancel without a notice.
3. Run this AC-11 e2e on every view (week, day, timeline). Add a unit test that dispatches `lostpointercapture` mid-drag and expects a visible outcome.
4. Ask the reporters for their browser, OS and input device (trackpad or mouse, and any "drag lock" setting). A capture loss specific to one device is the remaining candidate.
