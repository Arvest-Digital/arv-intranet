---
status: Draft
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-11-29"
feature_size: "L"
ticket: "Review of resource-scheduling + schedule-daily-view (2026-11-28)"
---

# Brief — schedule-effort-allocations

A course correction for [resource-scheduling](../resource-scheduling/PRD.md) and [schedule-daily-view](../schedule-daily-view/PRD.md). A review round (2026-11-28) found that the shipped concept drifted from the original idea. This brief records the original idea, what drifted, the decisions taken in the follow-up interview, and the acceptance criteria the [tasks](./tasks/_epic.md) build against.

## 1. Original idea

The schedule shows **how loaded each person is** and **keeps a history of what everyone worked on, works on and will work on**.

- An **allocation** is a stretch of time spent on one project: from the start of a piece of work to its end. It is not a precise copy of a task. One task can have several allocations: a developer starts a large feature, switches to another task, then comes back to the first one. The board shows all three stretches.
- A planner books an allocation by **start and estimate** ("6 hours", "20 hours"), not by start date and end date. The end follows from the person's working hours.

Where this goes next (context, not in scope): projects get **tasks**; allocations track task progress and who did what; later the schedule is filled automatically (Jira sync, time tracking).

## 2. Review findings: what drifted

| # | Finding | Where it lives today |
|---|---|---|
| R-1 | An allocation is a **date range plus one daily time interval repeated on every working day** (09:00–13:00, Mon–Fri). It can't express "Mon 10:00 + 20 h", and the planner has to pick an end date. | `modules/scheduling/src/domain/allocation.ts` (`Segment`, `DailyInterval`); schedule-daily-view ADR-0002, AC-23 |
| R-2 | **The past is frozen.** Changes apply from today only and started allocations can't be moved (effective-dated segments). The customer explicitly asks to correct past time. | resource-scheduling ADR-0008, AC-09b; schedule-daily-view AC-14; `changeFromToday`, `starts_before_today` |
| R-3 | **Drag-and-drop exists only on the day view** (columns per day). The weekly board, the one-day timeline and the project grouping have none. | `apps/web/app/features/scheduling/components/gesture-island.tsx` used only by `day-grid.tsx` |
| R-4 | **Stretching changes dates and keeps the daily interval**, so it changes total hours as a side effect. The original idea: stretching changes the estimate. | schedule-daily-view AC-19, `gesture-outcomes.ts` |
| R-5 | **The timeline can't create allocations.** Only the day view has select-to-create. | `timeline-grid.tsx` vs `day-selection.tsx` |
| R-6 | **Dropping is unreliable.** Users report having to pull the bar upwards before a drop applies. Likely cause (to confirm): pointer capture is set on the inner pressed element (`event.target`), and `onLostPointerCapture` cancels the gesture silently when the preview re-renders that element. | `gesture-island.tsx` `begin()` / `onLostPointerCapture={onPointerCancel}` |
| R-7 | **Different projects share a row.** Bars are packed into the first free lane (`lanesOf`), so two projects on different days end up on one line. | `apps/web/app/features/scheduling/day-view.ts` `lanesOf` |
| R-8 | **The people view has no project breakdown.** The weekly board shows one row per person with week cells. You can't see which projects a person is on without opening cells. | `board-grid.tsx`, `day-grid.tsx`, `timeline-grid.tsx` |
| R-9 | Overbooking and time-overlap warnings with confirmation dialogs carry a lot of rules (per day, per week, "made worse"). Under the queue model (D-04) they stop applying to work. | `overbooking.ts`, `time-overlap.ts`, `overbooking-tables.tsx` |

**Scope verdict.** The owner expected mostly frontend changes. Reads can be reused, because the per-day layout still lands in `allocation_segments` (D-03). The **write side changes at the core**, though: the allocation aggregate, its commands, a new per-person reflow (ripple) and event-driven recalculation from `org` and `projects`. About half of the tasks below are backend.

## 3. Decisions (interview 2026-11-28, owner)

