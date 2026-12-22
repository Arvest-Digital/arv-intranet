---
status: Accepted
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-03"
feature_size: L
stage: "04-05"
ticket: "BRIEF D-12–D-14, D-16; R-3, R-4, R-6 (see docs/features/scheduling/decisions.md)"
---

# 0003 — Drive gestures on every view from one time-scaled layer, with a per-gesture outcome table that carries the ripple

- **Status:** in force, amended by OSE ADR-0001 (owners drag their own work, not only edit-allocations holders) and PT D-11/D-12 (on the views with hours a gesture takes the grabbed day's run, steps through clock time, and the place decides the mode). «Steps per view» below is rewritten to match.
- **Date:** 2026-11-28
- **Deciders:** dmitro.b (author / owner) in the follow-up interview of the 2026-11-28 review round
- **Supersedes:** [schedule-daily-view ADR-0004](../decisions.md#adrs) and [schedule-daily-view ADR-0006](../decisions.md#adrs). Their core choices carry over unchanged and are restated here: outcomes are precomputed once per gesture on the server, and the client runs on native Pointer Events with no drag-and-drop package.

## Context

Today drag-and-drop exists only on the day view (columns per day). The gesture island (`apps/web/app/features/scheduling/components/gesture-island.tsx`) is used only by `day-grid.tsx` (R-3). Its gestures are `move`, `start-edge` and `end-edge`, all by whole working days, and stretching changes dates while keeping the daily interval, so it changes total hours as a side effect (R-4). Its outcome table (`GestureOutcomeTable` in `@arv/contracts/scheduling`) carries weekly figures, overbooking and overlap impact and the refusals of a frozen past.

[ADR-0001](./sea-0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md) changes what a gesture means. An allocation is a start plus an estimate laid out over working time, in a per-person queue that ripples (D-01–D-06). The past is editable with confirmation (D-09, D-10), and overbooking and overlap confirmations leave work saves (D-16). The owner decided (D-12–D-14):
- drag-and-drop works on **every view**: weeks (weekly board), week (day view, 1–4 weeks of day columns), day (one-day timeline) and projects (grouping by project on weeks and week);
- a drag **changes time only**: no drop onto another person or project;
- the step follows the **view's scale**: weeks → one working day, week → one hour, day → 15 minutes;
- resize uses the **right edge only and changes the estimate**. The start changes only by moving the whole bar.

Users also report that a drop sometimes applies only after pulling the bar upwards (R-6). T13 investigated it on today's code (see «Drop reliability» below).

## Decision drivers

- BRIEF D-12–D-14, AC-09, AC-10: one gesture model on four views, step by scale, `move` and right-edge `end` only.
- BRIEF D-16, AC-09, AC-10: while dragging, the preview shows the new start, end and estimate and **every allocation that would move**.
- BRIEF D-09, AC-06: a drop that touches days before today asks for confirmation, listing what moves.
- BRIEF D-17, AC-08: an allocation pushed past the employment end or project close date is saved and marked needs attention.
- BRIEF AC-11 (R-6): a plain horizontal drag and release saves at the pointer, on every view.
- BRIEF AC-17: a drop with a stale version is refused with the current values.
- BRIEF AC-19: every drag has a keyboard equivalent at the view's step (M, E, arrows, Enter, Escape).
- schedule-daily-view PRD §6: preview within 300 ms of each step on a 100-person × 4-week board (kept; T22 keeps the perf test).
- No new package (CLAUDE.md, epic risks).

## Considered options

1. **One shared gesture layer driven by a per-view time scale, with a per-gesture outcome table that carries the ripple.**
   - Each grid supplies a **time scale**: a mapping between pointer x and a step index on that view's step (working day, hour or 15 minutes). The layer itself knows nothing of weeks, days or hours.
   - Two gestures only: `move` (changes the start, keeps the estimate) and `end` (right-edge resize, changes the estimate, keeps the start). There is no left-edge handle on a work allocation.
   - At gesture start the layer fetches **one outcome table** from `scheduling` for the allocation, the gesture kind and the view's scale and window. Each step is a local lookup. The drop is an ordinary save with the version the bar showed, recomputed on fresh data.
   - Client input stays on native Pointer Events plus our own keyboard handling (as in schedule-daily-view ADR-0006).
2. **Client-side ripple.** Send the person's queue and work calendar to the browser and run layout and reflow there on every step.
3. **A server dry run per step.** Each step asks the api «what if I let go here?» (rejected before in schedule-daily-view ADR-0004).
4. **A gesture island per view.** Keep today's day-view island and write separate ones for weeks, timeline and projects.
5. **A drag-and-drop package** (`@dnd-kit/react`, `@dnd-kit/core`, react-aria `useMove`), as weighed in schedule-daily-view ADR-0006.

## Decision outcome

**Chosen:** Option 1.

- **Option 2 (client-side ripple)** would duplicate the layout, queue, split and reflow rules of ADR-0001 in the web, which may not import module packages. The preview and the save could then disagree. The rules stay in `scheduling/domain`, in one place.
- **Option 3 (dry run per step)** puts two network hops and a database read inside each step. On the 15-minute scale a fast drag crosses many steps, which breaks the 300 ms budget.
- **Option 4 (island per view)** gives four implementations of the same pointer, keyboard, preview and drop logic, and four places to fix a bug such as R-6. Only the step and the geometry differ between views, and the time scale captures exactly that.
- **Option 5 (a package)** is rejected for the reasons in schedule-daily-view ADR-0006, which still hold. Its snapping is in pixels while our steps come from a working-time scale and the outcome table. Its keyboard model has no mode (M / E). Its announcements would be rewritten to state the domain result. The board still has no drop targets, because D-12 rules out drops onto another person or project.

### Steps per view

*Rewritten 2026-12-21 to match PT D-11 and PT D-12 and the code (`modules/scheduling/src/domain/gesture-outcomes.ts`, `layout.ts`). The original rule, «steps of the person's working time», no longer holds on the views with hours.*

| View | Step | `scale` | Window | What a gesture takes |
|---|---|---|---|---|
| weeks (weekly board) | one working day | `week` | 1–12 weeks | the whole booking; its mode is kept |
| days (day columns, my schedule by day) | one hour of clock time on every open day | `day` | 1–4 weeks | the grabbed day's run |
| day (one-day timeline) | 15 minutes of clock time | `quarter` | 1 day | the grabbed day's run |
| by project (on any zoom) | as the zoom it is on | as that zoom | as that zoom | as that zoom |

**Step rules:**
- Steps are anchored on the current position. `week` keeps the start's (or, for `end`, the end's) minute of day and moves it to another working day; by-clock work steps through open days (any day but leave).
- `day` and `quarter` step the run's start (move) or end (resize) through every hour or quarter of clock time on every open day in the window, any day but leave, not only through working time (PT D-11).
- The run is the grabbed day's piece plus the pieces glued to it through midnight (24:00 = 00:00). The query and the save name the grabbed day (`date`); without it a move takes the first run and a resize the last. A booking that is one run moves and resizes whole; otherwise the run is detached as its own split part and the other days stay.
- The place decides the mode (PT D-12): each position saves the run by the clock when its clock span leaves the working window of a day it lies on (`leavesWorkingWindow` in `layout.ts`), and ordinary when it lies inside. A resize may run past the window end and, by the clock, past 24:00 from 00:00 of the next open day (OT D-09).
- Positions are rounded down to the 15-minute grid, and positions that round to the same instant are listed once. The current position is not listed; `step` counts the listed positions from it.
- A `move` lists every start whose bar shows in the window, including starts before the window. An `end` lists only ends inside the window.
- On the day-column views the pointer left of the window goes on counting days before it, as the keys do (amendment 2026-12-03). There is no auto-scroll; on the right the pointer stays inside the window.
- Clock steps make tables several times larger than working-time steps (up to 24 hourly or 96 quarter positions per open day). The performance budgets are in [nfr.md](../nfr.md).

### Gestures

- **`move`** (AC-09): the start moves by the view's step. The estimate is kept and the end is the layout's result. Vertical pointer movement is ignored.
- **`end`** (AC-10): the right edge moves by the view's step. The new estimate is the working time between the unchanged start and the new end. The left edge has no handle; the start changes only by `move` (D-14).
- **Leave** stays a whole-day date range and drags by whole days on every view (D-11, AC-20). A leave drag reflows the person's work (AC-07, AC-20), so its steps carry the same «what moves» list as work steps.
- No gesture changes the person or the project (D-12).

### Leave on the timeline (amendment 2026-12-03)

The owner ruled on open question 5 (T18 had left leave fixed on the timeline) that leave drags on the one-day timeline too. The window is one day, so a whole-day step has nowhere to land inside it:
- **Pointer:** leave aims by steps, not at an instant. Dragged past the day's start (over the names) it is one working day earlier, past the day's end (over the day figures) one working day later, and back inside the day it is where it was. The view supplies this through an optional `stepAt` on its time scale; work keeps aiming at the instant under the pointer.
- **Keys:** M (and E for leave that ends that day), then the arrows step a working day at a time.
- **Table:** a leave table on the `quarter` scale covers seven calendar days each side of the day (`TIMELINE_LEAVE_REACH_DAYS`), so the keys can go past the neighbouring working day. Work tables keep the one-day window.
- On the timeline, leave moved off the day is drawn as a sliver at the edge it left by; the preview names the new days.

### Outcome table (sketch)

The table replaces today's `GestureOutcomeTable`. T07 fixes the contract and T10 serves it at `GET /scheduling/allocations/{id}/gesture-outcomes?kind=move|end&scale=week|day|quarter` plus the window. Field names are T07's to choose:

```text
GestureOutcomeTable {
  allocationId, version          // version: informational; the drop sends the version the bar showed (AC-17)
  kind: move | end
  scale: week | day | quarter
  from, to                       // the visible window
  positions: [                   // ≤ ~200, ordered by step
    {
      step                       // signed steps from the current position
      start, end, estimate       // the allocation after letting go here
      shifted: [                 // every other allocation of the person that would move (D-05, D-06)
        { allocationId, start, end }
      ]
      touchesPast                // the change touches days before today → confirm at drop (D-09, AC-06)
      overflow: {                // saved anyway, marked needs attention (D-17, AC-08)
        pastEmploymentEnd, pastProjectClose
      }
      refusal | null             // what the drop would refuse here (closed project, permission; T10)
    }
  ]
}
```

What leaves the table: weekly figures per step, overbooking and overlap impact (`AllocationImpact`), and the past-freeze refusals (`starts_before_today`, `ends_before_today`, `past_not_rewritable`). Work saves no longer warn about overbooking (D-16, AC-18), and the past is no longer refused but confirmed (D-09).

### Drop

- The drop is the ordinary allocation save with the version the bar was shown at, not the table's version (the 2026-11-28 amendment to schedule-daily-view ADR-0004 still holds). A stale version is refused with the current values and the bar reverts (AC-17).
- A drop whose position has `touchesPast` opens the past-change confirmation listing every allocation that moves (T14). Nothing changes on cancel (AC-06). This holds for leave as well as work: the owner decided on 2026-11-28 that a leave booking, change or removal that changes days before today is confirmed like a work save (`scheduling.past_change_needs_confirmation`, re-sent with `confirmPast: true`), from the leave dialog and from a leave drag.
- A drop at a position with a refusal reverts with the server's message.
- No dialog otherwise (AC-09).

### Drop reliability (R-6, from T13)

T13 could not reproduce R-6 with real pointer moves in Chromium, Firefox or WebKit on today's code, and neither suspected cause triggers there. It confirmed one real silent-cancel path: the island captures the pointer on the innermost pressed element (`gesture-island.tsx:462`, `event.target`), and `onLostPointerCapture` routes to a cancel that puts the bar back with no notice (`gesture-island.tsx:612` → `:513-515` → `:421-425`). If anything ever drops that capture mid-drag, the drop is lost without a word, which matches the report. The second suspect, `geometry()` dividing the cell width by `bar.span` (`:403-408`), was refuted. The remaining candidate is a capture loss specific to the reporters' device or browser.

So the shared layer must:
1. **Capture on one stable element owned by the layer** (the bar root or the grid), never on `event.target`. A short press (under the drag threshold) is handled on `pointerup` and opens the edit form directly, instead of relying on the native `click` reaching the inner control.
2. **Never cancel silently on `lostpointercapture` once a drag has started.** It either drops at the last aimed position or cancels with a visible «put back» notice. Only `pointercancel` may cancel without a notice. Owner ruling (2026-11-29): it drops at the last aimed position, as T15 built it.
3. **Cover AC-11 on every view**: the T13 e2e («a plain horizontal drag, let go without waiting for the preview, saves where the pointer is») runs on weeks, week, day and projects (T22), and a unit test dispatches `lostpointercapture` mid-drag and expects a visible outcome (T15).
4. **Ask the reporters for their device**: browser, OS and input device (trackpad or mouse, and any «drag lock» setting). This is a follow-up outside the code.

### Client layer

As in schedule-daily-view ADR-0006, unchanged in substance:
- Native Pointer Events (`pointerdown` / `pointermove` / `pointerup` / `pointercancel`) with pointer capture, and `touch-action: none` on the bar and its right-edge handle only.
- One state machine for pointer and keyboard: idle → loading → stepping → saving, plus confirming for a past change. The keyboard enters a mode with **M** (move) or **E** (end), steps with the arrows by one step of the view's scale, saves with **Enter** and cancels with **Escape** (AC-19). Same table, preview and rules as the pointer.
- One visually hidden `aria-live="polite"` region announces each step's domain result from the table (new start, end and estimate, how many allocations move).
- Listeners attach in effects and handlers only, so nothing runs during server render. The layer is rendered only for edit-allocations holders above the phone breakpoint (schedule-daily-view ADR-0001).

## Consequences

**Positive**
- One implementation for four views (T15), consumed by T16–T19. A pointer bug is fixed once.
- Preview and save come from the same domain functions (ADR-0001's layout and reflow), so the «what moves» preview cannot disagree with the save on the data it was computed from.
- Keyboard and pointer share one table and one code path, so AC-19's «same preview, same rules» holds by construction.
- No new dependency.
- The known silent-cancel path is closed by design, whatever the device-specific trigger turns out to be.

**Negative**
- A table position now carries a list of shifted neighbours, so a table on a long chain is larger than today's. The step count is bounded (~200), but the payload grows with the number of allocations behind the edited one. T10 measures it against the ≤ 150 ms budget.
- The first step still waits for one request fired at gesture start, shown as a brief «calculating» state.
- The table can go stale if someone else saves meanwhile. The drop's version check catches this (AC-17); open views do not update live.
- Moving into the past is confirmed, not refused, so a drag can rewrite past time. The confirmation and the `shifted` history entries are the safeguard (ADR-0001).
- We still own pointer edge cases: `pointercancel`, lost capture, a second pointer, the window losing focus, right-click and modifiers, scrolling while dragging. T15's component tests and T22's e2e cover them.
- The contract change is not additive (`kind` loses `start-edge` and `end-edge`, and the position shape changes). It is acceptable only because there is no production data ([ADR-0002](../decisions.md#adrs)).

**Neutral**
- The layer's interface stays «pointer or key input in, step index out». A package could replace its internals later without touching the table or the save, but it would need a new ADR and approval.
- Reassignment by drag stays a non-goal (D-12, BRIEF §5).

## Links

- Brief: section references are to `git show ec0d17c:docs/features/schedule-effort-allocations/BRIEF.md`; decisions: [SEA](../decisions.md#sea-schedule-effort-allocations) §2 R-3, R-4, R-6; §3 D-09, D-11–D-17; §4 AC-06, AC-08–AC-11, AC-17, AC-19, AC-20; §5
- Tasks: `git show ec0d17c:docs/features/schedule-effort-allocations/tasks/_epic.md` T07, T10, T13, T15, T16–T19, T22
- Finding: T13 «Finding» (`git show ec0d17c:docs/features/schedule-effort-allocations/tasks/t13-investigate-drop-bug.md`)
- Supersedes: [schedule-daily-view ADR-0004](../decisions.md#adrs), [schedule-daily-view ADR-0006](../decisions.md#adrs)
- Related ADR: [0001](./sea-0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md), [0002](../decisions.md#adrs), [schedule-daily-view ADR-0001](./sdv-0001-render-day-view-and-timeline-as-ssr-zooms-of-the-board-url.md)
