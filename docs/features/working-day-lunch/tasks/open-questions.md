# Open questions — working-day-lunch

> Status as of 2026-12-04: the brief follows the owner ruling of 2026-12-04; ADR-0001 is accepted (T01). The owner answered «ок» to every default below on 2026-12-04 (see «Owner rulings»). The lunch-rule questions of the first draft are gone with the rule.

| # | Question | Default in the BRIEF | Blocks |
|---|---|---|---|
| 1 | **How does a 9h day read against 8h of capacity?** Today every view judges overbooking above capacity (`overbooking.ts:37-82`, `daily-figures.ts:33-44`, `weekly-figures.ts:141-158`). Shipped as is, a fully laid-out day reads «Overbooked · 9/8 · +1h over» with the warning icon and overload tint on the day view, timeline row figure, own schedule and own timeline (`day-view.ts:76-128`, `day-cell.tsx:51-63`, `timeline-grid.tsx:600-610`, `my-schedule.tsx:520`, `:830`); a 40h allocation from Monday (Mon–Thu 9h, Fri 4h) reads «Overbooked · 40/40 · Over on 4 days» on the board (`board.ts:320-370`); a continuous queue reads «+5h over» every week; the popover says «… is 5h over capacity» (or «0h over capacity» for the 40/40 week, `allocation-popover.tsx:166-169`); team totals count everyone with a full queue as over (`board.ts:430-437`, `day-view.ts:330-339`). No save ever asks (D-16, AC-18). A normal 8h day reads «Fully booked · 8/8» and shows 17:00–18:00 free on the timeline. | **Overbooked above the window** (ADR-0001 C2): a 9h day reads «Fully booked · 9/8», fill 100%, no warning; a day above 9h, work on a leave day, and a week above capacity + 1h per working day (or holding an overbooked day) stay overbooked. Figures and free hours stay against capacity. Alternative C1: keep the rule (every full day red, no code). | T01, T04 |
| 2 | Lay existing queues out again over the new window at release, or leave them until a save or an event touches them? Without it planners see stored queues ending at 17:00 next to new ones ending at 18:00, 17:00–18:00 shown free on the timeline on those days, and a shrink or removal pulls the queue only up to the first stored day end (reflow judges contiguity on the new window, `reflow.ts:293-315`, `:388-429`). A holiday, leave or terms event lays that person's queue out again from today on (`reflow.ts:537-576`). | **No re-layout** (the ruling asks for no special logic; nothing stored is wrong). An optional one-off run of the existing recalculate path from today for everyone stays available if the owner wants it (an M task, `reflowed` history entries) | T07 |
| 3 | What does an employee get whose start + capacity + 60 ends after 24:00 (e.g. 8h starting 15:15)? Org refuses it on new or changed hours (AC-10); stored records keep saving unchanged (F-3). | The window is cut at 24:00, so that person gets less than a full reserve hour; capacity unchanged. The release counts such records (T07) | T02, T03, T07 |
| 4 | «New allocation» from days selected on the day view: estimate = the days' capacity (8h a day, today's rule) or their window (9h a day)? Capacity: selecting Mon–Fri gives 40h, laid out Mon–Thu 9h and Fri 09:00–13:00. Window: 45h, ending Fri 18:00. | **Capacity** (the norm; `day-view.ts:273-291` unchanged). The timeline selection stays wall-clock (D-07) | T05 |
| 5 | A day booked to its capacity (09:00–17:00) shows 17:00–18:00 as free time on the timeline, while the free list (capacity-based) gives that day 0h. Keep, or hide free time once a day's capacity is booked? | **Keep**: the reserve hour is bookable (D-05) and the timeline shows the window minus what is booked, as today; the free list stays the planning figure | T03 |

### Owner rulings (2026-12-04)

The owner answered «ок» to each default as presented.

| # | Ruling | Work |
|---|---|---|
| 1 | C2: a day with capacity is overbooked only above capacity + 1h (a 9h day reads «Fully booked · 9/8»); a week above capacity + 1h per day with capacity, or when it holds an overbooked day; work on a leave day stays overbooked. | T04, T05 |
| 2 | No re-layout of existing queues at release; they are laid out over the new window when a save or an event next touches them. | T07 release notes only; no re-layout task |
| 3 | Start + capacity + 60 past 24:00: the window is cut at 24:00; new or changed hours are refused; stored ones keep saving unchanged. | T02, T03, T07 |
| 4 | «New allocation» from selected days on the day view: estimate = the selected days' capacity. | T05 (no change) |
| 5 | The timeline keeps showing 17:00–18:00 free when the free list says 0h for the day. | T03 (no change) |

### Blocker B-2 ruling (2026-12-05)

The owner answered «skip» to B-2 (the import preview has no source for org's reserve hour). The preview stays at reserve 0 (`PREVIEW_RESERVE_MINUTES = 0`), so it shows end times up to one hour per day earlier than the confirmed import stores. No follow-up task; the release notes keep it as a known limitation.

The questions above are kept as asked.
