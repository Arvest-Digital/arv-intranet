# Backlog

What is still open in scheduling: questions without a ruling, tasks not done, ideas parked for later and sign-offs not recorded. Owners are roles; «Owner» is the product owner. When an item is settled, move its rule into the doc it belongs to and delete it here.

## Open questions

| # | Question | Why it is open | Owner |
|---|---|---|---|
| Q-1 | **Logged time when a trim removes an allocation.** A project close or a new or earlier employment end can remove an allocation that has logged time. | `time_entries.allocation_id` references `allocations.id` with no cascade (migration `0014`), and only «Remove» deletes the time first. The trim path deletes the allocation row without touching its time, so the close or the record change likely fails with a 500. No integration test covers it. Decide: delete the time, keep it on a trimmed stub, or refuse the trim. | Owner, Tech Lead |
| Q-2 | **Retention of logged time.** | The 12-month purge covers allocation history only; `time_entries` is kept forever. | Owner, Security Lead |
| Q-3 | **Does anchored work return when the holiday or leave that pushed it is removed?** (PT BRIEF §7 q2) | Assumed yes: the anchor is the plan, and the code does it (settle places work at `max(anchor, end of the previous)`, events never move the anchor). Never confirmed by the owner; no test for «holiday removed → work returns». | Owner |
| Q-4 | **Reporting or payroll of overtime hours** (OT OQ1) | Out of scope; Overtime figures are read-only. Reopen if HR asks for monthly totals. | Owner |
| Q-5 | **Approval of overtime** (OT OQ2) | Assumed no: booking it is the approval. Not confirmed. | Owner |
| Q-6 | **OSE defaults never ruled** (OSE OQ1–7, 9) | Built on the BRIEF's defaults; only OQ8 was ruled. The defaults: (1) only manage-projects holders keep members, planners read-only; (2) membership starts empty, no seeding; (3) leave stays planner-only; (4) no notification of employee changes, history names the changer; (5) a past change by an employee needs the same confirmation as a planner's, no reason; (6) a former member keeps changing their own work; (7) no `projects → org` check of member ids; (9) the board by project lists projects open in the window with a member or an allocation, members on empty rows. | Owner |
| Q-7 | **Import preview without the reserve hour** (WDL blocker B-2) | Ruled «skip» on 2026-12-05, but the code still carries an OPEN note (`PREVIEW_RESERVE_MINUTES = 0` in `import-preview.ts`): preview end times can be earlier than the committed ones. Settle a source for the reserve of records that do not exist yet, or accept and remove the note. Matters only if the import is still to be run. | Owner, Tech Lead |
| Q-8 | **The real import spreadsheet** | The sample never arrived; the import reads an assumed CSV format ([import-and-history.md](import-and-history.md#format)). Whether the import has run anywhere is unknown. | Owner (PM) |
| Q-9 | **Moving a project's close date later** | Allowed while the project is open, but work trimmed by the earlier close is not restored ([org-and-projects.md](org-and-projects.md#closing-a-project)). Keep, restore, or forbid moving it later. | Owner |
| Q-10 | **Which environment is at which migration** | Decides which steps of the [release runbook](../../runbooks/scheduling-release.md) apply. No runbook records being run. | Tech Lead |

## Open tasks

| Task | State | Owner |
|---|---|---|
| **Auto-scroll the Day view while dragging near its edge** (owner finding S-7, ruled 2026-12-09; SDV T37) | Not done: the gesture layer keeps the drag inside the visible window («no auto-scroll» in `gesture.ts`, `day-view.ts`), and the e2e spec scrolls by hand before dragging leave. When built, amend [SEA ADR-0003](adr/sea-0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md), which says no auto-scroll. | Tech Lead |
| **Manual check G-2**: the app shell's 2560 px max width at 1920 and 2560 px screens | Code done (`apps/web/app/shell/app-shell.tsx`); visual check not recorded. | Owner |
| **Manual check G-3**: no horizontal overscroll bounce on the schedule views in Safari and Chrome on macOS | Code done (`overscroll-*` on the scroll areas); manual check not recorded. | Owner |
| **Manual checks S-6, S-8, S-9**: joining split parts, removing all parts, work by the clock | Code and tests done; the owner's hands-on check before closing the findings is not recorded. | Owner |
| **«Today» in the web follows the company time zone** | `routes/board.tsx`, `routes/timeline.tsx`, `routes/my-schedule.tsx` take today from the browser in UTC; between 00:00 and 02:00–03:00 Kyiv time the Day view opens on yesterday and the past-day guard is a day late. | Tech Lead |
| **Code tidy-ups** | Server default `DAY_VIEW_WEEKS = 2` in `application/day-view.ts` (the web always sends 1–4; make it 1); time-overlap marks («Booked twice», `DayCell.timeOverlap`) are still computed though saves no longer create overlaps; unused rate-model functions in `domain/allocation.ts` and `ticksToDisplayHours` in `domain/ticks.ts`; `apps/web/CLAUDE.md` still names React Aria for drag and drop, which [SEA ADR-0003](adr/sea-0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md) rejects. | Tech Lead |
| **Test the spelled-out permission keys** | `org` and `projects` spell scheduling and projects keys by hand ([access.md](access.md#permissions)); add a host test that each is in the permission catalog. | Tech Lead |
| **Board load test** at 100 people × 12 weeks, and alerts | See [nfr.md](nfr.md#not-implemented). | Tech Lead |

## Parked ideas

### Part-day leave (owner finding S-5)

Wanted as its own feature (owner ruling, 2026-12-09); not started.

- **Idea.** Book leave for a few hours, an hour or half an hour, like work. Example: two hours off for the dentist.
- **Problem.** Leave is whole days only (`LeaveBar { startsOn, endsOn }` in the contract). Someone away for two hours either books a whole day, which hides the hours they do work, or books nothing, and the schedule shows them available when they are not.
- **Users.** Employees booking their own leave for part of a day; planners reading Days and Day to see who is free when.
- **Starting points.**
  - Leave today: whole days on a leave-type project; work is never laid out on a leave day, the queue goes around it ([rules.md](rules.md#basics)). The Leave row appears only when there is leave.
  - Work already has a time of day: a start at 15-minute steps and an estimate, and by-the-clock work holds a fixed time of day ([rules.md › By the clock](rules.md#by-the-clock)). Part-day leave could reuse start + duration placed by the clock, instead of a separate time interval (the old per-day time interval is retired).
  - Capacity, Overtime, free hours, the free list and the redaction of leave types («away» without see-leave-reasons) all read leave, and each needs a rule for part days.
- **Questions for the interview.**
  1. Smallest step: 15 minutes, as work, or 30 minutes?
  2. Does part-day leave reduce the day's capacity, and what happens to work already on those hours (refuse, or move it as the queue does around whole-day leave)?
  3. Can it span midnight or several days, or is it within one day?
  4. Who may book it: the same as whole-day leave (planners only, OSE OQ3)?

### Others

| Idea | Why parked | Owner |
|---|---|---|
| **Import projects from the tracker** after launch (RS PRD Q7) | Default «no»; revisit six weeks after launch. | Owner |
| **Link logins to employee records by email** (RS PRD Q3) | Linking is manual today; org never reads email. | Owner |
| **Undo of a change or gesture** (SDV PRD §8) | History shows every change with before and after values; no undo action. | Owner |
| **A cause column in history** (SEA backlog) | History shows the kind and the author, not the event that caused a reflow. | Owner |
| **Timeline-only notes in the shared details popover** (SEA ruling 2, 2026-12-04) | Kept out for now. | Owner |
| **Ask reporters for their browser and device** (SEA ADR-0003 follow-up R-6) | Drop reliability fixes were made without that information. | Tech Lead |

## Security sign-offs pending

No record exists of the Security Lead signing off these accepted risks. The QG-2 redaction matrix itself records a sign-off in its test header.

| Risk | Detail |
|---|---|
| **No rate limiting** on allocation changes | See [nfr.md](nfr.md#not-implemented). |
| **Monthly purge rhythm** | History can live up to about 13 months between purge runs ([import-and-history.md](import-and-history.md#retention-and-purge)). |
| **Employee directory lists people who left** | Accepted in OSE (2026-12-09) for the members dialog ([access.md](access.md#project-membership)). |
