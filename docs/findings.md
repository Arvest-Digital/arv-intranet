# Findings

> UI and bug notes from the owner, recorded 2026-12-04, triaged against the code on 2026-12-09 (see [Triage](#triage)). Next: open a task in the right feature for each item and record it here.
>
> Status: `new` → `triaged` (cause found in the code, fix clear) · `needs repro` · `blocked` (owner decision in `docs/blockers.md`) · `new feature` (ruled in, needs its own feature) → `in task` → `review` (built and tested, a manual check left) → `done`.

| # | Area | Finding | Type | Task | Status |
|---|---|---|---|---|---|
| G-1 | Global · sidebar | Clicking the collapse button should collapse the sidebar at once, not keep it open while the pointer hovers over it. | bug | [schedule-daily-view T36](features/schedule-daily-view/tasks/t36-shell-findings.md) | review |
| G-2 | Global · layout | Widen the page container to the full screen, as in the [design](https://claude.ai/chat/f632b30b-e604-887e-8a27-21bc7a9db1e0?artifact=96039e65-cba5-4a7c-8a59-debf99adf74c#page-717156d19b2e). Today the container is fixed at 1280px. | change | [schedule-daily-view T36](features/schedule-daily-view/tasks/t36-shell-findings.md) | review |
| G-3 | Global · tables | Visual bug when scrolling tables: the fixed (sticky) parts of tables misbehave, probably a macOS quirk (overscroll/bounce). Look at `overscroll-behavior`. | bug | [schedule-daily-view T35](features/schedule-daily-view/tasks/t35-schedule-ui-findings.md) | review |
| S-1 | Schedule | The Days view for 1 week should be selected by default. | change | [schedule-daily-view T35](features/schedule-daily-view/tasks/t35-schedule-ui-findings.md) | done |
| S-2 | Schedule · Days view | Make the cells of the Days view for 3 and 4 weeks the same width as for 2 weeks: there is horizontal scrolling anyway. | change | [schedule-daily-view T35](features/schedule-daily-view/tasks/t35-schedule-ui-findings.md) | done |
| S-3 | Schedule · Day view | Show the time from 00:00 to 24:00. The panel scrolls, but by default the visible start is 08:00. | change | [schedule-daily-view T35](features/schedule-daily-view/tasks/t35-schedule-ui-findings.md) | done |
| S-4 | Schedule · all views | The Leave block is shown even when a person has no leave at all. | bug | [schedule-daily-view T35](features/schedule-daily-view/tasks/t35-schedule-ui-findings.md) | done |
| S-5 | Schedule · Leave | Leave can be booked not only for whole days but for a few hours, an hour or half an hour, like an ordinary allocation. Example: taking a couple of hours off for the dentist. Today this is a non-goal: «Part-day leave … stage 3 keeps leave whole-day» (`docs/features/schedule-daily-view/PRD.md:47`); needs an owner ruling and its own feature. | feature | [part-day-leave idea brief](features/part-day-leave/idea-brief.md) | new feature |
| S-6 | Schedule · gestures | Bug in how allocations split when two tasks are moved; afterwards they don't join back. Needs a reproduction scenario. | bug | — | needs repro |
| G-4 | Global · tests | Flaky integration test `apps/api/test/integration/host/authenticate.test.ts` «opens no connection without a token: dbConnect is 0 (T28)»: the Server-Timing header sometimes reads `dbConnect;dur=1` (rounding), seen once in a full run on 2026-12-04, passed 3 of 3 re-runs. | bug | [identity T30](features/identity/tasks/t30-db-connect-zero-without-token.md) | done |
| P-1 | Projects · filters | The unpressed choices of the Type and Status filters on the projects page (`Segmented` in `project-list.tsx`: `text-muted-foreground` on `bg-input/50`, 13px) fail axe `color-contrast` (WCAG AA). Found by own-schedule-editing T10's first axe run on that page, 2026-12-05; the T10 spec leaves the two fieldsets out of its page audit until it's fixed. | bug | [own-schedule-editing T13](features/own-schedule-editing/tasks/t13-projects-filter-contrast.md) | done |
| S-7 | Schedule · Timeline | With the 00:00–24:00 axis (S-3), the timeline's end is off screen at 1280px, so dragging leave past the day's end to the next day needs a scroll first. Owner ruling 2026-12-09: scroll the timeline while dragging towards its edge. | change | [schedule-daily-view T37](features/schedule-daily-view/tasks/t37-timeline-drag-autoscroll.md) | in task |
| G-5 | Global · tests | The redaction matrix (`apps/api/test/integration/redaction/matrix.test.ts`, QG-2) failed on `main`: own-schedule-editing T11 folded `listProjectMembers` and `listEmployeeDirectory` into the base contract without matrix entries. Fixed 2026-12-09 on `fix/owner-findings`; owner rulings on member visibility, 403 before 404 and former employees in the directory are in own-schedule-editing BRIEF §2 and the contract. | bug | — | done |

## Triage

Checked against the code on `feature/schedule-daily-view` (8670b5b), 2026-12-09.

- **G-1:** collapsed, the sidebar opens on hover (`sm:hover:w-[232px]`, `apps/web/app/shell/app-sidebar.tsx:53`). After the click the pointer still rests on the collapse button, so the sidebar opens again. Fix: after a collapse, don't open on hover until the pointer has left the sidebar.
- **G-2:** `max-w-[1280px]` in `apps/web/app/shell/app-shell.tsx:46`. Ruling 2026-12-09: cap at 2560px. Form pages already set their own widths (`max-w-[720px]`).
- **G-3:** seen on My Schedule (owner, 2026-12-09). Its tables scroll sideways in `overflow-x-auto` wrappers with no `overscroll-behavior` (`components/my-schedule.tsx:342`, `:492`), so the macOS trackpad bounce drags the sticky name column. Fix: `overscroll-x-none` there; the board and timeline scrollers have `overscroll-contain` (`routes/board.tsx:457`, `routes/timeline.tsx:379`), which stops scroll chaining but not the bounce, so `overscroll-none` there too.
- **S-1:** ruling 2026-12-09 (was B-3): the board opens on the Days view for 1 week instead of the Week view. Today `zoom` defaults to `week` and `DAY_WEEKS = 2` (`board.ts:42`, `:112`); `defaultWeeks` keeps links short, so links without `zoom` change meaning. Recorded as an amendment to schedule-daily-view AC-02.
- **S-2:** `dayWidth` narrows day columns to 48px past 14 days, 72px otherwise (`components/day-grid.tsx:51`). Fix: always 72px.
- **S-3:** the axis is 08:00–18:00, widened only around allocations outside it (`timeline.ts:98-100`). Ruling 2026-12-09: always 00:00–24:00, opened scrolled to 08:00; recorded as an amendment to schedule-daily-view AC-21.
- **S-4:** the Leave row is drawn for every person, with or without leave: `components/day-grid.tsx:435`, `components/timeline-grid.tsx:445`, `components/my-schedule.tsx:445`. Fix: draw it only when the person has leave in the window. Ruling 2026-12-09: new leave is booked through the button and form, not by selecting days in an empty Leave row; check that nothing relies on that row for selection.
- **S-5:** ruling 2026-12-09 (was B-4): wanted, as its own feature; noted under schedule-daily-view PRD §3. Feature opened: `docs/features/part-day-leave/idea-brief.md` (stage 01, draft).
- **S-6:** the owner will send a video. Can't be checked without steps to reproduce. The split and join logic is in `modules/scheduling/src/domain/effort-allocation.ts`, `reflow.ts` and `gesture-outcomes.ts`.
- **G-4:** a code bug, not a test bug. Without a token nothing connects, but `connectedAt` still takes `performance.now()` after the Effect runtime has started (`apps/api/src/middleware/authenticate.ts:75`), and that startup time sometimes rounds to 1ms. Fix: report `dbConnectMs` as 0 when there is no token.
- **P-1:** fix as described: a darker text colour for the unpressed choices, then put the two fieldsets back into T10's axe audit.

Status 2026-12-09, after merge on `fix/owner-findings` (lint, typecheck, unit, integration 1294/1294, e2e 60/60): T30 and T13 done; T35 and T36 in review for manual checks (G-3 in Safari and Chrome on macOS; pages at 1920 and 2560px); T37 open.

Tasks opened 2026-12-09: schedule-daily-view T35 (G-3, S-1, S-2, S-3, S-4) and T36 (G-1, G-2; the shell has no feature, the owner placed it here) · identity T30 (G-4) · own-schedule-editing T13 (P-1) · feature part-day-leave, stage 01 idea brief (S-5).
