---
id: T22
title: "Web: no mode on the form, a gesture in a view with hours takes its day, resize on every run, controls removed, «Switch to…» by the clock outside the window (D-10–D-12)"
layer: "ui"
deps: ["T21"]
acs: ["AC-25", "AC-26", "AC-27", "AC-28", "AC-29", "AC-30", "AC-32"]
owner: "TBD lead"
estimate: "L"
stage: "S6"
status: "review"
---

# T22 — Web

- «New allocation»: no «Any time» and no «Chosen by the estimate»; a create sends no mode, except «Switch to…», which sends `byClock: true` when now lies outside the person's window that day.
- Gesture layer on the «Days» grid, the «Day» timeline and my schedule: the press takes the day under the pointer; the steps table and the drop name it (`date`, `detachDay`); the drop sends the step's `byClock`. Every run has a right-edge handle. The preview says when the run turns by the clock or back to ordinary.
- Removed: «Detach this day», Alt-drag, the key D, «Follow previous / Unlink», the click on the link mark (the mark stays as a sign).
