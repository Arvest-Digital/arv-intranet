# Open questions — own-schedule-editing

> Status as of 2026-12-04: the brief is a draft; ADR-0001 and ADR-0002 are accepted (T01). Each question needs an owner ruling. The BRIEF's default applies until then; question 8 had none and was ruled (a) on 2026-12-05.

| # | Question | Default in the BRIEF | Blocks |
|---|---|---|---|
| 1 | Who manages project membership: manage-projects holders, planners (edit-allocations), or both? | manage-projects only; planners see the list read-only | T04, T07 |
| 2 | Seed membership from existing work allocations (a one-off planner action), or start empty? | Start empty; managers add members before release (T11) | T11 |
| 3 | May an employee book, move or remove their own **leave**? | No: leave stays planner-only, a request flow comes later | T05, T08 |
| 4 | Should planners be told when an employee changes their own schedule (notification, a «changed by the employee» filter in history)? | No: history already names the changer | — |
| 5 | Should an employee's change to a past allocation need more than the normal confirmation (for example a reason)? | No: same confirmation as a planner (D-03) | T05 |
| 6 | May a former member keep changing or removing their own allocations on that project? | Yes: membership gates creation only | T05 |
| 7 | Approve leaving out `projects → org` (no check that a member id is a real employee)? | Yes, per ADR-0002 option 1 | T01 |
| 8 | Where do the employee picker and member names come from for a manage-projects holder without manage-employee-records? Options: (a) a light org read of ids + names open to manage-projects / edit-allocations (touches org); (b) the members route returns names through a new `projects → org` edge (ADR-0002 option 2); (c) require manage-employee-records to manage members. Found in T01: the projects web feature loads no employees, and the org employee list needs manage-employee-records (ADR-0002, Negative). | None | T04, T07 |
| 9 | Board and day view by project (T12, AC-15): which projects get a group, and when? | Projects open in the window that have a member or an allocation in it; always, not only when the window has no allocations (By people always lists everyone); members on empty rows; leave projects only in «Away» as today; team filter applies to member rows | T12 |

### Owner rulings (2026-12-05)

| # | Ruling | Work |
|---|---|---|
| 8 | **(a)**: org serves a light read of employees (id, full name, team) to holders of manage-projects or edit-allocations as well as manage-employee-records. The projects web feature loads it for the employee picker and the member names. No `projects → org` edge; the member routes stay id-only. | T07 (org read, contract, delta openapi, members dialog) |
