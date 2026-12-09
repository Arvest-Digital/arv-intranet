---
id: T13
title: "Projects page: unpressed Type and Status filter choices pass axe color-contrast; T10 audits the fieldsets again"
layer: "ui"
deps: ["T10"]
acs: []
files_hint: ["apps/web/app/features/projects/components/project-list.tsx", "e2e/tests/scheduling/own-schedule-editing.spec.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S3"
status: "todo"
---

# T13 — Projects page: unpressed Type and Status filter choices pass axe color-contrast; T10 audits the fieldsets again

> layer `ui` · estimate S · after T10 · finding P-1

## Why

T10's first axe run on the projects page found that the unpressed choices of the Type and Status filters (`Segmented` in `project-list.tsx`: `text-muted-foreground` on `bg-input/50`, 13px) fail `color-contrast` (WCAG AA), so the spec leaves them out: `axe.exclude('main fieldset')` (`e2e/tests/scheduling/own-schedule-editing.spec.ts:168`). [Findings](../../../findings.md) P-1.

## What

- Darken the unpressed choices' text (or lighten their background) until it passes AA at 13px, keeping the pressed choice clearly different. Check light and dark themes.
- Remove the `exclude('main fieldset')` from the T10 spec and its comment.

## Definition of Done

- [ ] axe passes on the projects page with the fieldsets included.
- [ ] `docs/findings.md` row P-1 points to T13.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean; `pnpm test:e2e` for the spec.
