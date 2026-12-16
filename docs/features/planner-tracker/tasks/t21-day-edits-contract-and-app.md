---
id: T21
title: "Contract 0.16.0 and the application: date on move and resize steps, detachDay with an estimate and a mode, create ordinary (D-10–D-12)"
layer: "app"
deps: ["T20"]
acs: ["AC-25", "AC-27", "AC-28"]
owner: "TBD lead"
estimate: "M"
stage: "S6"
status: "review"
---

# T21 — Contract and application

- `GestureStepsQuery.date`: the grabbed day for `move` and `end` on `day` / `quarter` (D-11); `detach` stays as an alias of a move with `date`.
- `AllocationTermsChange.detachDay`: with `startsOn` + `startsAtMinute` (move), `estimateMinutes` (resize) and `byClock`; it takes the day's run. A booking of one run is a plain change.
- `AllocationTerms.byClock` and `LayoutPreviewQuery.byClock` left out: ordinary (D-10).
- `GestureStepOutcome.byClock`: the mode the step saves, either way (D-12).
- `openapi.yaml` 0.16.0 with its CHANGELOG line; the routes and presenter pass the fields through.
