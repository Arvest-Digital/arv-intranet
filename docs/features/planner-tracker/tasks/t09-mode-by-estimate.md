---
id: T09
title: "Default mode by the estimate: up to the person's window by the clock, longer over working days (D-06)"
layer: "domain"
deps: []
acs: ["AC-13", "AC-14"]
owner: "TBD lead"
estimate: "M"
stage: "S3"
status: "review"
---

# T09 — Default mode by the estimate (D-06)

## Rule

A create without a mode is laid out **by the clock** when its estimate fits the person's usual working window, and **over working days** when it is longer.

- The usual window is the person's daily share of the contract hours plus the reserve (9 h at 40 h / 5). It does not depend on the start day: a 6 h booking on a Saturday is by the clock too.
- An incomplete record (no daily share) is booked by the clock: an ordinary layout has no working time to take.
- An explicit `byClock` wins. A change without `byClock` keeps the stored mode, as before.
- Import stays ordinary (it does not go through the api create).

## Where

- `domain/work-calendar.ts`: `usualWindowMinutes(calendar)` and `byClockByEstimate(estimateMinutes, calendar)`.
- `application/allocations/create-allocation.ts`, `application/layout-preview.ts`: `input.byClock ?? byClockByEstimate(...)`.
- Contract 0.13.0, additive: `LayoutPreview.byClock`, the mode the save would use. The form shows it.

## ACs

- AC-13: 40 h / 5. A create of 3 h at Mon 20:00 without a mode is by the clock (Mon 20:00–23:00). A create of 20 h at Mon 09:00 without a mode is ordinary: Mon 09–18, Tue 09–18, Wed 09–11. 9 h is by the clock; 9¼ h is ordinary.
- AC-14: the preview of a create without a mode answers `byClock` as the save would, and the form shows the chosen mode before saving and can switch it.
