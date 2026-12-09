---
status: Accepted
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-11-28"
feature_size: L
stage: "04-05"
ticket: "BRIEF D-01–D-08, D-17 (docs/features/schedule-effort-allocations/BRIEF.md)"
---

# 0001 — Lay out allocations from a start and an estimate over working time, in a per-person queue that ripples and splits

- **Status:** Accepted
- **Date:** 2026-11-28
- **Deciders:** dmitro.b (author / owner) in the follow-up interview of the 2026-11-28 review round

## Context

Today an allocation is a date range with one daily time interval repeated on every working day ([schedule-daily-view ADR-0002](../../schedule-daily-view/adr/0002-store-daily-time-interval-as-minutes-on-segments-and-drop-the-rate.md)). It is stored as effective-dated segments, and the past is frozen: changes apply from today and started allocations can't be moved ([resource-scheduling ADR-0008](../../resource-scheduling/adr/0008-model-allocation-as-effective-dated-segments.md), AC-09b). The 2026-11-28 review found that this drifted from the original idea (BRIEF §1, §2 R-1, R-2, R-4, R-9):
- a planner books **a start and an estimate** («Mon 10:00 + 20 h»), not an end date, and the end follows from the person's working hours;
- an allocation is one stretch of work on one project, and one piece of work can come back as several stretches;
- the customer wants to correct past time;
- the overbooking and time-overlap warnings carry a lot of rules for a case the owner wants to rule out for work.

This ADR fixes the model every later task of the epic builds on: what an allocation stores, how its per-day pieces are found and kept, how one person's allocations relate to each other, and what moves them.

## Decision drivers

- BRIEF D-01, D-02: start (date + time, 15-minute step) + estimate (0.25 h step) + optional title; laid out back-to-back over working time.
- BRIEF D-03: a later change in capacity must not silently rewrite stored history.
- BRIEF D-04–D-06: a person's work never overlaps in time; gaps are respected; «switched to another task, then came back» must be expressible.
- BRIEF D-07, D-08, D-17: working-time events and limits change future layouts only, keeping estimates.
- BRIEF D-09, D-10: the past is editable by hand, with confirmation.
- Reads stay reusable: the per-day layout keeps landing in `allocation_segments` (BRIEF §2 «Scope verdict»).
- [resource-scheduling ADR-0009](../../resource-scheduling/adr/0009-store-minutes-and-compute-in-1-420-minute-ticks.md): integer minutes stored, no new packages.

## Considered options

1. **Start + estimate, layout stored on save, per-person queue with ripple and split.**
   - An allocation stores its start (date + minute of day, 15-minute step), its estimate in minutes (15-minute step) and an optional title (≤ 200 chars, D-18). There is no end date: the end is computed.
   - The **layout** lays the estimate out back-to-back over the person's working hours from the start. It skips non-working time, non-working days, public holidays and leave (D-02, AC-02). While an allocation runs, the person is on it 100%.
   - The layout is **materialised on save** into `allocation_segments`, one row per day. Segments stop being effective-dated terms and become the stored per-day layout (D-03).
   - A person's work allocations form a **queue** and never overlap in time (D-04). Leave is not in the queue. It stays a whole-day date range and is a fixed anchor that work flows around (D-11).
   - **Split** (D-06, AC-03): a new allocation X whose start falls inside A splits A into A1 (before X) and A2 (the rest, after X). A1 and A2 keep A's project and title, and A1 + A2 = A's estimate. The order becomes A1 → X → A2 → the rest of the chain. History: A gets `split`, and A2 is `created` via split.
   - **Ripple** (D-05, AC-04, AC-05): growing or inserting moves the contiguous chain behind the change later. A gap is used up first, and allocations after a big enough gap stay put. Shrinking or removing pulls the contiguous chain back earlier, and allocations after a gap stay put. Each moved allocation keeps its estimate and is laid out again from its new start.
   - **Reflow** (D-07, D-08, AC-07): a public holiday added or removed, leave booked, changed or removed, or a change to contract hours, working days or working-day start recalculates the affected people's stored layouts **from today on**. Estimates are kept and ends move. The part before today never moves automatically.
   - **Limits** (D-17, AC-08): a ripple or reflow that pushes an allocation past the employment end or the project close date is saved, and the part past the limit is marked needs attention. Setting an employment end or closing a project trims estimates at that date (history `trimmed`), as closing a project does today.
   - **Past edits** (D-09, D-10): a user with edit-allocations may change an allocation that touches days before today. A manual change ripples in the past too, and before saving the user confirms a list of every allocation it moves. The D-08 floor applies only to automatic events.
