---
id: T35
title: "Schedule UI findings: board opens on Days for 1 week, 72px day columns at 3–4 weeks, timeline 00:00–24:00 from 08:00, Leave row only with leave, no bounce under sticky parts"
layer: "ui"
deps: []
acs: ["AC-02", "AC-12", "AC-21"]
files_hint: ["apps/web/app/features/scheduling/board.ts", "apps/web/app/features/scheduling/routes/board.tsx", "apps/web/app/features/scheduling/components/board-toolbar.tsx", "apps/web/app/features/scheduling/components/day-grid.tsx", "apps/web/app/features/scheduling/timeline.ts", "apps/web/app/features/scheduling/components/timeline-grid.tsx", "apps/web/app/features/scheduling/routes/timeline.tsx", "apps/web/app/features/scheduling/components/my-schedule.tsx", "e2e/tests/scheduling/"]
owner: "TBD lead"
estimate: "M"
stage: "S3"
status: "review"
---

# T35 — Schedule UI findings: board opens on Days for 1 week, 72px day columns at 3–4 weeks, timeline 00:00–24:00 from 08:00, Leave row only with leave, no bounce under sticky parts

> layer `ui` · estimate M · no blockers · ACs AC-02, AC-12, AC-21 (amended 2026-12-09) · findings S-1, S-2, S-3, S-4, G-3

## Why

