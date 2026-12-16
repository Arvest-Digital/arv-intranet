# Interim report — planner-tracker (2026-12-12)

Stages 1 and 2 of 5 are built, tested and committed on `fix/owner-findings`. Stages 3–5 are not started. Decisions and acceptance criteria: [BRIEF](./BRIEF.md). Tasks: [tracker](./tasks/tracker.md). Release steps: [release.md](./release.md).

## Where it stands

| Stage | What | State |
|---|---|---|
| 1 | One booking over days and midnight, join on contact, detach a day, grid preview (D-01–D-03, AC-01–AC-09) | Done. Commits `cc32207`…`7928e8e` |
| 2 | Anchor and «follows», pushed work returns (D-04, D-05, AC-10–AC-12) | Done. Commits after `7928e8e` |
| 3 | Default mode by estimate, one 24 h day scale, start where dropped (D-06, D-07, AC-13–AC-16) | Built 2026-12-13, in review (T09–T13). Rulings made while starting it are in the BRIEF |
| 4 | «Now» line and quick actions (D-08, AC-17–AC-19) | Built 2026-12-13, in review (T14–T16) |
| 5 | Plan and fact apart (D-09, AC-20–AC-24) | Built 2026-12-13, in review (T17–T19). Open question 1 ruled: a timer and spans |
| 6 | One mode at creation, day views edit a day, join on the clock (D-10–D-13, AC-25–AC-32) | Built 2026-12-16, in review (T20–T23) |

## What changed for users

**Stage 1**
- A booking over midnight or several days is one allocation drawn per day. Dragging any day moves the whole booking, and dragging back removes the part after 00:00.
- Split parts join when no free time lies between them, across midnight, nights and weekends too.
- A single day can be detached: Alt-drag, «Detach this day» in the popover, or the key D.
- During a drag, every allocation that would move is outlined at its new place with «+Nh».

**Stage 2**
- Every allocation remembers where it was put (its anchor). Work the queue pushed returns there when room frees up, never earlier.
- Work put exactly at the end of other work follows it both ways, across the night too. A link mark shows it; «Unlink» and «Follow previous» toggle it.
- When work is removed or moved away, the work that followed it takes its place.
- Pushed bars show «+1h 30m», and the timeline marks where they were put.

## What changed in the system

- **Domain** (`modules/scheduling/src/domain/reflow.ts`):
  - Removed: the per-day cut (`cutIntoDays`) and the four pull rules (gap in working or clock time, «a manual pull never crosses a day», the vacated-time join).
  - In their place, one `settle` rule: a follower starts at the previous end; anchored work starts at `max(anchor, previous end)`.
  - New operations: `detach` and `link`.
- **Data:** migration `0013_scheduling_anchor`, additive and drizzle-generated: nullable `anchor_on`, `anchor_at_minute` and `follows`. There is no backfill. Rows without an anchor are anchored at their start, and «follows» is inferred from contact with the work before them.
- **Contract** 0.10.0 → 0.12.0, additive:
  - added `detachDay`, gesture kind `detach` with `date`, `follows` on a change, and `follows` / `pushedMinutes` on bars;
  - `AllocationMove.dayPart` is deprecated.
- **Docs:** the BRIEF, glossary (`CONTEXT.md`: anchor, follows, ripple, split) and `data-model.md` are updated, and the superseded decisions are marked in the schedule-effort-allocations and overtime briefs.

## Checks (last run 2026-12-12)

| Check | Result |
|---|---|
| `pnpm lint`, `pnpm typecheck` | clean |
| Unit: scheduling / web / contracts | 945 / 795 / 281 passed |
| Integration, scheduling | 184 passed |
| e2e, `tests/scheduling` | 67 passed |
| Browser check (light/dark, 1280/1920) | not done |

## Found and fixed while building

- The Alt-drag preview answered 500: the estimate went negative when the detached day joined another part.
- An allocation moved away and back within one save was reported as shifted, which added a needless history entry.
- Work dropped at the end of a split head did not follow it, and ordinary work started at the next morning did not follow the work that ended the evening before.
- Events inferred «follows» on the new calendar instead of the one the layout was made on.
- The link mark was a 16 px target, which failed the accessibility audit. It is now 24 px.
- A split's continuation read as «pushed 15h».

## For the owner to look at

1. **A move reorders a chain.** If B followed A and A is dragged a day later, B takes A's place and A goes after it, like reordering a list (BRIEF, stage 2 rulings).
2. **Rows without an anchor show no link mark** until they are saved again, although they already behave as followers when they touch the work before them.
3. **The link mark covers most of the grab area of a short bar** on the 2-week day view.
4. **Removing a split part can pull its follower into the past.** The past-change confirmation catches this. An employee removing their own parts can also move a part they cannot see (one past their employment end).
5. **A 3 h by-clock booking over midnight** is about 10 px wide on the week view and hard to click. Stage 3's single day scale should fix this.
6. **The outline of a moved allocation** only shows on a project row the person already has in the view.

## Next

Stage 3 has every decision it needs. Its tasks are written when the work starts:
- the default mode by estimate (up to the person's window: by the clock; longer: over working days);
- every view on one 00:00–24:00 day scale, the same for all rows;
- a bar dropped outside the window starts where it was dropped and turns by-clock.
