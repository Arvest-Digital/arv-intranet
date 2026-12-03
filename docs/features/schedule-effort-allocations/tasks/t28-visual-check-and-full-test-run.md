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
status: "todo"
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

- [ ] Screenshots or a short note per view × theme × width in this task's Notes
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e` green on the merged branch

## Notes
