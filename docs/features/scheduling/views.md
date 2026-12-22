# Scheduling views

Describes the code as of 2026-12-21; where this page and the code disagree, the code wins. Rulings and their history: [decisions.md](decisions.md). Terms: [CONTEXT.md](../../../CONTEXT.md). The behaviour behind these screens: [rules.md](rules.md).

Paths below are relative to `apps/web/app/features/scheduling/`; shared UI is in `apps/web/app/shared/ui/`.

## Routes, URL parameters and defaults

Code: `board.ts`, `timeline.ts`, `routes/board.tsx`, `routes/timeline.tsx`, `routes/my-schedule.tsx`, `components/board-toolbar.tsx`.

| View | URL | Defaults and parameters |
|---|---|---|
| «Days» (team board) | `/schedule` | Opens on «Days» over 1 week. `weeks` 1–4 (zoom presets 1 / 2 / 3 / 4); a value outside 1–4 shows «This view can't be shown». |
| Weeks board | `/schedule?zoom=week` | 12 weeks by default, presets 1 / 4 / 12; `weeks` outside 1–12 falls back to 12. |
| «Day» (team) | `/schedule/timeline?date&team&project&view` | |
| «My schedule» | `/schedule/mine` | No params: «Weeks» over 12 weeks. `zoom=day` (1–4 weeks, default 1); `zoom=timeline&date` is the own «Day». |

