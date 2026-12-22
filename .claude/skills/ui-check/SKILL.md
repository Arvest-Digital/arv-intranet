---
name: ui-check
description: Screenshot every schedule view (Days, Weeks, Day, My schedule × people/projects) in light and dark theme on seeded demo data, look at them and report what is off. Use after a UI change to the schedule, when the user asks to apply a change «на все views», or says something looks wrong in one theme or view.
argument-hint: "[views: day,days,weeks,mine,projects,people] [themes: light|dark] [width] [what to look for]"
allowed-tools: Bash(pnpm --filter @arv/e2e ui:check*), Bash(docker compose up -d*), Bash(git *), Read
---

Request: $ARGUMENTS

## How it works

`pnpm --filter @arv/e2e ui:check` runs `e2e/ui-check/views.spec.ts` with its own Playwright config:
- it starts the web dev server on port 5175 against the **test** database `arv_test`, which it resets;
- it seeds a planner «Ann Planner» (also an employee), two teams, four people and work for today and this week (two bookings today, a multi-day run, a full day, leave next Monday, one idle person);
- it signs in with a seeded session (no Google) and writes `e2e/ui-check-results/<view>--<theme>.png` plus `console.txt` with console errors per page. The folder is git-ignored and replaced on each run.

Views: `days-people`, `days-projects`, `weeks-people`, `weeks-projects`, `day-people`, `day-projects`, `mine-days`, `mine-day`.

## Steps

1. **Pick the matrix** from the request. Narrow it with env vars when the change is local:
   - `UI_CHECK_VIEWS=day,weeks` (substring match on view names; default: all 8);
   - `UI_CHECK_THEMES=dark` (default: light and dark);
   - `UI_CHECK_WIDTH=1280` (default 1440; height is 900).

   When the change was made «for all views», or touches shared components, theme tokens or layout, run the full matrix.
2. **Run** `docker compose up -d --wait`, then `UI_CHECK_VIEWS=… pnpm --filter @arv/e2e ui:check`. Do not run it while `pnpm test:integration` or `pnpm test:e2e` is running: they share `arv_test`.
3. **Look at every screenshot** with Read, and at `console.txt`. Compare:
   - the same element across views (bar heights, plaques, «now» line, sticky shadows, collapse controls, search field) — the usual miss is a change applied to one view only;
   - light against dark: contrast, shadows, borders, muted fills that vanish in the dark;
   - overflow at the edges: badges past the table, wrapped footers, clipped labels.
4. **Report** a short list: view + theme → what is off → the likely file (`apps/web/app/features/scheduling/…`). Say plainly when everything looks consistent. Fix only when the user asked for fixes. After a fix, rerun only the affected views.

The demo data lives in `seedDemo()` in `e2e/ui-check/views.spec.ts`. Extend it there when a state is missing (Overtime, logged time, a split), rather than seeding by hand.
