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
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean; `pnpm test:e2e` for the spec. (lint, typecheck, unit clean; e2e runs at merge.)

## As built

- **Colour.** The unpressed choices of `Segmented` (`apps/web/app/features/projects/components/project-list.tsx`) draw their text in `text-foreground/65` instead of `text-muted-foreground`. Local class change, no theme token changed. Hover still goes to `text-foreground`.
- **Pressed choice** (owner ruling 2026-12-09): in light theme `bg-secondary` on the `bg-input/50` track was about 1.03:1, so the pressed choice stood out only by its text. It now looks like a shadcn tab: `bg-background` with `shadow-sm` (dark: `border-input`, `bg-input/30`), full `text-foreground`.
- **Contrast** (13px medium text, AA needs 4.5:1; track `bg-input/50` over the page `--background`, computed from the oklch tokens in `app/app.css`):

  | Theme | Before (`muted-foreground`) | After (`foreground/65`) | Pressed before (`foreground` on `secondary`) |
  |---|---|---|---|
  | Light | 4.23:1 (fails) | 6.2:1 | 18.2:1 |
  | Dark | 6.5:1 | 6.8:1 | 14.5:1 |

- **Spec.** `own-schedule-editing.spec.ts`: the projects-page audit is the shared `expectNoAxeViolations(page)` (same WCAG tags), with no `exclude('main fieldset')`. The e2e run happens at merge.
- **Team filter** (owner ruling 2026-12-09): the employee records list (`apps/web/app/features/org/components/employee-record-list.tsx`) had the same classes and failed the same way in light theme; it now carries the same unpressed and pressed classes. No spec audits it yet.