- Board params: `from` (a Monday), `weeks`, `team`, `project`, `view=project`, `free` / `freeWeeks` / `minFreeHours` (the «Who's free» drawer), `allocate` / `allocateFrom` / `allocateTo` (open «New allocation»).
- `view=project` is kept when moving between «Weeks», «Days» and «Day».
- Navigation reaches back 12 months and ahead 52 weeks; a disabled arrow explains the limit in its tooltip (e.g. «The day view goes back up to 12 months»).
- Toolbar buttons: on the board «Book leave», «New allocation», «Who's free»; on «Day» only «New allocation». On phones the «Days» weeks switch is hidden.
- Past banners on the board: «Days before today (…) are in the past.» / «Weeks before W52 are in the past.», with « Changes there ask you to confirm what moves.» for editors. «Day» has no banner.
- Empty and refused states: «No people match these filters.» / «No projects match these filters.» + «Clear filters»; «No allocations this week.» / «No allocations in these N weeks.»; «No allocations on this day.»; «You don't have permission to view the team schedule» + «Open my schedule» / «Open my day view»; «You have no schedule to show».

## One day scale (PT D-07)

Code: `day-view.ts`, `components/day-grid.tsx`.

- In «Days» (1–4 weeks) and in the editable «My schedule → Days», every day is 00:00–24:00 on one scale shared by all rows. The grid window (earliest start to latest end of the rows' working windows, else 09:00–18:00) takes 60% of the day column, the other hours 40%, in proportion to their length. Hours outside the window are shaded. Rows and gestures do not widen the scale.
- A «Days» day column is at least 160px wide (window ≈ 96px).
- In the read-only «My schedule → Days», bars fill whole days with no hour scale and no shading.

## Day timeline («Day»)

Code: `timeline.ts`, `components/timeline-grid.tsx`, `components/timeline-block.tsx`.

- Linear 00:00–24:00. An hour is at least 80px (15 minutes = 20px), the day at least 1920px, so the table usually scrolls sideways; it opens on 08:00.
- Hour-scale ticks: the hour full height, 30 minutes 10px, 15 minutes 5px.
- **Create.** Select a stretch, or click an hour cell in a project row or in the empty «New allocation» row: the click opens «New allocation» at the start of that hour with a 1h estimate. A project row fills in its project only when the project is open and not leave; «New allocation» has no project (chosen in the form). The person's summary row only shows status: it cannot be clicked or selected.
- **Hover.** A free hour cell is highlighted with a block the size of a bar face (36px, 4px radius) with a «+» on the right. A cell touched by a booking of that row is not highlighted (a click still works).
- **Time cursor** (only on «Day», team and own): a dashed line follows the mouse through the table with a time label on the scale («17:44»). Not on touch and not over the names column.
- The now line and the cursor overlap row borders and run unbroken.

## Weeks board

Code: `components/board-grid.tsx`, `components/board-cell.tsx`.

- Week header «W47 16 Nov» (past weeks « · Past»), under it seven days «Mo 16 … Su 22». Rows have a thin line per day; weekends are shaded.
- A week is at least 252px (7 × 36px) at 4 and 12 weeks: a long window scrolls sideways; on wide screens weeks stretch.
- The «1 week» zoom: header «W47 16–22 Nov», column at least 640px; the summary cell is a wide cell (state in words, a figure such as «24/40» and a fill bar) with no plaque and no «+» button.
- Create: an editor clicks a future week cell to open «New allocation» from that week.

## «Days»

Code: `components/day-grid.tsx`, `components/day-bar.tsx`, `components/day-selection.tsx`, `components/day-cell.tsx`.

- Create: select days in the person's summary row (by people) or the person's row (by project), with the mouse by dragging or Shift-click, with the keyboard ←/→, Shift+←/→, Enter or Space, Esc. A menu then offers «New allocation» or «Book leave». Not for past days, viewers or phones.
- A day header opens «Day» for that date in the same view (by people or by project).

## «Day» by project (PT D-16)

Code: `components/timeline-grid.tsx` (`TimelineProjectGroup`), `components/board-by-project.tsx`.

- «Day» has the same «By people / By project» switch as the board.
- **Project row:** name, type, «N people», fold, and the [project sum](#project-sums). On the scale: when anyone works on the project (all people's bookings merged, in the project colour) and the project's hours for the day after the last run («5h», rounded to half hours). A leave group has grey hatching and «2 away».
- **Person rows** under a project: only their bookings on that project. Under the name: team and the day's working hours (or «Non-working all day» / «Capacity unknown»).
- No day rail and no «75% 6/8» plaque: a person's figures are in the by-people view. No «Rail: Neutral | Projects» switch.
- Members of an open project with no work that day get an empty row. Clicking or selecting in a person row creates a booking on that project; not in leave rows. There is no «New allocation» row.
- Gestures, the now line, logged time, the time cursor, «Collapse all / Expand all» (header «Projects N») and the filters work as by people.

## «My schedule»

Code: `routes/my-schedule.tsx`, `components/my-schedule.tsx`.

- Zooms «Weeks», «Days», «Day». When the person may edit their own schedule, they use the board components with the same gesture steps as the board; the header reads «Weeks N» / «Days N» with «Collapse all».
- Read-only «My weeks»: 88px weeks, past weeks with a lock and «Past», bars as whole weeks or days, no hour scale, no now line, bars do not shrink. Today is marked by highlighting the current week number.
- When the person may not edit, the schedule is read-only with the note «Your schedule is read-only. Ask a planner to change an allocation.»
- No filters and no search.

## Person rows

Code: `components/board-grid.tsx`, `components/fold-all.tsx`, `components/sticky-shadows.ts`.

- **Person group.** The person row, their project rows, the «New allocation» row and the leave row form one group: no dividers inside, one line under the group. The row label is right-aligned against the scale with a bar in the project colour beside it (grey for leave, none for «New allocation»).
- **Name block.** Left-aligned, with an initials avatar and an «Ends 15 Dec» label when employment ends. The team is shown under the name only in by-project views. On the weeks board and «Days» by people, rows are grouped by team; «Day» by people has no team groups and does not show the team. On «Day» the name has the day's working hours under it (or «Non-working all day» / «Capacity unknown»).
- Team headers show «N people» and totals with «N over»; project headers show totals per week or day.
- **Folding.** The whole name block is a button folding the rows under it (chevron on the right). Everything starts expanded; the choice is not remembered. On the weeks board, «Days» and «Day» the column header shows «People N» (or «Projects N») and «Collapse all / Expand all»: collapses everyone while anyone is expanded, else expands everyone; in by-project views it acts on projects. Team blocks (by people) and project blocks (by project) also fold whole, chevron on the left; team blocks are not part of «Collapse all».
- **Sticky names and header.** On the weeks board, «Days» and «Day», the names column and the header stick: a shadow at the names column's right edge while scrolled sideways, under the header while scrolled down (token `--sticky-shadow`: 10% light, 60% dark). In «My schedule» only the names column sticks (sideways); the read-only «My weeks» header does not stick.
- **«New allocation» row.** Only on «Day», only for people who can book, not on phones: an empty row after each person's project rows, where clicking and selecting create a booking without a project.

## Plaques

Code: `components/board-cell.tsx`, `components/day-cell.tsx`.

- A load plaque per day («Days») and per week (weeks board): percent and hours, e.g. «120%» and «48/40 · Wed +4h». Neutral within capacity (lighter when partial), red when over, hatched on leave; a free day or week gets a quiet grey «0%» over the hours.
- No plaque on a non-working day, with unknown capacity, or when the cell needs attention (dashed outline instead). The «1 week» zoom uses the wide cell described above.
- The week plaque is always two lines and 56px high: percent, then hours, overtime and leave days on one truncated line; the full text is in the tooltip.

## Day rail («Day» by people)

Code: `day-rail.ts`, `components/day-rail.tsx`.

- The person's summary row is the day's status by the clock:
  - the working window is a rail; work on it is solid inside the window, dashed outside it with «3.5h outside hours», red beyond the window with «+2h over». Labels show on stretches of 90 minutes or more; shorter ones keep the text in the tooltip and for screen readers;
  - «beyond the window» is work after the window's length (capacity + reserve) has been used, counted from the day's first work; on a leave day or a day without capacity (weekend, holiday) all work is beyond; for an incomplete record and for hours that need attention, never;
  - «Free 1.5h» over free window stretches of at least 45 minutes; a tick where work uses up capacity (the «Capacity used up at 16:00» text is in the tooltip and for screen readers only);
  - leave: the rail is grey-hatched; a non-working day without work: no rail, no plaque, state under the name.
- The day plaque «75% 6/8» uses the board's tones, except that a free day gets an outlined «0/8» label instead of the grey «0%». It sits 8px after the window or after the last work if that ends later; it sticks to the edge while scrolling and does not go under the names column; without room (work until 23:00–24:00) it pins to the row's right edge over the end of the rail.
- Rail colour: the «Rail: Neutral | Projects» switch at the right of the table footer (legend on the left). Default «Neutral», stored in `localStorage` (`arv.schedule.rail-colour`), shared by the team «Day» and the own «Day».

## Bars

Code: `components/timeline-block.tsx`, `components/day-bar.tsx`, `components/bar-size.ts`.

- Bars are 48px buttons with a 36px coloured face centred; the project label, outline and drag shadow, resize handle and logged-time strip align to the face. Same on «Days», the weeks board and «My schedule».
- Below 80px a bar drops its hours and «+15m». On the weeks board and «Days», below 40px it also drops the title and icons and becomes a bar of the project colour; on «Day» the title only truncates. The description stays in the tooltip and aria label. Read-only «My schedule» bars do not shrink.
- Icons: by the clock (clock), timer, needs attention, «Continues» (chevrons on «Day»), «+15m» push, «follows» mark, anchor tick on «Day». The «follows» mark is only a label (PT D-11).

## Project sums

Code: `components/board-by-project.tsx`, `board.ts`, `day-view.ts`.

- In every by-project view (weeks board, «Days», «Day») the project block shows the booked hours in view right of the name («84.5h», tooltip «Booked hours in view»): the sum over the window's weeks, days, or the day. Counted over the people shown (the team filter applies, search does not). Leave groups have no sum; a project without work shows «0h».

## Screen frame

Code: `routes/board.tsx`, `routes/timeline.tsx`, `apps/web/app/shell/app-shell.tsx`, `apps/web/app/shared/ui/scroll-area.tsx`, `apps/web/app/shared/ui/toast.tsx`.

- **Height.** The board and «Day» fill the window: the table takes the height left after the header, toolbar, notes and legend and scrolls inside (at least 256px). The shell frame size is the `--page-chrome` variable (8rem, 7rem on phones), set in the app shell.
- **Scrolling.** Grids, dialogs, side panels, the navigation menu and tables scroll in a Scroll Area (thin bars, always visible when there is overflow). `Select` and dropdown menus use native scrolling.
- **Toasts.** «Saved» and «why the change was undone» are toasts at the bottom right. «Saved» leaves after 5 seconds; a refusal stays until closed. One toast at a time; a new action closes the old one.
- **Today.** The date itself is highlighted (dark plate on the number in the header): on the weeks board in the row of days, on «Days» the day's date, in read-only «My weeks» the current week number. Grids have no «Today» / «This week» labels (the phone cards of «My schedule» keep them); the light fill of the current week and day stays.

## Legends

Code: `components/board-legend.tsx`, `components/timeline-grid.tsx`.

- Weeks: states with samples («0/40», «24/40», «40/40», «48/40», «—», «?»), «Away · 3d», «Past, changes ask to confirm». «Days»: the same states and «Away». «Needs attention» is shown only to editors and HR.
- «Day»: «Working hours», «Free», «Away», «Non-working all day», «Capacity unknown», «Overtime», «Outside working hours», «Continues», and the rail items «Booked», «Over the window», «Capacity used up». No «Booked twice»: saves never create overlaps.

## Filters and search (PT D-15)

Code: `components/name-search.tsx`, `modules/scheduling/src/application/board.ts`.

- **Team** narrows the people.
- **Project** narrows bookings, not people: on the weeks board, «Days» and «Day» all people stay (within the team filter), each with only the chosen project's row; leave rows only when the leave project itself is chosen. A person's day and week plaques, free time, overtime and the «Day» rail stay over all their work (the rail draws the other projects' work too, from the row's `dayWork`). An unknown project, or a leave project the viewer may not filter by, gives an empty list. This replaces RS AC-02.
- **Search.** On the weeks board, «Days» and «Day», a field in the names column header under «People N» / «Projects N»: «Search people…» (by people: the name) or «Search projects…» (by project: the project name; for leave groups the visible name, the leave type if the viewer may see it, else «Away»).
  - Rows narrow as you type: every word must appear in the name, ignoring case and diacritics.
  - The header count is the number found; person and project figures do not change; team totals count the people found. The «Day» scale does not change.
  - Nothing found: the header with the field stays, then «No people match this search.» / «No projects match this search.» and «Clear search». Escape clears the field.
  - Search is not in the URL. It is kept when switching «Weeks» ↔ «Days» and cleared when switching «By people / By project» and when going to «Day» or back.
- «My schedule» has no filters and no search.

## Gesture UI

Code: `gesture.ts`, `components/gesture-island.tsx`, `components/gesture-preview.tsx`; outcomes in `modules/scheduling/src/domain/gesture-outcomes.ts`.

- **Steps** by view: `week` = a working day (weeks board, «Weeks» in «My schedule»), `day` = one hour at any time of day («Days»), `quarter` = 15 minutes («Day»). Each «My schedule» zoom uses the board's step.
- **Handles.** On the weeks board there is one resize handle at the booking's end, shown only when the end is in the window («Drag to change the end»). On views with hours, a handle at the end of each visible run («Drag to change the end of this day»).
- **Keyboard.** Only M (move) and E (end). M takes the first visible run; E takes the last run whose end is visible, and if the end is off screen announces «The end of X is outside the days shown. Show those days to change it.» Hints: «← → one hour · Enter to save · Esc to cancel» and, while dragging, «Let go to save · Esc to cancel». Moving focus away with Tab cancels a keyboard gesture. Alt has no special meaning; there is no «Detach this day» or D key.
- **Preview** is a floating panel at the bottom centre. Title: «Moving Atlas CRM», «Moving Tue 17 Nov of Atlas CRM» (a run of a multi-day booking), «Changing the end of …». It shows the new dates and estimate («Estimate 12h → 16h») and then:
  - «Nothing else moves.» or «Also moves N allocations:» with up to five, the rest as «and N more»;
  - mode changes: «Outside working hours: turns by the clock and stays where it is put.» / «Back in working hours: laid out over the working window again.»;
  - «Changes time before today: you will be asked to confirm.»;
  - «Runs past the employment end: it will be saved and marked needs attention.»;
  - «Where it was — nothing changes.»; a refused spot ends with «Letting go here puts it back.»
- **Outlines.** On the grid, allocations that would move show a dashed outline at the new place labelled with the start shift («+30m», «−1h», «+2.5h», «+2d»), or «new» / «joined» / «removed» (PT AC-09).

## Now line (PT D-08)

Code: `components/now.tsx`, `components/day-grid.tsx`, `components/timeline-grid.tsx`.

- Drawn only in today's column, on «Days» and «Day» (team and editable own). On «Days» it runs through all rows, the person summary row and team and project headers included. Not on the weeks board, the read-only «My schedule → Days» or «My weeks». It ticks every 30 seconds.
- Quick actions behind a bar under the line: [rules.md → «Now» and quick actions](rules.md#now-and-quick-actions-pt-d-08).

## Logged-time strip (PT D-09)

Code: `components/now.tsx` (`FactStrip`), `components/time-dialog.tsx`.

- On views with hours («Days», «Day», editable «My schedule») logged time is a thin strip in the project colour under the project row's bars, at the clock times it was logged; a running timer grows up to now. The weeks board shows no logged time.
- The «Logged time» dialog edits entries in place; the Remove dialog warns how much logged time a removal deletes.

## Phones and read-only

Code: `components/day-selection.tsx`, `components/gesture-island.tsx`, `routes/my-schedule.tsx`.

- Below 640px: no gestures and no selection; bars open read-only details; the names column is 168px.
- «My schedule» on a phone: cards of weeks and days (with «This week» / «Today» badges); the own «Day» is a vertical list. The header adds « · read-only»; for a person who may edit, the note reads «Change your schedule on a larger screen.»
