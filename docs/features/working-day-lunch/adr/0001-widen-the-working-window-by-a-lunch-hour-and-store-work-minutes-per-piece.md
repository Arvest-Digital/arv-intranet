---
status: Proposed
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-04"
feature_size: M
ticket: "BRIEF D-01–D-08 (docs/features/working-day-lunch/BRIEF.md)"
---

# 0001 — Widen the working window by a lunch hour owned by org, count lunch once per day, and store work minutes per piece

- **Status:** Proposed
- **Date:** 2026-12-04
- **Deciders:** dmitro.b (author / owner), to accept in T01

## Context

Today a day's working time is one slot, start + daily capacity (BRIEF F-6), and a piece's work is its wall length (F-8). The owner wants one hour of flexible lunch every working day for everyone (D-01, D-02, D-08), capacity unchanged (D-03), and a full day laid out to the window end (D-04). Once the window is capacity + 60, wall length ≠ work for any piece that includes lunch. Three things must be settled:

1. **Where the +60 lives.** The end is computed in three places today: org's `workingDayEnd` (F-2, F-3), scheduling's `workingSlotOn` and `workingHoursOn` (F-6, F-10), and the web, twice (F-4, F-14).
2. **How a stored piece's work minutes are known.** Several readers compute `endsAtMinute − startsAtMinute` (F-8, F-9); the wire piece has no minutes (F-13).
3. **The lunch rule's shape.** The owner's default (open question 1) decides per piece. Applied per piece in a queue it can overbook: a 4h piece 09:00–13:00, then a 4h piece 13:00–17:00 (4h ≤ half, no lunch), then the next queued allocation gets 17:00–18:00, so the day holds 9h of 8h.

## Decision drivers

- One owner for the working-hours rule; scheduling, org and web must not disagree on the end (today they agree only because they repeat the same formula).
- A day never lays out more than its capacity (D-03; overbooking glossary: «work laid out in a queue never books more than the working hours»).
- Nothing booked before release changes its load; the past never moves automatically (schedule-effort-allocations D-08).
- Same results as every owner example (D-04, BRIEF default rule).
- No module-graph change, no new permission, no per-person field (D-08).
- The 15-minute grid of starts and estimates stays (layout.ts:13-14).

## Considered options

### A. Where the +60 lives

- **A1. Org owns it (chosen).** `LUNCH_MINUTES = 60` in `modules/org/src/domain/employee-record.ts`. `workingDayEnd = start + capacity + LUNCH_MINUTES`; the AC-27b check becomes start + capacity + 60 ≤ 24:00 (same skip for unchanged stored hours). `OrgApi.ResourceTerms` gains `lunchMinutes` (60 for everyone today). Scheduling's `WorkCalendar` and `workingHoursOn` take it from the terms. `workingDayEndMinute` on the org contract then means the window end (09:00–18:00), which the dialog already shows.
- **A2. A scheduling-only constant** in `work-calendar.ts` / `working-hours.ts`. No org change, but org's `workingDayEndMinute` and both dialog texts (F-4) keep saying 17:00 while the board says 18:00, and org's midnight check lets a window end at 24:59.
- **A3. Export the constant from `@arv/org`'s root.** A facade exports the tag, public IDs and events only (`.claude/rules/backend/modules.md`); a constant is not a facade method.

### B. Work minutes of a stored piece

- **B1. Store them (chosen).** `scheduling.allocation_segments.work_minutes integer`, null exactly for leave (like `starts_at_minute`). Backfilled from `ends_at_minute − starts_at_minute`, so every existing piece keeps its load. Layout and reflow write it; every reader in F-8 reads it. Readers fall back to the wall length while the column is null, so the deploy order between migration and Worker carries no risk.
- **B2. Derive them from the rule on read.** No migration, but an existing full-day piece 09:00–17:00 (8h wall) reads as 7h of work + lunch, so every past day drops to 87.5% until re-laid. The past must not move (D-08), so B2 needs a one-off rewrite of past pieces, which the past rule forbids. And the per-day rule (C1) depends on the other pieces of the day and on the capacity *at layout time*: a later contract change would silently re-read old pieces.
- **B3. Store the lunch as a separate flag or segment per day.** Same migration as B1 with a less direct reader (`wall − (hasLunch ? 60 : 0)`), and the «which piece of the day carries it» question is still there.

### C. The lunch rule's shape

- **C1. Once per day, in the piece where the day's work passes half its capacity (chosen).** A day's window is capacity + 60. Its pieces together hold at most the capacity. The piece during which the day's booked work first goes above half the capacity carries the lunch hour: its wall length is its work + 60. It gives the owner's results for every example, since each starts at the window start or is the day's first piece. It differs from a per-piece reading only when a day holds several pieces, where the per-piece reading overbooks (Context 3).
- **C2. Per piece, as worded** (lunch inside any piece holding more than half the capacity). Overbooks a day split in two halves (Context 3) unless the layout also caps the day, which is C1.
- **C3. Lunch only on a full day.** A 7h45 piece ends 16:45 and 8h jumps to 18:00. Every full day lands on the jump, and a near-full day shows 1h15 free on the timeline with 15 min of capacity left.
- **C4. Proportional** (lunch share = work ÷ capacity × 60). Wall lengths stop landing on the 15-minute grid (3h → 3h22m30s), which breaks the grid of ends that gestures and the timeline snap to.

## Decision outcome

**Chosen: A1 + B1 + C1.**

