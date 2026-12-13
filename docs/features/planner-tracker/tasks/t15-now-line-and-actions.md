---
id: T15
title: "«Now» line on the day grids and the timeline; time gone and quick actions on the booking under it (D-08)"
layer: "ui"
deps: ["T14"]
acs: ["AC-17", "AC-18", "AC-19"]
owner: "TBD lead"
estimate: "M"
stage: "S4"
status: "review"
---

# T15 — «Now» line and quick actions (D-08)

- `now.ts`: `advance`, `isUnderNow`, `elapsedMinutes`, `doneNowEstimate`, `nowStart`.
- `components/now.tsx`: `NowProvider` moves the api's `now` on by the browser's clock (after mount only), `useNow`, `NowLine` (thin `bg-primary` rule).
- The line: timeline tracks on today, day-grid rows where today is shown.
- The popover of the booking under now: «Now: 1h 40m of 3h»; for editors «Done now», «+30m», «+1h», «Switch to…».
- Allocation dialog mode `estimate`: sends the new estimate as a right-edge drop as it opens, with the past confirmation and the conflict view, like «Unlink».
