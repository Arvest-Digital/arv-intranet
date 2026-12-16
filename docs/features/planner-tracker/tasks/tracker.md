# Tracker — planner-tracker (stages 1–6)

> States: `todo` · `in_progress` · `blocked` · `review` · `done`. Sizing: S = 2 h, M = half a day, L = one day.

| # | Task | Stage | Layer | Owner | Estimate | Blocked by | Status |
|---|---|---|---|---|---|---|---|
| [T01](./t01-one-booking-join-on-contact.md) | One booking over days and midnight: drop the per-day cut, join parts that touch across days | S1 | domain | TBD lead | L | — | review |
| [T02](./t02-detach-a-day.md) | Detach a day of a booking: reflow `detach`, change command, gesture outcomes, contract | S1 | domain | TBD lead | L | T01 | review |
| [T03](./t03-detach-gesture-ui.md) | Alt-drag and «Detach this day» on every view, with preview and keyboard | S1 | ui | TBD lead | M | T02 | review |
| [T04](./t04-grid-preview-outlines.md) | Draw what a gesture step moves on the grid: outlines with ±Nh, joins as one outline | S1 | ui | TBD lead | M | T01 | review |
| [T05](./t05-e2e-and-docs.md) | E2E for AC-01–AC-09; CONTEXT.md, ALLOCATION-RULES.md, superseded markers, release note | S1 | tests | TBD lead | M | T03, T04 | review |
| [T06](./t06-anchor-and-follows-domain.md) | Anchor and «follows» in the queue: pushed work returns, following work moves both ways | S2 | domain | TBD lead | L | T01 | review |
| [T07](./t07-anchor-contract-and-app.md) | Anchor and follows through storage, contract and api | S2 | app | TBD lead | M | T06 | review |
| [T08](./t08-anchor-ui.md) | Link mark, «+Nh» and anchor tick, unlink by click | S2 | ui | TBD lead | M | T07 | review |
| [T09](./t09-mode-by-estimate.md) | Default mode by the estimate: create and preview without a mode, `LayoutPreview.byClock` | S3 | domain | TBD lead | M | — | review |
| [T10](./t10-drop-outside-window.md) | Ordinary work dropped outside the window turns by the clock; `GestureStepOutcome.byClock` | S3 | domain | TBD lead | M | T09 | review |
| [T11](./t11-one-day-scale.md) | One 00:00–24:00 day scale for all rows on the day grids | S3 | ui | TBD lead | M | — | review |
| [T12](./t12-form-and-gesture-ui.md) | Form shows the mode by estimate; drag preview «turns by the clock» | S3 | ui | TBD lead | M | T09, T10, T11 | review |
| [T13](./t13-e2e-and-docs.md) | E2E for AC-13–AC-16, docs, release note | S3 | tests | TBD lead | S | T12 | review |
| [T14](./t14-now-from-the-api.md) | «Now» from the api: kernel `Today.now`, `now` on day views and timelines | S4 | app | TBD lead | S | — | review |
| [T15](./t15-now-line-and-actions.md) | «Now» line; time gone and quick actions on the booking under it | S4 | ui | TBD lead | M | T14 | review |
| [T16](./t16-now-e2e-and-docs.md) | E2E for the line and «+1h»; docs and release note | S4 | tests | TBD lead | S | T15 | review |
| [T17](./t17-logged-time-domain-and-storage.md) | Logged time backend: rules, `time_entries`, use cases, routes | S5 | domain | TBD lead | L | — | review |
| [T18](./t18-logged-time-ui.md) | Logged time on the web: timer, dialog, D-08 with fact, timer mark | S5 | ui | TBD lead | M | T17 | review |
| [T19](./t19-logged-time-e2e-and-docs.md) | E2E for the timer and logged time; docs and release note | S5 | tests | TBD lead | S | T18 | review |
| [T20](./t20-day-edits-domain.md) | Day edits in the domain: run detach with estimate and mode, the place decides the mode, join on the clock, ordinary by default | S6 | domain | TBD lead | L | — | review |
| [T21](./t21-day-edits-contract-and-app.md) | Contract 0.16.0 and the application: `date` on move and resize, `detachDay` with estimate and mode, create ordinary | S6 | app | TBD lead | M | T20 | review |
| [T22](./t22-day-edits-ui.md) | Web: no mode on the form, gestures take their day, resize on every run, controls removed, «Switch to…» outside the window | S6 | ui | TBD lead | L | T21 | review |
| [T23](./t23-day-edits-e2e-and-docs.md) | E2E for AC-25–AC-32; docs and release note | S6 | tests | TBD lead | M | T22 | review |
