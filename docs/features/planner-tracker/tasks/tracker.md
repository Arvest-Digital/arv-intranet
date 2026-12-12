# Tracker — planner-tracker (stage 1)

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
