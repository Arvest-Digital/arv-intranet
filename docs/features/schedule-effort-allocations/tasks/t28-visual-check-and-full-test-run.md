---
id: T28
title: "Before the PR: visual check of the day view, timeline and projects view in both themes at 1280 and 1920 px, then integration and e2e on the merged branch"
layer: "tests"
deps: ["T24", "T25", "T26", "T27"]
acs: []
files_hint: ["apps/web/CLAUDE.md", "e2e/tests/scheduling/"]
owner: "TBD lead"
estimate: "S"
stage: "S4"
status: "done"
---

# T28 — Before the PR: visual check of the day view, timeline and projects view in both themes at 1280 and 1920 px, then integration and e2e on the merged branch

> tests · estimate S · blocked by T24, T25, T26, T27

## Why

Housekeeping in [open-questions.md](./open-questions.md#owner-rulings-2026-12-03): T17–T19 had no manual check, and integration tests ran last on the T17 branch.

## What

- Look at the weeks board, day view, timeline and projects view in light and dark at 1280 and 1920 px (`apps/web/CLAUDE.md`); fix or list what is off.
- Run `pnpm test:integration` and `pnpm test:e2e` on `feature/schedule-daily-view` after T24–T27 merge.

Files: `apps/web/CLAUDE.md`, `e2e/tests/scheduling/`

## Definition of Done

- [x] Screenshots or a short note per view × theme × width in this task's Notes
- [x] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e` green on the merged branch

## Notes

### As implemented (T28)

- Visual check on seeded data (three people, one starting at 08:00; bars across a weekend and a week boundary; a bar continuing over days; leave), driven by a throwaway Playwright spec (not committed) at 1280 and 1920 px in light and dark: weeks board (4 weeks and 1 week), day view, timeline, project view on weeks and days, the day-view details popover and the edit form with its end preview.
  - Fixed: the project view's group header cut a project's name to «Test Pr…» at both widths (the type chip and «2 people» did not shrink). The name now has the column's width, with type and head count beneath (`ProjectGroupName`, shared by the weeks and day project views).
  - Fine: bar placement across weekends and weeks, leave rows, continuing marks on the timeline, the person working from 08:00, the past-copy and legend of T24, the popover (a first shot caught its 150 ms fade-in), the form's «Ends Wed 13:00 (9 Dec 2026). 1 other allocation moves.», contrast in dark.
  - Seen, left as is: on the 4-week board short bars shrink to «6» or «I… 8h» (full text in the title and accessible name); weekends take room (Q9, accepted); the day-view legend still lists «Booked twice» and «Work on a leave day», which saves no longer produce but old data can.
- Full run on the merged branch: `pnpm lint && pnpm typecheck && pnpm test` clean, `pnpm test:integration` 1140/1140, `pnpm test:e2e` 48/48.
