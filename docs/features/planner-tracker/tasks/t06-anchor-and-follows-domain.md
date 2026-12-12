---
id: T06
title: "Anchor and «follows» in the queue: pushed work returns, following work moves both ways (D-04, D-05, AC-10)"
layer: "domain"
deps: ["T01"]
acs: ["AC-10", "AC-11", "AC-12"]
owner: "TBD lead"
estimate: "L"
stage: "S2"
status: "review"
---

# T06 — Anchor and «follows» (D-04, D-05)

## Rule

Every work allocation is either **anchored** (it remembers the start it was put at) or **follows** the allocation before it in the queue. After any change, the queue is laid out in time order:

- a following allocation starts at the previous one's end;
- an anchored one starts at `max(anchor, previous end)`.

One rule replaces push, pull, the gap test (working time or clock time), «a manual pull never crosses a day», and the vacated-time join.

- **Push:** something grows into B, so B starts at the new end. Its anchor stays.
- **Return:** the cause goes away, so B goes back to its anchor, never earlier than it (AC-10).
- **Following work** moves with the work before it both ways, across days and midnight (AC-11).
- **Fixed blocks** and floors are unchanged.

## What sets the anchor

| Event | Result |
|---|---|
| Create, move, detach | anchor = the new start; follows = the start equals the previous allocation's end |
| Resize, title change, mode change | unchanged |
| Push by the queue or by an event | unchanged |
| A split's continuation (A2 after X) | follows. When X leaves, A2 follows A1, touches it and joins (S-6 without the vacated rule, AC-12) |
| The tail of a detach | anchored where it stays |
| Fixed-block parts | anchored at their start |
| Stored data | `anchor` null = its current start, follows false. No backfill |

## Data

Additive, drizzle-generated: `scheduling.allocations.anchor_on date NULL`, `anchor_at_minute integer NULL` (null = the start), `follows boolean NOT NULL DEFAULT false`.

## ACs

- AC-10: A by the clock Mon 20:00–23:00, B Tue 00:30–02:00. Move A to 22:00 and B is at 01:00. Move A back to 21:00 and B returns to 00:30.
- AC-11: B created at A's end (follows). A shrinks by 1 h and B moves 1 h earlier; A grows and B moves later; across a night for ordinary work.
- AC-12: A1 → X → A2, with X moved away. A2 follows A1 and joins it.