2. **Start + estimate, layout recomputed on read («recompute on read»).** Store only start, estimate and title, and compute the per-day pieces from the current work calendar on every read.
3. **Start + estimate, overlaps allowed with a warning («overlap with warning»).** Keep allocations independent. A new allocation on booked time is saved after the user confirms a time-overlap warning, as today (schedule-daily-view AC-25).
4. **Queue that closes every gap («compact queue»).** Any change re-packs the person's whole queue from the change onwards, so allocations always sit back-to-back and every gap disappears.
5. **Ripple by a fixed delta («shift-by-delta»).** When an allocation grows, moves or shrinks by some amount of time, every later allocation moves by the same amount, keeping its start and end offsets instead of being laid out again.
6. **Keep the date range + daily interval on effective-dated segments** (the shipped model: resource-scheduling ADR-0008 with schedule-daily-view ADR-0002), and only change the UI.

## Decision outcome

**Chosen:** Option 1. It is what the owner decided in the interview (D-01–D-08, D-17), and it is the only option that holds the original idea: a planner enters «start + 20 h», the board shows where those hours land, and the shown plan is the stored plan.

- **Option 2 (recompute on read)** was rejected in D-03. A later change in capacity, such as a new contract or a holiday added afterwards, would silently rewrite what the history and the board show for days already worked. Storing the layout and recalculating it only on named events (D-07), from today on (D-08), keeps the past stable and makes every move visible in history (`reflowed`).
- **Option 3 (overlap with warning)** was rejected in D-04. While an allocation runs the person is on it 100% (D-02), so two work allocations at the same time contradict each other. The warning rules (per day, per week, «made worse») are the complexity R-9 wants gone. D-16 removes overbooking and time-overlap confirmations from work saves.
- **Option 4 (compact queue)** was rejected in D-05. A gap a planner leaves on purpose is information. Closing it on every change would move allocations far from the edit, which the planner never touched.
- **Option 5 (shift-by-delta)** breaks the layout rule. A fixed shift can land work on nights, weekends, holidays or leave (against D-02 and AC-02), and it can't use up a gap first (against D-05). Laying each moved allocation out again from its new start, keeping its estimate, gives both properties.
- **Option 6 (keep the shipped model)** can't express «Mon 10:00 + 20 h» (R-1), keeps the past frozen (R-2) and makes stretching change total hours as a side effect (R-4). The scope verdict in BRIEF §2 accepts that the write side changes at the core.

## Consequences

**Positive**
- One rule set (layout, queue, ripple, split, reflow) answers create, change, remove, drag, resize, import and every working-time event. It is pure domain logic in `scheduling/domain` and can be covered by rule-table tests and by a property test that no two work allocations ever overlap (T03, T04).
- Reads stay cheap and mostly reusable: per-day hours are still rows in `allocation_segments`, so board, day view, timeline and free list sums don't depend on the layout algorithm.
- «Switched to another task, then came back» is a split: two allocations on the same project and title, each with its own history.
- History is complete: every allocation moved by someone else's change gets its own `shifted` entry and every one moved by an event a `reflowed` entry, attributed to the user whose action caused it (BRIEF §3 defaults).

