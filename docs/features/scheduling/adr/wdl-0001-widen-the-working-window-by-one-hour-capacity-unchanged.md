---
status: Accepted
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-04"
feature_size: S
ticket: "BRIEF D-01–D-08 (see docs/features/scheduling/decisions.md), owner ruling 2026-12-04"
---

# 0001 — Widen the working window by one hour, capacity unchanged

- **Status:** in force (B1, C2, D1). The timeline axis is now always 00:00–24:00 (PT D-07), so the «at least 08:00–18:00» note below is out of date.
- **Date:** 2026-12-04
- **Deciders:** dmitro.b (author / owner), accepted 2026-12-04

## Context

Today a day's working window is start + daily capacity (BRIEF F-2, F-6, F-7), and the layout fills it back-to-back, a piece's work being its wall length (F-8). The owner ruled on 2026-12-04 (BRIEF «Governing decision»): every working day gets one extra hour of reserve, for everyone, that is not blocked and needs no special logic; the norm (capacity) stays the contract hours. So the window becomes start + capacity + 60 and nothing else about the layout changes. A fully laid-out day then holds 9h of work against 8h of capacity.

Three things must be settled:

1. **Where the +60 lives.** The end is computed in four places: org's `workingDayEnd` and its midnight check (F-2, F-3), scheduling's `workingSlotOn` and `workingHoursOn` (F-6, F-7), the day view's web code (F-14) and the org form's live hint (F-4).
2. **How a 9h day reads.** Every view judges overbooking against capacity (F-9, F-10). Shipped as is, every fully laid-out day reads «Overbooked · +1h over».
3. **What the web keeps computing.** The day view repeats the window formula to place bars and read gestures (F-14).

## Decision drivers

- The owner ruling: one hour more for everyone, nothing blocked, no special logic, norm unchanged.
- One owner for the working-hours rule; org's record, scheduling's layout and the web must not disagree on the end.
- No module-graph change, no new permission, no per-person field, no migration.
- Stored pieces stay valid; the past never moves automatically (schedule-effort-allocations D-08).
- The overbooking signal stays meaningful: it is the only load warning left since saves stopped asking (F-13).

## Considered options

### A. The lunch rule and stored work minutes (the first draft of this ADR) — rejected

A one-hour lunch counted once per day, inside the piece in which the day's work first passes half the capacity; a piece's wall length = work + 60 for that piece; a new `allocation_segments.work_minutes` column with a backfill, every reader of wall length switched to it, `LayoutPiece.minutes` on the wire, the redacted estimate counting work minutes, a resize dead zone of one hour after the half, and a one-off re-layout from today at release. A fully laid-out day read 8h / 8h.

**Rejected by the owner ruling of 2026-12-04**: lunch is not mandatory and needs «no special conditions or logic»; a 9h task day is 9h. The design was also the bulk of the cost (three L tasks, a migration, a release command).

### B. Where the +60 lives

- **B1. Org owns it (chosen).** `WORKING_DAY_RESERVE_MINUTES = 60` in `modules/org/src/domain/employee-record.ts`. `workingDayEnd = start + capacity + 60`; the AC-27b check becomes start + capacity + 60 ≤ 24:00 for new or changed hours (same skip for unchanged stored hours). `OrgApi.ResourceTerms` gains `reserveMinutes` (60 for everyone). Scheduling's `WorkCalendar` and `workingHoursOn` take it from the terms. `workingDayEndMinute` on the org contract then means the window end, which the record row already shows (F-4).
- **B2. A scheduling-only constant** in `work-calendar.ts` / `working-hours.ts`. Smallest diff, but org's `workingDayEndMinute`, the record row and the form hint keep saying 17:00 while the board says 18:00, and org's midnight check lets a window end at 24:59.
- **B3. The constant in both modules.** Two owners of one rule; they agree only by convention, as today's three copies do.
- **B4. Export the constant from `@arv/org`'s root.** A facade exports the tag, public IDs and events only (`.claude/rules/backend/modules.md`); a constant is not a facade method.

### C. How a day above capacity reads

