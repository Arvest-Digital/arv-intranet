# Findings

> UI and bug notes from the owner, recorded 2026-12-04. Not triaged yet: we'll come back to each item, open a task in the right feature and record it here.

| # | Area | Finding | Type | Task | Status |
|---|---|---|---|---|---|
| G-1 | Global · sidebar | Clicking the collapse button should collapse the sidebar at once, not keep it open while the pointer hovers over it. | bug | — | new |
| G-2 | Global · layout | Widen the page container to the full screen, as in the [design](https://claude.ai/chat/f632b30b-e604-887e-8a27-21bc7a9db1e0?artifact=96039e65-cba5-4a7c-8a59-debf99adf74c#page-717156d19b2e). Today the container is fixed at 1280px. | change | — | new |
| G-3 | Global · tables | Visual bug when scrolling tables: the fixed (sticky) parts of tables misbehave, probably a macOS quirk (overscroll/bounce). Look at `overscroll-behavior`. | bug | — | new |
| S-1 | Schedule | The Days view for 1 week should be selected by default. | change | — | new |
| S-2 | Schedule · Days view | Make the cells of the Days view for 3 and 4 weeks the same width as for 2 weeks: there is horizontal scrolling anyway. | change | — | new |
| S-3 | Schedule · Day view | Show the time from 00:00 to 24:00. The panel scrolls, but by default the visible start is 08:00. | change | — | new |
| S-4 | Schedule · all views | The Leave block is shown even when a person has no leave at all. | bug | — | new |
| S-5 | Schedule · Leave | Leave can be booked not only for whole days but for a few hours, an hour or half an hour, like an ordinary allocation. Example: taking a couple of hours off for the dentist. Today this is a non-goal: «Part-day leave … stage 3 keeps leave whole-day» (`docs/features/schedule-daily-view/PRD.md:47`); needs an owner ruling and its own feature. | feature | — | new |
| S-6 | Schedule · gestures | Bug in how allocations split when two tasks are moved; afterwards they don't join back. Needs a reproduction scenario. | bug | — | new |
| G-4 | Global · tests | Flaky integration test `apps/api/test/integration/host/authenticate.test.ts` «opens no connection without a token: dbConnect is 0 (T28)»: the Server-Timing header sometimes reads `dbConnect;dur=1` (rounding), seen once in a full run on 2026-12-04, passed 3 of 3 re-runs. | bug | — | new |
| P-1 | Projects · filters | The unpressed choices of the Type and Status filters on the projects page (`Segmented` in `project-list.tsx`: `text-muted-foreground` on `bg-input/50`, 13px) fail axe `color-contrast` (WCAG AA). Found by own-schedule-editing T10's first axe run on that page, 2026-12-05; the T10 spec leaves the two fieldsets out of its page audit until it's fixed. | bug | — | new |
