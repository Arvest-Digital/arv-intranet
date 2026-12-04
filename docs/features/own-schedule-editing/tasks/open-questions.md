# Open questions — own-schedule-editing

> Status as of 2026-12-04: brief and ADRs are drafts. Each question needs an owner ruling. The BRIEF's default applies until then.

| # | Question | Default in the BRIEF | Blocks |
|---|---|---|---|
| 1 | Who manages project membership: manage-projects holders, planners (edit-allocations), or both? | manage-projects only; planners see the list read-only | T04, T07 |
| 2 | Seed membership from existing work allocations (a one-off planner action), or start empty? | Start empty; managers add members before release (T11) | T11 |
| 3 | May an employee book, move or remove their own **leave**? | No: leave stays planner-only, a request flow comes later | T05, T08 |
| 4 | Should planners be told when an employee changes their own schedule (notification, a «changed by the employee» filter in history)? | No: history already names the changer | — |
| 5 | Should an employee's change to a past allocation need more than the normal confirmation (for example a reason)? | No: same confirmation as a planner (D-03) | T05 |
| 6 | May a former member keep changing or removing their own allocations on that project? | Yes: membership gates creation only | T05 |
| 7 | Approve leaving out `projects → org` (no check that a member id is a real employee)? | Yes, per ADR-0002 option 1 | T01 |
