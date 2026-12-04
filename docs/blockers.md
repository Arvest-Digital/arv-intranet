# Blockers

> Decisions the owner must make before a task can go on, collected while tasks run on their own (started 2026-12-04). Each row names what it holds up. Remove a row once it is ruled and the ruling is recorded in the feature's docs.

| # | Feature | Blocker | Holds up | Raised |
|---|---|---|---|---|
| B-1 | own-schedule-editing | Open question 8: where the employee picker and member names come from for a manage-projects holder without manage-employee-records — (a) a light org read of ids + names, (b) a `projects → org` edge, (c) require manage-employee-records. See `docs/features/own-schedule-editing/tasks/open-questions.md`. | T07 → T10 → T11. T04 and T12 go ahead without it: T04's member routes and facade work with employee ids only (option (b) would add names to the response later, additively), and T12 takes names from the board rows. | 2026-12-04 |
| B-2 | working-day-lunch | The import preview has no source for the reserve hour: it lays out queues for records that don't exist yet, so no `ResourceTerms` carries org's reserve, and ADR-0001 rules out a scheduling constant (B2/B3) and exporting org's constant (B4). T03 left the preview at reserve 0, so for the same file the preview shows earlier end times than the confirmed import stores. Options: (a) `OrgApi.allResources` also returns `reserveMinutes` (org facade change); (b) the preview reads the reserve from any existing record's terms. Doesn't block other tasks. | T03 import preview only (follow-up task); T07 release notes should mention it | 2026-12-04 |
