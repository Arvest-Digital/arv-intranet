---
id: T08
title: "Link mark between following bars, «+Nh» and the anchor tick on pushed bars, unlink by click"
layer: "ui"
deps: ["T07"]
acs: ["AC-10", "AC-11"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "review"
---

# T08 — Anchor UI

- A following bar shows a small link mark (lucide `Link2`) at its left edge. Clicking it, or the popover action «Unlink», sends `follows: false`; «Follow previous» sends `true`.
- A pushed bar (`pushedMinutes > 0`) shows «+1h 30m» and a thin tick at its anchor on the same row. The tooltip reads «Pushed from 00:30».
- The grid preview (T04) shows returns too: an outline with «−30m».