- **A1** keeps one owner. Working hours already live on the employee record (schedule-daily-view B-01 decision 4), org already validates the end, and the dialog stops lying for free. `lunchMinutes` on the terms makes a future per-person lunch a data change, which D-08 does not ask for now. Scheduling → org exists, so the module graph is unchanged.
- **B1** is the only option that keeps past load and history exact without moving the past, and makes the readers in F-8 a mechanical swap. The column is nullable on purpose (leave), so the repo's «add nullable → backfill → NOT NULL» needs only the first two steps.
- **C1** is the owner's rule made additive per day. Open question 1 asks the owner to confirm it.

### The rule in the domain (`modules/scheduling/src/domain/work-calendar.ts`)

- `workingSlotOn` → the window `{start, start + capacity + lunch}`, whole minutes, cut at 24:00 (unchanged cut). `workingHoursOn` (`working-hours.ts`) the same, exact.
- New: the day's **work budget** = capacity, and `half = capacity / 2`. Given the work already on the day before a piece (`before`) and the wall available, a piece of `w` work takes wall `w + (before ≤ half < before + w ? lunch : 0)`, capped so `before + w ≤ capacity`.
- `layout` carries `before` per day: 0 for a fresh day, the stored work of the earlier pieces of that day (queue predecessors and fixed blocks) otherwise. `DayPiece` gains `workMinutes`.
- `estimateUntil` (resize inverse) maps a wall end back to work with the same rule. An end inside the lunch hour after the half maps to the half: the estimate does not change while the edge crosses that hour (BRIEF AC-10; open question 6).

### Migration (drizzle-generated, per `.claude/rules/backend/db.md`)

1. Add `workMinutes: integer()` to `allocationSegments` in `modules/scheduling/src/infrastructure/schema.ts`; `pnpm db:generate` writes the `ADD COLUMN` (next number after the last one on main, today `0009_…`).
2. `drizzle-kit generate --custom` for the backfill: `UPDATE scheduling.allocation_segments SET work_minutes = ends_at_minute - starts_at_minute WHERE starts_at_minute IS NOT NULL AND work_minutes IS NULL`. Idempotent, one statement, no index.
3. `pnpm db:generate` then reports no changes; `pnpm db:status` clean.

The column stays nullable (leave). No `NOT NULL` step: the invariant «work ⇒ work_minutes» lives in the domain, like the clock minutes today.

## Consequences

**Positive**
- Load, free hours, the free list, history and the import queue keep their numbers for the same work (D-03, AC-05). Past pieces never change (D-08 of schedule-effort-allocations); the past-change confirmation is unchanged.
- A fully booked day has no free wall time: under C1 the day's gaps = window − work − lunch = free capacity once lunch is taken. Before lunch is taken (work ≤ half) the timeline trims 60 min from the end of the free spans, so free time always equals free capacity (AC-06).
- The web reads the window from the api instead of repeating the formula (F-4, F-14).

**Negative**
- The layout depends on the day's earlier pieces (`before`). Reflow's cuts and joins (`cutBefore`, `firstMinutes`, `joinPieces`, `hasFreeTimeBetween`, F-8, F-9) must recompute `workMinutes` for a cut piece with the same rule. This is the largest change (T04).
- An end dropped in the lunch hour after the half does not change the estimate (AC-10). A resize there feels like a 60-minute dead zone.
- Existing layouts still end at 17:00 until laid out again. The release lays out everyone's work from today on through the reflow path that a change of working-day start uses (org's `ScheduleReflowHook.apply`), recording `reflowed` history entries (open question 4).
- An employee whose start + capacity + 60 passes 24:00 gets a window cut at 24:00 and less than a full day of work (open question 2).
- Redaction is policy-neutral but has two arithmetic spots: the board's and history's cut estimate is `min(estimate, laid out)` with `laid out` = wall length (`application/board.ts:323`, `application/history.ts:71`). Left as wall length, a cut bar shows up to 60 min a day of estimate past the hidden employment end. Both switch to `workMinutes`, with a redaction matrix row (AC-14).

**Neutral**
- Contracts grow additively: `LayoutPiece.minutes` (work minutes), `DayCell.workingHours` (the day's window, null without one). `TimelineRow.workingHours` and org's `workingDayEndMinute` keep their shape and mean the window.
- The timeline axis needs no change: it is at least 08:00–18:00 and widens around every band (F-15).
- Time overlaps, the 15-minute grid of starts and estimates, needs-attention overflow (counted in work minutes) and leave as whole days are unchanged. Leave fills the window (D-06).
- The timeline selection keeps its wall-clock estimate (D-07): selecting 09:00–18:00 offers 9h.

## Links

- Brief: [../BRIEF.md](../BRIEF.md) D-01–D-08, AC-01–AC-14
- Supersedes: schedule-daily-view [BRIEF](../../schedule-daily-view/BRIEF.md) B-01 decision 4, [PRD](../../schedule-daily-view/PRD.md) non-goal «breaks inside the working day»; schedule-effort-allocations [ADR-0001](../../schedule-effort-allocations/adr/0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md) «Working hours stay as defined in schedule-daily-view»
- Related: schedule-effort-allocations [ADR-0003](../../schedule-effort-allocations/adr/0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md) (gesture layer), [resource-scheduling ADR-0005](../../resource-scheduling/adr/0005-compute-capacity-and-availability-on-read.md) (capacity on read)
