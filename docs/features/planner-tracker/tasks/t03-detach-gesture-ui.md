---
id: T03
title: "Alt-drag and «Detach this day» on every view, with preview and keyboard (D-03, AC-08)"
layer: "ui"
deps: ["T02"]
acs: ["AC-08"]
files_hint: ["apps/web/app/features/scheduling/gesture.ts", "apps/web/app/features/scheduling/components/gesture-island.tsx", "apps/web/app/features/scheduling/components/allocation-popover.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "review"
---

# T03 — Detach gesture (D-03, AC-08)

- Alt (Option) held when the drag starts on a piece of a multi-piece bar → the gesture kind is `detach` for that piece's date. The preview title reads «Detach Tue 15 Dec».
- In the popover of a multi-piece booking: «Detach this day», which starts a keyboard detach gesture (arrows, Enter, Escape) on the piece the popover opened for.
- A plain drag of any piece is a move of the whole booking (AC-04).
- Tests: gesture state tests for the kind and the date, a popover test.