- **C1. Unchanged rule: overbooked above capacity.** A 9h day reads «Overbooked · 9/8 · +1h over» with the overload tint on the day view, timeline, own schedule and own timeline; a 40h allocation from Monday reads «Overbooked · 40/40 · Over on 4 days» on the board; a continuous queue reads «+5h over» every week, the popover «… is 5h over capacity», and team totals count everyone with a full queue as over. The free list gives a 40/40 week 4h free (Friday). No code change.
- **C2. Overbooked above the window (chosen; open question 1 ruled by the owner, 2026-12-04).** A day is overbooked when allocated > capacity + reserve (on a day with capacity), or, on a leave day, when it carries any work (unchanged). A week when allocated > capacity + reserve × days with capacity, or it holds an overbooked day. Figures, fill and free hours stay against capacity: a 9h day reads «Fully booked · 9/8», fill 100%. One rule in `overbooking.ts`, `daily-figures.ts` and `weekly-figures.ts` (`cellState` takes the week's window), which every view already reads; the web needs no new state. Restores the invariant the code and glossary assume, «the queue never overbooks» (F-13).
- **C3. Overbooked above capacity, but drawn as a softer «over norm» state.** A new state across contracts, board, day view, legend and timeline marks. More surface than C2 for the same information.

### D. What the web computes

- **D1. The api sends each day's window (chosen).** `DayCell.workingHours: TimeSpan | null` (additive; the timeline already sends `TimelineRow.workingHours`). The day view's `workingHoursOf`, `dayPosition` and `workingHoursScale` read it. The org form's live hint keeps one web helper adding 60 min, since it shows unsaved values; its test pins it to the api record.
- **D2. The web adds 60 to its formula.** Keeps a fourth copy of the rule.

## Decision outcome

**Chosen: B1 + C2 + D1** (accepted by the owner, 2026-12-04, with open questions 1–5 ruled as their defaults).

- **B1** keeps one owner. Working hours already live on the employee record (schedule-daily-view B-01 decision 4), org already validates the end, and the record row shows the window with no web change. `reserveMinutes` on the terms makes a later per-person value a data change, which the owner does not ask for now. Scheduling → org exists, so the module graph is unchanged.
- **C2** is the reading of the ruling «if we schedule 9 hours a day, so be it»: a 9h day is a normal full day, not a warning. The owner confirmed it on 2026-12-04 (open question 1); T04 builds it.
- **D1** removes the formula from the web's scheduling code.

### What changes in scheduling

- `workingSlotOn` → `{start, start + capacity + reserve}`, whole minutes, cut at 24:00 (unchanged cut). `workingHoursOn` the same, exact, and now also cut at 24:00 (today it is not, F-7; a stored record past the new check would otherwise give a band past midnight).
- Everything that reads the slot follows with no further change: layout, `estimateUntil`, gesture outcomes, reflow contiguity, the import queue, the timeline band, leave filling it and free spans.

### Migration

None. The +60 is a constant; pieces stay clock minutes; the start column has no database check (F-1).

## Consequences

**Positive**
- Smallest change that meets the ruling: two constants' worth of logic plus the overbooking threshold; no migration, no contract break, no release command.
- A piece's hours stay its wall length, so load, history, import, redaction and the timeline block's «9h» need no change.
- The timeline selection (wall-clock, D-07) and the layout now agree: selecting 09:00–18:00 lays out as exactly that day.

**Negative**
- A day booked to capacity (09:00–17:00) shows 17:00–18:00 as free time on the timeline while the free list shows 0h for it (capacity-based). Kept by ruling (open question 5).
- Existing queues keep ending at 17:00 until a save or an event lays them out again (no re-layout, ruled by open question 2). Meanwhile manual pulls judge contiguity on the new window (F-16), so the free hour 17:00–18:00 on a stored day is a gap: shrinking or removing an allocation stops pulling the queue at the first stored day boundary. A holiday, leave or terms event lays that person's queue out again from today on.
- A record whose start + capacity ends between 23:00 and 24:00 keeps saving unchanged but gets a window cut at 24:00 (less than 60 min of reserve). Ruled so (open question 3); the release counts such records.
- Under C2 the overbooking threshold and the free figures use different numbers (window vs capacity); the glossary must say so (T01).

**Neutral**
- The 15-minute grid holds: the window end is on the grid exactly when start + capacity is (part-timers already end off it). Needs-attention overflow past the employment end is unchanged. Leave fills the window and counts its capacity.
- The timeline axis needs no change: it is at least 08:00–18:00 and widens around every band (F-15).
- Contracts grow additively: `DayCell.workingHours`. `TimelineRow.workingHours` and org's `workingDayEndMinute` keep their shape and mean the window.

## Links

- Brief: section references are to `git show ec0d17c:docs/features/working-day-lunch/BRIEF.md`; decisions: [WDL](../decisions.md#wdl-working-day-lunch) D-01–D-08, AC-01–AC-12
- Supersedes: schedule-daily-view [BRIEF](../decisions.md#sdv-schedule-daily-view) B-01 decision 4, [PRD](../decisions.md#sdv-schedule-daily-view) non-goal «breaks inside the working day»; schedule-effort-allocations [ADR-0001](./sea-0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md) «Working hours stay as defined in schedule-daily-view»
- Related: schedule-effort-allocations [ADR-0003](./sea-0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md) (gesture layer), [resource-scheduling ADR-0005](./rs-0005-compute-capacity-and-availability-on-read.md) (capacity on read)