Owner findings of 2026-12-04, triaged and ruled on 2026-12-09 ([findings](../../../findings.md#triage)).

## What

- **S-1, default view.** The board opens on the day zoom with a one-week window (AC-02 amendment). Today `parseBoardParams` falls back to `zoom = 'week'` and `DAY_WEEKS = 2` (`board.ts:42`, `:112`), and `boardHref` writes `zoom=day` only for the day zoom. Make `day` the default and write `zoom=week` for the weekly view, so links stay short and the weekly view keeps a link. A link without `zoom` now opens days: say so in the release notes. My Schedule's own window (AC-12, «two by default, one on a phone») is not part of the ruling: leave it unless the owner says otherwise.
- **S-2, column width.** `dayWidth` (`components/day-grid.tsx:51`) returns 48px past 14 days; always 72px. The table already scrolls sideways.
- **S-3, timeline axis.** `timelineAxis` (`timeline.ts:110`) widens 08:00–18:00 around the spans; make it 00:00–24:00 always (AC-21 amendment) and open the timeline's scroller at 08:00 (scroll the 08:00 tick to the left edge on first render, not on every update). Check the hour width (`timeline-grid.tsx:95`) keeps 24 hours readable.
- **S-4, Leave row.** Draw the Leave row only when the person has leave in the window: `components/day-grid.tsx:435`, `components/timeline-grid.tsx:445`, `components/my-schedule.tsx:445`. Booking leave doesn't need the row: a day selection in any row offers «Book leave» (`components/day-selection.tsx`), and the form opens from the toolbar.
- **G-3, sticky parts bounce on macOS.** Seen on My Schedule: its tables scroll sideways in `overflow-x-auto` wrappers with no `overscroll-behavior` (`components/my-schedule.tsx:342`, `:492`), so the trackpad bounce drags the sticky name column. Add `overscroll-x-none` there, and swap `overscroll-contain` for `overscroll-none` on the board and timeline scrollers (`routes/board.tsx:457`, `routes/timeline.tsx:379`). Check by hand in Safari and Chrome on macOS.

## Definition of Done

- [x] Web tests: default zoom and window, `zoom=week` link, 72px at 3–4 weeks, axis 00:00–24:00 opened at 08:00, no Leave row without leave (board day view, timeline, My Schedule).
- [x] e2e specs that assume the weekly default or the 08:00–18:00 axis updated (e2e at merge: 60 passed).
- [ ] G-3 checked by hand in Safari and Chrome on macOS.
- [x] `docs/findings.md` rows S-1, S-2, S-3, S-4, G-3 point to T35.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean.

## As built

- **S-1.** `parseBoardParams` reads any `zoom` but `week` as days; `DAY_WEEKS = 1`; `boardHref` writes `zoom=week` for the weekly view and nothing for days, so `/schedule` opens one week by day and the old `zoom=day` links still open days. The weekly window moved to `parseWeekWindow` (`board.ts`), which My Schedule's weeks now use: before, they shared `parseBoardParams`, and the new default would have opened My Schedule on one unclamped week. My Schedule keeps its own windows (12 weeks; days two, one on a phone). A refused viewer's «Open my day view» still leaves the board's default window out, so My Schedule's own default applies.
- **S-2.** `day-grid.tsx`: `DAY_WIDTH = 72` at any window; 3–4 weeks scroll sideways.
- **S-3.** `timeline.ts`: `TIMELINE_AXIS` is always 00:00–24:00 (24 ticks; `timelineAxis` and `daySpans` removed), `AXIS_OPEN_AT = 08:00`. `TimelineGrid` scrolls its scroller (the table's parent: the board timeline and My timeline) on mount so 08:00 sits beside the sticky name column; later renders keep the reader's scroll. Hour width unchanged (48px minimum): the 24-hour table needs 248 + 1152 + 96 px, so it scrolls below about 1500px of content width and fits whole above it.
- **S-4.** The Leave row is drawn only when the person has leave placed in the window, on all five grids: board days (`day-grid.tsx`), timeline (`timeline-grid.tsx`), the weekly board (`board-grid.tsx`, «all views» in the finding), My weeks and My days read-only (`my-schedule.tsx`). No grid selected days in the Leave row, so booking leave is unchanged (day selection «Book leave», the toolbar form).
- **G-3.** `overscroll-x-none` on My Schedule's sideways scrollers (My weeks in `components/my-schedule.tsx`, both; My days and My timeline in `routes/my-schedule.tsx`); `overscroll-none` instead of `overscroll-contain` on the board and timeline scrollers.
- **Tests.** Web: `board.test.ts` (day default, one week, `zoom=week` links, legacy `zoom=day`), `routes/board.test.ts` (loader opens days for one week without params; weekly tests on `zoom=week`), `routes/my-schedule.test.ts` (12 weeks kept), `timeline.test.ts` (axis), `timeline-grid.test.tsx` (00:00–24:00, opens at 08:00 once, 24 × 48px minimum, no Leave row), `day-grid.test.tsx` (72px at 2 and 4 weeks, no Leave row), `my-schedule.test.tsx` and `board.test.tsx` (no Leave row), gesture tests on the 24-hour axis. e2e (not run): weekly specs open `zoom=week`; day-view specs keep their two weeks with `weeks=2`; `day-view.spec.ts` checks Days opens one week without `zoom`; `timeline.spec.ts` checks the 00:00–24:00 axis opened at 08:00 and scrolls to the day's end before dragging leave past it; `effort-allocations.spec.ts` expects no Leave row without leave.
- **Not done here.** e2e runs, the manual Safari/Chrome check of G-3, `docs/findings.md`.

Follow-ups ruled on by the owner, 2026-12-09:

- **My Schedule's days open on one week.** AC-12's «two by default, one on a phone» is now one week on every device. `routes/my-schedule.tsx`: `DAY_WEEKS_DEFAULT = 1`; the phone detection (`isPhone`, from `Sec-CH-UA-Mobile` or the user agent) is gone; the 1–4 week picker stays and the default stays out of the URL. Tests: `routes/my-schedule.test.ts` (one week on a desktop and a phone, 1–4 from the URL, the Days link near the 52-week limit now opens on the late week itself), `components/my-schedule.test.tsx`. e2e (not run): `day-view.spec.ts` checks the own day view opens on 7 days, then picks «2 weeks» to see next week; `timeline.spec.ts` opens the own day view with `weeks=2` pinned, as its next-week timeline link needs it. `own-schedule-editing.spec.ts` needs no change: it opens on next Monday and works within that week.
- **No jump to 08:00 on first load.** The layout effect that scrolled the timeline ran only after hydration, so a server-rendered page painted 00:00 and then jumped. `TimelineGrid` now renders a tiny inline script right after its table that scrolls the table's parent to 08:00 while the HTML is parsed, before the first paint (the same technique as the root's theme script). React never runs that script on the client, so the layout effect stays for client renders (navigating to the timeline from another page), before paint too; it now leaves a scroller already scrolled alone (by the script, or by the reader before hydration). Later renders and day changes keep the same table, so the reader's scroll stays. Chosen over hiding the scroller until positioned (a blank first paint, and the timeline invisible without JS) and over CSS (no scroll-start property is widely supported). Tests: `timeline-grid.test.tsx` runs the script as the parser would and checks 08:00, and checks the effect leaves a scrolled scroller alone.
- **Scheduling's segmented links look like the shared filter.** `shared/ui/segmented-filter.tsx` exports `segmentedTrackClass`, `segmentedItemClass` and `segmentedChosenClass`, used by `SegmentedFilter` and by scheduling's `Segmented` (board-toolbar.tsx: zoom, window, grouping; also the timeline's zoom and My Schedule's zoom and week picker). Unpressed `text-foreground/65` on the `bg-input/50` track, the current choice a shadcn tab (`bg-background`, `shadow-sm`; dark `border-input`, `bg-input/30`). They stay links with `aria-current`. No other link-segmented control in scheduling. Test: `board-toolbar.test.tsx`.

## Release note

The schedule now opens on the Days view for one week. A link without `zoom` opens days: old bookmarks of the weekly board such as `/schedule?weeks=8` now need the weekly view asked for (`zoom=week`, e.g. `/schedule?zoom=week&weeks=8`; without it they show «This view can’t be shown» with a «Back to weeks» link, as days span one to four weeks); `?weeks=4` opens four weeks of days. My Schedule's day view also opens on one week, on every device.
