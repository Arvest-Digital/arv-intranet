# Tracker — working-day-lunch

> Status of every task in the epic. States: `todo` · `in_progress` · `blocked` · `review` · `done`. Sizing: S = 2 h, M = half a day, L = one day.

| # | Task | Stage | Layer | Owner | Estimate | Blocked by | Status |
|---|---|---|---|---|---|---|---|
| [T01](./t01-adr-window-lunch-and-work-minutes.md) | Accept ADR-0001 (window and lunch owned by org, lunch once per day, work minutes per piece); update ARCHITECTURE.md, CONTEXT.md and supersede pointers | S1 | docs | TBD lead | S | —; open question 1 | todo |
| [T02](./t02-org-window-with-lunch.md) | Org domain: LUNCH_MINUTES, workingDayEnd = start + capacity + lunch, midnight check with lunch, ResourceTerms.lunchMinutes | S1 | domain | TBD lead | S | T01 | todo |
| [T03](./t03-work-calendar-lunch-rule.md) | Scheduling domain: the window and the once-per-day lunch rule in the work calendar, layout and estimateUntil; DayPiece.workMinutes | S1 | domain | TBD lead | L | T01 | todo |
| [T04](./t04-work-minutes-in-reflow-and-figures.md) | Scheduling domain: reflow cuts and joins, gesture outcomes, import queue, employment-end trim and load read work minutes | S1 | domain | TBD lead | L | T03 | todo |
| [T05](./t05-migration-work-minutes.md) | Add scheduling.allocation_segments.work_minutes (nullable) and its backfill through drizzle-generated migrations; adapter and history snapshot | S1 | migration | TBD lead | M | T03 | todo |
| [T06](./t06-reads-writes-and-contracts.md) | Scheduling reads and writes: calendars from OrgApi lunchMinutes, free time trimmed to free capacity, LayoutPiece.minutes and DayCell.workingHours, redacted estimate by work minutes | S1 | ports | TBD lead | L | T02, T04, T05 | todo |
| [T07](./t07-relayout-from-today.md) | One-off re-layout from today for every person over the new window (release command through the terms-change reflow) | S2 | app | TBD lead | M | T06; open question 4 | todo |
| [T08](./t08-web-window-and-minutes.md) | Web: day view cells and timeline read the window and piece minutes from the api; org dialog shows the window | S2 | ui | TBD lead | M | T06 | todo |
| [T09](./t09-e2e-working-day-lunch.md) | E2E: full day to 18:00, part day, resize across the half, free time and leave on the timeline, org working hours | S3 | tests | TBD lead | M | T07, T08 | todo |
| [T10](./t10-release-notes-and-doc-folding.md) | Release notes and runbook (migrate, deploy, run the re-layout), fold the openapi delta and ARCHITECTURE.md | S3 | docs | TBD lead | S | T09 | todo |
