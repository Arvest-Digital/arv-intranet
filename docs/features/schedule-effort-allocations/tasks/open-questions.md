# Open questions after T16–T22 — schedule-effort-allocations

> Status as of 2026-12-02: all 23 tasks are `done` and merged into `feature/schedule-daily-view` (last merge `66eb11c`, T22). The branch is not pushed. Each question below needs an owner ruling. For each one: fix it before release, accept it as it is, or move it to the backlog.

## Owner rulings (2026-12-03)

| # | Ruling | Work before release |
|---|---|---|
| 1 | Change the copy: drop «view only»; past changes ask for confirmation. | web copy + T22 e2e assertions |
| 2 | Show Edit for ended allocations; a past edit goes through the normal confirmation. | popover + T22 e2e |
| 3 | Change the hint, keep ADR-0001: work from today on is laid out again over the new hours, start times stay. | employee-record dialog copy |
| 4 | Fix the timeline preview offset for a bar continuing from an earlier day. | bug fix + test |
| 5 | Make leave draggable on the timeline (ADR-0003 stands). | gesture layer on the timeline, leave by whole days |
| 6 | Give viewers History on the timeline, as on the weeks board. | timeline context + T22 e2e |
| 7 | Accept: a selection estimate is wall-clock length, editable in the dialog. | — |
| 8 | Accept: bars replace the per-week figures in the projects view. | — |
| 9 | Accept: weekends stay visible on the weeks board. | — |
| 10 | Accept: an empty leave row for every person (D-15). | — |
| 11 | Drop the per-allocation hours list from the 1-week summary cell; keep load and state. | weeks board summary |
| 12 | Align the day view with the weeks board: a click opens the details popover. | day view + e2e |
| 13 | Show the computed end in the form before saving, through the api (AC-01). | api preview of layout end + dialog |
| H | Housekeeping, all before release: bump openapi `info.version`; visual check of T17–T19 (light/dark, 1280/1920); remove the unused import in `holidays.test.ts`; pointer drag past the window's first day. | — |

All work before release from this table is done in T24–T28.

## After the rulings (2026-12-04)

Small questions the release fixes left open. None blocks the release.

1. **Remove on an ended allocation** (T24). Edit is now offered; Remove is still hidden. Show it too?
2. **Timeline-only notes for viewers** (T25). Viewers now get the board's popover (with History), which does not carry the timeline's «away this day», «booked twice» and «outside working hours» notes. Editors never had them there. Add them to the shared popover?
3. **Pointer before the window on the timeline** (T26). The day-column views reach starts before the window; the timeline (one day, a time-of-day axis) does not. Follow?
4. **A form opened from a selection in the past** (T24 notes). `prefilledDates` still clamps the start to today. Keep or allow the past start (it would ask to confirm)?
5. **Day-view legend** (T28). It still lists «Booked twice» and «Work on a leave day», which saves no longer produce (old data still can). Keep or drop?

### Owner rulings (2026-12-04)

| # | Ruling | Work before release |
|---|---|---|
| 1 | Show Remove on an ended allocation; a past remove goes through the normal past-change confirmation. | popover + e2e |
| 2 | Backlog: the timeline-only notes stay out of the shared popover for now. | — |
| 3 | Accept: the timeline pointer drag stays within its one-day window; the keyboard reaches earlier starts (ADR-0003). | — |
| 4 | Allow a past start from a selection: the form keeps the selected start and the save asks for the past-change confirmation (D-09). | `prefilledDates` + test |
| 5 | Drop «Booked twice» and «Work on a leave day» from the day-view legend. After the T23 release no data carries these states. | legend, and the bar markup for these states if nothing else uses it |

The questions below are kept as asked.

## Before release

1. **«View only» wording on past weeks** (T16, asserted in T22 e2e). The past-week headers, the past-weeks banner and the popover's «Past weeks are view only» still say view only, yet past and ended bars can be dragged and edited (D-09). *Proposal:* change the copy.
2. **Edit hidden for ended allocations** (T16, asserted in T22). The popover hides the Edit button when `terms.ended`, yet the bar can be dragged. History stays visible. *Proposal:* show Edit.
3. **Wording on a working-day-start change** (T22, new). The employee-record dialog hint says «Work from today on moves to the new hours». By design (ADR-0001), an allocation that follows a gap keeps its start; only its layout is redone. So a 4 h block at 09:00 does not move when the day starts at 08:00. Change either the hint or the behaviour.
4. **Timeline preview offset** (T18). For a bar that continues from an earlier day, the drag preview is shifted by the gap between the axis start and the bar's first piece (e.g. 08:00 vs 09:00). The save is correct. This looks like a bug.

## Accept or change

5. **Leave is not draggable on the timeline** (T18). Leave moves by whole days and the window is one day, so there is nowhere to drop it. ADR-0003 says leave drags on every view. Confirm the deviation or amend the ADR.
6. **Viewers have no History on the timeline** (T18, asserted in T22). The editing context goes only to editors, but on the weeks board viewers do have History.
7. **Estimate from a timeline selection is wall-clock length** (T18). Non-working time inside the selection is not subtracted.
8. **The projects view lost its per-week figures** (T19). The per-week cells with hours on the project, the «Away · 2d» chips and the per-day figure with «booked twice» are gone; bars replace them. Load and states stay on the summary rows of the person views.
9. **Weekends take up room on the weeks board** (T16). A day is 1/7 of a week column, while the drag step is one working day. Collapsing weekends would need a custom scale.
10. **Empty leave row for every person** (T16, T20, D-15). On a large board this adds one row per person.
11. **The summary cell at 1-week zoom** still lists hours per allocation, which repeats the project rows (T16).
12. **Day-view bar wording** now matches the weeks board («CRM discovery 13h estimate, Atlas CRM, Mon 16 Nov 09:00 – Tue 17 Nov 14:00»). A click on a bar that has not ended opens «Edit allocation» for editors; on the weeks board it opens the details popover (T17).
13. **AC-01**: the form shows the computed end «Wed 14:00» only after saving, because no layout runs in the browser (T14, recorded by T22).

## Housekeeping

- **openapi version:** `info.version` was not bumped after `DayViewPersonRow.workingDayStartMinute` was added (T17, `fda8da2`).
- **Visual check not done:** T17–T19 had no manual check in light and dark themes at 1280 and 1920 px (`apps/web/CLAUDE.md`). Only the e2e axe audit ran, in both themes.
- **Pointer drag stops at the window's first day** (T17). Earlier positions are reachable only from the keyboard (ADR-0003).
- **Lint warning predating this work:** an unused import in `apps/web/app/features/org/routes/holidays.test.ts`.
- **Backlog, after release:** a cause column on history (see the tracker, 2026-11-29); the timeline-only notes in the shared popover (ruling 2, 2026-12-04).

## Next steps

1. ~~Get owner rulings on 1–13 and fix what is accepted for release.~~ Done in T24–T28.
2. ~~Run `pnpm test:integration` and `pnpm test:e2e` on `feature/schedule-daily-view`.~~ Done in T28 (integration 1140, e2e 48).
3. ~~Fix rulings 1, 4 and 5 of 2026-12-04, then rerun lint, typecheck, unit and e2e.~~ Done in T29.
4. Open a PR from `feature/schedule-daily-view` to `main`.
5. Release with the T23 runbook (guard, drop test allocations, migrate, re-seed with estimates).
