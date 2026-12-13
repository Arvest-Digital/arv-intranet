---
id: T11
title: "One 00:00–24:00 day scale for all rows on the day grids (D-07)"
layer: "ui"
deps: []
acs: ["AC-16"]
owner: "TBD lead"
estimate: "M"
stage: "S3"
status: "review"
---

# T11 — One day scale (D-07)

## Rule

Every day column on the week view, the 2-week day view and the own schedule is the whole day, 00:00–24:00, on **one scale for the whole grid**:

- The grid's window runs from the earliest working-day start to the latest window end among its rows (09:00–18:00 when none has a window). It takes 60 % of a day column. The hours before and after it share the other 40 %, in proportion to their length.
- No per-row or per-gesture widening: a by-clock bar and an evening drop draw on the same scale as everything else.
- The pointer reads every day as 00:00–24:00 on that scale for every gesture (`anyTime` goes away).
- A day column shades the hours outside the window, so the scale is visible.
- Day columns are at least 160px (were 72px): the window gets about 96px, so a 3 h bar (about 32px) can still be grabbed between its link mark and its resize handle.
- The one-day timeline is unchanged: it already shows 00:00–24:00 on one linear scale for all rows.

## ACs

- AC-16: two people with windows 09:00–18:00 and 10:00–14:00 on one week view: 12:00 lies at the same x in both rows on the same day. A by-clock bar Mon 20:00–23:00 is drawn inside Monday's column, after the window, at the same place in every row.
