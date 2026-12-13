---
id: T10
title: "Ordinary work dropped outside the working window starts where it was dropped and turns by the clock (D-07)"
layer: "domain"
deps: ["T09"]
acs: ["AC-15"]
owner: "TBD lead"
estimate: "M"
stage: "S3"
status: "review"
---

# T10 — Drop outside the window (D-07)

## Rule

On the hour and quarter steps (`day`, `quarter`), a move of an ordinary allocation steps through **every hour (quarter) of every open day**, as a by-clock move does.

- A start inside the start day's working window saves as before, ordinary.
- A start outside it (an evening, a night, a weekend, a holiday) saves with `byClock: true`: the booking starts where it was dropped and is laid out by the clock.
- The step carries the mode it saves (`GestureStepOutcome.byClock`, contract 0.13.0). The drop sends `byClock` when it differs from the bar's, and the preview says «turns by the clock».
- Unchanged: the weeks board (`week` step, one working day), the right-edge resize, detach, and by-clock work, which never turns ordinary by a gesture.

## ACs

- AC-15: Ordinary A 3 h Mon 10:00–13:00, window 09:00–18:00. Drag A to Mon 20:00 → A Mon 20:00–23:00 by the clock; the preview says so before the drop. Drag it back to Tue 10:00 → it stays by the clock (gestures never turn work ordinary).