**Negative**
- One save can now write many allocations of one person. Saves for one person are serialized with a lock per employee inside the unit of work, and a drop still sends the version the bar showed (BRIEF §3 defaults, AC-17).
- Events fan out: a public holiday reflows up to ~100 people in one transaction (epic risks, T09). org and projects reach scheduling only through host-wired ports ([resource-scheduling ADR-0007](../../resource-scheduling/adr/0007-invert-capacity-and-close-checks-through-host-wired-ports.md)), with no new module edge.
- The aggregate, its commands, the contracts, the allocation form, import and every gesture change shape. The contract change is not additive and is allowed only because there is no production data ([ADR-0002](./0002-replace-test-allocations-without-conversion.md)).
- Past edits are possible, so the history is the record of what changed in the past, not an immutability guarantee.

**Neutral**
- Capacity and availability are still computed on read ([resource-scheduling ADR-0005](../../resource-scheduling/adr/0005-compute-capacity-and-availability-on-read.md)). Only the allocated side is stored as a layout.
- Working hours stay as defined in schedule-daily-view: working-day start on the employee record plus daily capacity. They now drive the layout instead of only being marked on the timeline.
  > **Superseded by** [working-day-lunch](../../working-day-lunch/BRIEF.md) [ADR-0001](../../working-day-lunch/adr/0001-widen-the-working-window-by-one-hour-capacity-unchanged.md): working hours = working-day start + daily capacity + 60 min, owned by org; capacity unchanged.
- Load figures, needs-attention marks and the free list stay (D-16), but work saves never ask to confirm overbooking or a time overlap (AC-18).
- Leave keeps its shape: a whole-day date range, dragged by whole days (D-11, AC-20).

## Rulings after acceptance (2026-11-28)

The owner ruled on two points left open by the decision above. They refine it and do not change the chosen option. Implemented in T04 (`modules/scheduling/src/domain/reflow.ts`, `layout.ts`).

1. **Overflow past the employment end keeps laying out (option B).** A ripple or reflow that pushes work past the employment end lays it out further over the person's usual working pattern, as if employment continued (same terms and weekly pattern, public holidays and leave still skipped). Each piece past the end is flagged `pastEmploymentEnd`, and each piece past the project close date `pastProjectClose`: the «part past the limit» of D-17, marked needs attention. Nothing is dropped. `layout` keeps its behaviour (stops at the end, reports `overflowMinutes`), and `layoutPastLimits` is the variant reflow stores.
2. **No ripple on closed projects.** A ripple or reflow never moves an allocation of a project closed before today. Such allocations are fixed blocks in the queue: reflow treats their pieces like non-working time, and the pushed or pulled chain flows around them. An allocation that would run through one is split around it under the D-06 rule (same project and title, estimates summed; the part after the block is `createdBySplit`). A fixed block never makes a gap (D-05). Whether the operation's own allocation may be edited when its project is closed stays the aggregate's rule (T05), not reflow's.

## Links

- Brief: [../BRIEF.md](../BRIEF.md) §1, §2 R-1, R-2, R-4, R-9; §3 D-01–D-11, D-16–D-18 and defaults; §4 AC-01–AC-08, AC-17, AC-18; §5
- Tasks: [../tasks/_epic.md](../tasks/_epic.md) T03, T04, T05, T08, T09
- Supersedes: [resource-scheduling ADR-0008](../../resource-scheduling/adr/0008-model-allocation-as-effective-dated-segments.md), [schedule-daily-view ADR-0002](../../schedule-daily-view/adr/0002-store-daily-time-interval-as-minutes-on-segments-and-drop-the-rate.md)
- Related ADR: [0002](./0002-replace-test-allocations-without-conversion.md), [resource-scheduling ADR-0005](../../resource-scheduling/adr/0005-compute-capacity-and-availability-on-read.md), [resource-scheduling ADR-0007](../../resource-scheduling/adr/0007-invert-capacity-and-close-checks-through-host-wired-ports.md), [resource-scheduling ADR-0009](../../resource-scheduling/adr/0009-store-minutes-and-compute-in-1-420-minute-ticks.md)