| # | Question | Decision |
|---|---|---|
| D-01 | What does a planner enter? | **Start (date + time, 15-minute step) and estimate (hours, 0.25 h step)**, plus an optional **title**. No end date: it is computed. |
| D-02 | How is the estimate laid out? | **Back-to-back over the person's working hours**, skipping non-working time, non-working days, public holidays and leave. Example: Mon 10:00 + 20 h with a 09:00–17:00 day → Mon 10–17 (7 h), Tue 09–17 (8 h), Wed 09–14 (5 h), end Wed 14:00. While an allocation runs, the person is on it 100%. **Superseded by** [working-day-lunch](../working-day-lunch/BRIEF.md) D-01, D-04: the window is one hour longer, so with a 09:00–18:00 day → Mon 10–18 (8h), Tue 09–18 (9h), Wed 09–12 (3h), end Wed 12:00. **Amended by** [overtime](../overtime/BRIEF.md) D-01–D-03 ([ADR-0001](../overtime/adr/0001-lay-out-by-the-clock-in-the-queue.md)): an allocation laid out by the clock books its start day 00:00–24:00 (unless leave), ending by 24:00, and later days over the working hours. |
| D-03 | Computed on read or stored? | **Stored when saved** (as per-day pieces in `allocation_segments`), **and recalculated on events** (D-07). A later change in capacity doesn't silently rewrite stored history. |
| D-04 | New allocation lands on time that's already booked? | **The others move (ripple).** A person's work allocations form a **queue**: they never overlap in time. |
| D-05 | Which allocations move, and what about gaps? | **The contiguous chain behind the change moves.** Growth uses up a gap first; allocations after a big enough gap stay put. Shrinking or removing **pulls the contiguous chain back**; allocations after a gap stay put. **Amended by** [overtime](../overtime/BRIEF.md) §3 defaults ([ADR-0001](../overtime/adr/0001-lay-out-by-the-clock-in-the-queue.md)): the gap before an allocation laid out by the clock is measured in clock time, so an evening or weekend block that doesn't touch its predecessor stays put (overtime AC-07). |
| D-06 | Start falls inside another allocation (A runs Mon 09:00–Wed 14:00, new X starts Tue 09:00)? | **Split A** into A1 (before X) and A2 (the rest, after X). A1 and A2 keep the project and title, and the total estimate is kept. The chain then ripples. This covers "switched to another task, then came back". |
| D-07 | Which events recalculate stored layouts? | Public holiday added or removed; leave booked, changed or removed; contract hours, working days or working-day start changed; employment end set; project closed. The estimate is kept and the end moves. |
| D-08 | Do events touch the past? | **No. Events recalculate from today on.** The part of an allocation before today never moves automatically. |
| D-09 | Editing the past | **Allowed for edit-allocations, with confirmation.** Before saving a change that touches days before today, the user sees a confirmation listing every allocation it moves. |
| D-10 | Manual edit in the past pushes into the next past allocation | **It ripples in the past too**, and the D-09 confirmation lists everything moved. D-08 only limits automatic events. |
| D-11 | Leave | **Stays a whole-day date range.** It's a fixed anchor: work flows around it. Leave is dragged by whole days, as today. |
| D-12 | Views and drag-and-drop | Views: **weeks** (weekly board, a column per week), **week** (day view, a column per day, 1–4 weeks), **day** (one-day timeline by hour), **projects** (grouping by project on weeks and week). Drag-and-drop works on all of them. **It changes time only**: no drag onto another person or project. |
| D-13 | Drag step | **By the view's scale**: weeks → one working day; week (day view) → one hour; day (timeline) → 15 minutes. The form is for anything finer. |
| D-14 | Resize | **Right edge only. It changes the estimate.** The start changes by moving the whole bar. |
| D-15 | People view rows | Under each person: a **summary row** (load against capacity), then **one row per project with allocations in the visible window**, then a **leave row**. Always expanded. All allocations of one project share its row, and different projects never share a row. The same applies to the week and day views and to the own schedule. |
| D-16 | Overbooking and time-overlap warnings | **Removed from work saves.** Drag and resize show a **live preview of what moves**. A confirmation appears only for past changes (D-09). Load figures, needs-attention marks and the free list stay. |
| D-17 | Ripple or recalculation pushes an allocation past the employment end or the project close date | **Saved, and the part past the limit is marked needs attention** (the existing concept). Setting an employment end or closing a project **trims the estimate** at that date (history `trimmed`), as closing a project does today. |
| D-18 | Preparing for tasks and Jira | An optional **title** on the allocation ("what"), shown on the bar. Split parts share it. No task id or external reference yet. |
| D-19 | Existing data | **Test data. Delete and re-seed**, using the same guard pattern as schedule-daily-view ADR-0003. No conversion. |
| D-20 | Parts of a split end up next to each other again (owner, 2026-12-09, finding S-6) | **Join them back, automatically.** Two parts of the same split (D-06, followed through `split_of` to one original) that become neighbours in the person's chain — no other allocation between them, across lunch, day ends, non-working days or leave — are joined on the save that makes them neighbours: the earlier part stays and takes the sum of the estimates, the later one is removed. History: the kept part `joined`, the later part `removed` via join. Gesture previews show the join. Only parts of one split join: two separate allocations with the same project and title stay apart. Data split before this rule joins on the next save in that person's chain; no data migration. *Amended by planner-tracker D-02 (2026-12-12): parts join when no free time lies between them, across days and midnight; the day limit below no longer holds.* *Amended by D-22 (2026-12-11): parts join only on one day, and only when they touch (the earlier ends exactly where the later starts) or when the only time between them is time another allocation held before the save and left (removed or moved away, the S-6 case). Free time keeps them apart, and so does a part's own old place: a part later in the day stays where it is until the earlier one grows into it (owner: «клеить задачи на пересечении»).* Rulings on T30 review (2026-12-09): an edited allocation that also absorbs a part gets one `joined` entry, its before/after showing the edit too; parts whose split history was purged (12 months) never join; joining past parts across a free gap asks for the past-change confirmation like any past change. |
| D-21 | Remove a split allocation as a whole (owner, 2026-12-09, finding S-8) | **A choice in the Remove dialog.** For a part of a split (D-06, same `split_root`) the dialog offers «All N parts (X h)», chosen by default, with every part's day and time listed, and «Only this part». Removing all parts removes every existing part of that split in one save; the chain closes up behind each (AC-05). Parts before today are removed too, with the past-change confirmation (D-09) listing everything that moves. An allocation that was never split keeps today's dialog. Rulings on T31 review (2026-12-09): the save carries the parts the dialog listed with their versions, and the api refuses with a conflict if the set or any version differs (the dialog then shows the current parts), as for one allocation (AC-07b); for an owner who may not see their employment end, a part wholly after it is neither listed nor removed, even if the chain then brings it into sight. Follow-up rulings (2026-12-09): the conflict reuses `scheduling.version_conflict` (the web re-reads the parts); `parts` is required with `scope=split` (base contract 0.7.0); after a conflict the dialog keeps «All N parts» with the new list, or falls back to the single-removal dialog when one part is left. |
| D-22 | An allocation that runs past its day (owner, 2026-12-11) | ***Superseded by [planner-tracker](../planner-tracker/BRIEF.md) D-01, D-02 (2026-12-12): a booking is one allocation over all its days, and parts join when they touch across days. The manual-pull day rule below stays until planner-tracker stage 2.*** **Cut it into one allocation per day.** Every work allocation lies on one day: whatever a layout puts on a later day becomes a part of a split (D-06: same project, title and mode, `split_root` the original), one per day, each moved, resized and removed on its own; «All N parts» removes them together (D-21). The cut happens on every save that lays work out (create, change, gestures, remove, ripple, push, pull, events, import), including when the queue pushes an allocation over its day's end: B (Tue 09–18) pushed to start Tue 11:00 becomes B Tue 11–18 and a new part Wed 09–11 (history: B `split`, the part `created` via split). Parts of one split join (D-20) only when they lie on the same day, so the day parts stay apart. Closed-project blocks are never cut. Old multi-day allocations are cut on the next save in that person's chain; no data migration. A by-clock allocation runs in clock time and past 24:00 goes on from 00:00 of the next open day (overtime D-09); its later days are cut like any other. A manual pull (shrink, remove, a move away) never crosses a day: later days keep their place (owner, 2026-12-11; otherwise D-20 refilled the shortened day from the next day's part); an event recalculation pulls as before. Defaults taken without asking: a cut changes no time, so it never asks for the past-change confirmation by itself; an event recalculation (D-08) never cuts an allocation with a piece before today. |

Defaults taken without asking (change them here if wrong):
- **Create from the day view** (columns per day): selecting days sets the start to the first day's working-day start and the estimate to the working hours of the selected days. **Create from the timeline:** selecting a time range sets the start and the estimate to its length.
- **Import** takes a start date, start time, estimate and optional title per row. Rows with a date range or a daily interval are refused with an explanation.
- **History** gets the change kinds `split`, `shifted` (moved by someone else's change) and `reflowed` (moved by an event). Each moved allocation gets its own entry, attributed to the user whose action caused it.
- **Concurrency:** saves for one person are serialized (a lock per employee inside the unit of work). A drop still sends the version the bar showed (schedule-daily-view AC-17).

## 4. Acceptance criteria

Short form. Detailed Given/When/Then goes into each task's tests.

| AC | Story | Criterion |
|---|---|---|
| AC-01 | create | Start Mon 10:00 + estimate 20 h, working hours 09:00–17:00 → stored and shown as Mon 10–17, Tue 09–17, Wed 09–14. The form shows the computed end "Wed 14:00" before saving. |
| AC-02 | layout | The layout never books time outside working hours, on non-working days, on public holidays or on leave days. It continues on the next working time. |
| AC-03 | split | X inserted at a start inside A splits A into A1 + A2 (same project and title, A1 + A2 = A's estimate). The order becomes A1 → X → A2 → the rest of the chain. History: A `split`, A2 `created` via split. |
| AC-04 | ripple grow | Growing or inserting moves the contiguous chain behind it later. A gap is used up first, and allocations after a big enough gap don't move. |
| AC-05 | ripple shrink | Shrinking or removing pulls the contiguous chain behind it earlier. Allocations after a gap don't move. |
| AC-06 | past edit | A user with edit-allocations changes an allocation that touches days before today. Before saving they see a confirmation listing every allocation that moves, past ones included. Nothing changes if they cancel. |
| AC-07 | events | A public holiday added or removed, leave booked, changed or removed, or a change to contract hours, working days or working-day start recalculates the person's (or everyone's, for a holiday) allocations **from today on**, keeping the estimates. The past part doesn't move. Each moved allocation gets a `reflowed` history entry. |
| AC-08 | limits | An allocation pushed past the employment end or the project close date is saved and its overflow is marked needs attention on every view. Setting an employment end or closing a project trims estimates at that date (`trimmed`). |
| AC-09 | drag move | On weeks (step: one working day), week (step: one hour), day (step: 15 min) and projects, dragging a bar horizontally changes only its start. While dragging, the preview shows the new start and end and every allocation that would move. Dropping saves. No dialog unless AC-06 applies. |
| AC-10 | resize | Dragging the right edge changes the estimate by the view's step, and the preview shows the new estimate, the end and what moves. The left edge has no handle. |
| AC-11 | drop works | A plain horizontal drag and release saves at the position under the pointer, with no need to move vertically. A regression test covers it on every view. |
| AC-12 | create on timeline | Selecting a time range in a person's row on the timeline opens the allocation form with that person, the start and the estimate filled in. |
| AC-13 | create on day view | Selecting days in a person's row opens the form with the start at the first day's working-day start and the estimate equal to the working hours of the selected days. **Superseded by** [working-day-lunch](../working-day-lunch/BRIEF.md) open question 4 (ruled 2026-12-04): the estimate is the selected days' capacity, now one hour less per day than their working hours. |
| AC-14 | rows | On weeks, week and day, each person has a summary row, one row per project with allocations in the window, and a leave row. Two projects never share a row, even on different days. |
| AC-15 | own schedule | The own schedule (week and day) shows the same project rows, read-only. **Superseded by** [own-schedule-editing](../own-schedule-editing/BRIEF.md) D-01, AC-01–AC-05: employees edit their own work on the desktop own schedule; the project rows stay. |
| AC-16 | title | The optional title (≤ 200 chars) shows on the bar, in the popover and in history. Split parts keep it. |
| AC-17 | concurrency | A drop or form save with a stale version is refused with the current values (Conflict). Two saves for the same person never interleave, and no update is lost. |
| AC-18 | no overbooking prompts | Saving work never asks to confirm overbooking or a time overlap. Per-day and per-week load figures, needs-attention marks and the free list still show. |
| AC-19 | keyboard | Every drag has a keyboard equivalent at the view's step: move (M) and end (E), with arrows, Enter and Escape. Same preview and rules. |
| AC-20 | leave | Leave stays a whole-day range and drags by whole days. Booking or moving leave reflows the person's work (AC-07). |
| AC-21 | visibility | Redaction is unchanged: leave type, employment end and allocations after the end are hidden from unentitled viewers on every new row and DTO. Titles follow allocation visibility. |
| AC-22 | import | An import row takes a start date, start time, estimate and optional title. Range or interval rows are refused with an explanation. |
| AC-23 | join (D-20) | A split into A1 → X → A2; X moved out of the chain (or after A2), so A1 and A2 become neighbours: one allocation A1 remains with A1 + A2's estimate, project and title, laid out from A1's start; A2 is gone. History: A1 `joined` (before/after estimate), A2 `removed` via join. Two neighbouring allocations with the same project and title that were never one allocation are not joined. A part split twice (A → A1, A2, A3) joins any neighbouring pair of its parts, transitively. |
| AC-24 | remove whole (D-21) | A split into A1 → X → A2 → A3. Remove on A2 shows «All 3 parts (total h)», selected, listing A1, A2, A3 with day and time, and «Only this part». Confirming all removes A1, A2 and A3 in one save, X and the rest of the chain close up, history records each part `removed`; with A1 before today, the past-change confirmation lists every moved allocation first, and cancelling changes nothing. «Only this part» removes A2 alone, as today. An employee on their own schedule may remove all parts of their own work allocation; a part they can't see (after an employment end they may not see) is never named. |
| AC-25 | one day each (D-22) | *Superseded by planner-tracker AC-01–AC-07.* Window 09:00–18:00. Book A Mon 09:00 + 20h as ordinary work → three allocations: A Mon 09–18, A′ Tue 09–18, A″ Wed 09–11, parts of one split (history: A `created`, A′ and A″ `created` via split). Each moves and resizes on its own; Remove on A′ offers «All 3 parts». B Tue 09–18 pushed by 2h → B Tue 11–18 + B′ Wed 09–11. A′ removed: A″ stays Wed 09–11 (a manual pull never crosses a day). A shortened to Mon 09–16: Mon stays short, A′ keeps Tue 09–18. Two parts on the same day join when they touch or only vacated time lies between them (AC-23); a part later in the day stays until the earlier one grows into it. A stored multi-day allocation is cut on the next save in its person's chain. |

## 5. What this supersedes

| Doc | Item | Status after this feature |
|---|---|---|
| resource-scheduling | ADR-0008 effective-dated segments; AC-09b "past not rewritten" | Superseded: segments become the stored per-day layout (D-03), and the past is editable (D-09) |
| schedule-daily-view | ADR-0002 daily interval per allocation; AC-23–AC-26 | Superseded by D-01/D-02. Working hours stay (they drive the layout). |
| schedule-daily-view | ADR-0004 gesture outcome table; ADR-0006 gesture island | Revised (outcome table with ripple, per view scale; a shared gesture layer). Still no drag-and-drop package. |
| schedule-daily-view | AC-06, AC-08, AC-15, AC-25 confirmations for work | Superseded by D-16 |
| schedule-daily-view | AC-13, AC-14, AC-19 (move by working days, started allocations frozen, stretch keeps the interval) | Superseded by D-09, D-13, D-14 |
| schedule-daily-view | Non-goal "reassignment by drag" | Unchanged (D-12) |
| resource-scheduling | AC-07, AC-08, AC-09 (hours per week over a date range); AC-10 (overbooking confirmation on save) | Superseded by D-01, D-02, D-04, D-16 (pointer added by T23) |
| resource-scheduling | AC-19c, AC-21, AC-21b (overbooking list on terms or holiday changes; allocations kept past the employment end); AC-13, AC-15, AC-27, AC-30, AC-31 in part | Superseded by D-07, D-08, D-11, D-16, D-17, AC-22 (pointers added by T23) |
| schedule-daily-view | AC-09, AC-20 (select days → dates; keyboard by days); AC-07, AC-10, AC-16, AC-22 in part | Superseded by D-01, D-07, D-09, D-11, D-13, D-14, D-16, D-17 (pointers added by T23) |
