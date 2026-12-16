---
id: T20
title: "Day views edit a day: run detach with estimate and mode, the place decides the mode, join on the clock, ordinary by default (D-10–D-13)"
layer: "domain"
deps: []
acs: ["AC-25", "AC-27", "AC-28", "AC-29", "AC-30", "AC-31"]
owner: "TBD lead"
estimate: "L"
stage: "S6"
status: "review"
---

# T20 — Day edits in the domain (D-10–D-13)

## Rules

- **Run** (`runOf`): the pieces of a booking glued through midnight (one ends at 24:00, the next starts at 00:00 of the next day) with the grabbed day among them.
- **Detach** (`reflow` `detach`) takes the run of `date`, not the day alone, and optionally a new estimate and mode. The first run keeps the id; otherwise the run is a new part of the split and the runs after it another part, both anchored where they are.
- **Change** (`changeWorkAllocation`): `detachDay` goes with a start, an estimate and a mode. Its start defaults to the run's start. A booking that is one run takes the plain move or resize.
- **Gesture steps** on `day` / `quarter` take the run of the grabbed day (default: first for a move, last for a resize). Moves and resizes step through the clock time of every open day. Each step's mode is by the clock when the run's clock span from the drop leaves the working window of a day it lies on, else ordinary (`byClockAt`). The `week` step is unchanged.
- **Join** (`joinNeighbours`): same split, same mode, and the later part follows the earlier one or starts at its end with no free clock time between.
- **Create** without a mode is ordinary. `byClockByEstimate` and `usualWindowMinutes` go.

## ACs

AC-25, AC-27–AC-31 as unit tests on `reflow`, `changeWorkAllocation` and `workGestureOutcomes`; the old D-02 / AC-06 / D-07 tests follow the new rules.
