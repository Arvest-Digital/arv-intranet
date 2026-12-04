# Tracker — working-day-lunch

> Status of every task in the epic. States: `todo` · `in_progress` · `blocked` · `review` · `done`. Sizing: S = 2 h, M = half a day, L = one day.

| # | Task | Stage | Layer | Owner | Estimate | Blocked by | Status |
|---|---|---|---|---|---|---|---|
| [T01](./t01-adr-window-plus-one-hour.md) | Accept ADR-0001 (window = start + capacity + 60, owned by org; overbooking above the window); update ARCHITECTURE.md, CONTEXT.md and supersede pointers | S1 | docs | TBD lead | S | —; open question 1 | todo |
| [T02](./t02-org-window-end.md) | Org domain: WORKING_DAY_RESERVE_MINUTES, workingDayEnd = start + capacity + 60, midnight check with the hour, ResourceTerms.reserveMinutes | S1 | domain | TBD lead | S | T01 | todo |
| [T03](./t03-scheduling-window-from-terms.md) | Scheduling: work calendar and working hours = start + capacity + reserve from OrgApi terms (cut at 24:00) in every calendar; DayCell.workingHours on the wire | S1 | app | TBD lead | M | T02 | todo |
| [T04](./t04-overbooking-above-the-window.md) | Scheduling domain: a day is overbooked above its window (capacity + reserve), a week above capacity + reserve per day with capacity (open question 1) | S1 | domain | TBD lead | S | T02; open question 1 | todo |
| [T05](./t05-web-window-and-overbooking.md) | Web: day view reads the window from DayCell.workingHours; org form hint shows the window; overbooking texts and popover follow the rule | S2 | ui | TBD lead | M | T03, T04 | todo |
| [T06](./t06-e2e-working-window.md) | E2E: full day to 18:00, 9h day display, leave and free time on the timeline, gestures to the window end, org working hours | S3 | tests | TBD lead | M | T05 | todo |
| [T07](./t07-release-notes-and-doc-folding.md) | Release notes and runbook (deploy order, count of records past 24:00), fold the openapi delta and ARCHITECTURE.md | S3 | docs | TBD lead | S | T06 | todo |
