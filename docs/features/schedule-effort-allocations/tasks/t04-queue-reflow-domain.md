---
id: T04
title: "Reflow a person's queue in scheduling/domain: insert with split, move, resize, remove, chain push/pull with gaps, reflow from a floor instant"
layer: "domain"
deps: ["T03"]
acs: ["AC-03", "AC-04", "AC-05", "AC-07", "AC-08", "AC-10"]
files_hint: ["modules/scheduling/src/domain/reflow.ts", "modules/scheduling/src/domain/reflow.test.ts", "modules/scheduling/src/domain/layout.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "done"
---

# T04 — Reflow a person's queue in scheduling/domain: insert with split, move, resize, remove, chain push/pull with gaps, reflow from a floor instant

> Backend core · layer `domain` · estimate L · blocked by T03 · ACs AC-03, AC-04, AC-05, AC-07, AC-08, AC-10

## Why

BRIEF D-04–D-08, D-10, D-17. This is the heart of the new model: every write and every event goes through it, and the gesture outcome table is computed from it.

## What

`reflow.ts`: given the person's work allocations (ordered queue) and an operation (`insert`, `move`, `resizeEnd`, `remove`, `recalculate(calendarChange)`), return the new queue: split on insert inside an allocation (A1/A2 keep project + title, estimates sum), push the contiguous chain later (absorbing gaps first), pull the contiguous chain earlier on shrink/remove (stop at a gap), never move anything before the `floor` instant (today for events, none for manual edits), and report per allocation: changed / created-by-split / shifted, touches-past, overflows employment end or close date. Leave is a fixed obstacle in the calendar, never moved.

Files: `modules/scheduling/src/domain/reflow.ts`, `modules/scheduling/src/domain/reflow.test.ts`, `modules/scheduling/src/domain/layout.ts`

## Definition of Done

- [x] Rule-table tests pass for AC-03 (split A1 → X → A2, estimates preserved), AC-04 (chain pushed, gap absorbed, allocation after a large gap unchanged), AC-05 (chain pulled back up to a gap), AC-07 (holiday added: reflow only after the floor, the past part fixed), AC-08 (overflow past employment end flagged, not dropped) and AC-10 (resizeEnd changes estimate and pushes the chain); a property test shows no two work allocations ever overlap after any operation.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Keep it pure and fast: the outcome table (T10) calls it once per step, ≤ ~200 times per gesture. The property test uses `FastCheck` re-exported by `effect` (no new package).

### Decisions taken in T04 (narrowest reading of the BRIEF; T05/T08/T10 build on them)

- **Gap (D-05).** Two neighbours are contiguous when no free working time lies between one's end and the next one's start. Nights, non-working days, holidays, leave and closed-project blocks are not working time, so they never make a gap; one free working minute does. Pushes need no threshold: a pushed allocation starts at the previous one's new end only if that end now overlaps it, so a gap absorbs growth first and the first allocation not overlapped stops the ripple. Pulls follow only allocations contiguous with the previous one's old end.
- **Start inside another allocation (D-06).** An insert or a move splits the allocation it lands inside: working time of it lies both before and after the start (a start in its non-working time, e.g. Mon 20:00 inside Mon–Wed, splits too). A start exactly at an allocation's start puts the new one before it, and that one is pushed, not split.
- **Move = start only, push without pull (AC-09).** A move takes the allocation out without pulling the chain behind its old place (the old slot stays free), then inserts it at the new start: split what it lands inside, push what follows. The moved allocation itself is never split, except around a closed-project block.
- **Resize keeps the stored head.** `resizeEnd` cuts the stored pieces (shrink) or lays the extra minutes out from the old end (growth); pieces before the old end are not laid out again, so a resize never rewrites the past by relayout.
- **Remove** pulls the contiguous chain back to where the removed allocation started, so a gap before it stays.
- **Floor** is a date and only `recalculate` has one: pieces before it are kept as stored, an allocation straddling it keeps its past pieces and lays the rest out from the floor, and contiguity is judged on the calendar the stored layouts were made on (`before`). Manual operations have no floor (D-10).
- **Closed projects and the employment end:** see ADR-0001 «Rulings after acceptance (2026-11-28)».
- **Split parts can be off the 15-minute grid** (e.g. A1 ending at a part-timer's 15:24 day end). Reflow keeps exact minutes; whether the aggregate accepts or rounds such estimates is T05's call.
- **Ids for split parts** come from the caller (`ctx.newId`), so the domain stays pure. Reflow does not refuse anything: the edited allocation is never treated as fixed, and the aggregate (T05) checks project-open, employment and grid rules before calling it.
