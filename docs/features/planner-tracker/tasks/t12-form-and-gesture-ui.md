---
id: T12
title: "Form shows the mode chosen by the estimate; drag preview says «turns by the clock» (D-06, D-07)"
layer: "ui"
deps: ["T09", "T10", "T11"]
acs: ["AC-14", "AC-15"]
owner: "TBD lead"
estimate: "M"
stage: "S3"
status: "review"
---

# T12 — Form and gesture UI (D-06, D-07)

- «New allocation» opens with the mode **by the estimate**. The «Any time» box follows the preview's `byClock` until the user ticks or unticks it; from then on their choice is sent. The hint says why: «By the clock: fits in a working day» or «Over working days: longer than a working day».
- Editing opens with the stored mode, as before.
- A drag whose step turns the bar by-clock says so in the preview panel («Starts Mon 20:00, turns by the clock»), and the drop sends `byClock=true`.
