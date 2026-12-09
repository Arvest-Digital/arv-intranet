---
id: T36
title: "Shell findings: the collapse button collapses the sidebar at once, page container up to 2560px"
layer: "ui"
deps: []
acs: []
files_hint: ["apps/web/app/shell/app-sidebar.tsx", "apps/web/app/shell/use-sidebar.ts", "apps/web/app/shell/app-shell.tsx"]
owner: "TBD lead"
estimate: "S"
stage: "S3"
status: "todo"
---

# T36 — Shell findings: the collapse button collapses the sidebar at once, page container up to 2560px

> layer `ui` · estimate S · no blockers · findings G-1, G-2

## Why

Owner findings of 2026-12-04, ruled on 2026-12-09 ([findings](../../../findings.md#triage)). No feature owns the app shell; the owner placed this task here.

## What

- **G-1.** Collapsed, the panel peeks on hover (`sm:hover:w-[232px]`, `apps/web/app/shell/app-sidebar.tsx:53`). After a click on the collapse button the pointer is still over the panel, so it opens again at once. After a collapse, turn the hover peek off until the pointer leaves the panel (for example a `data-suppress-peek` flag cleared on `pointerleave`); keyboard focus (`:focus-visible`) still opens it.
- **G-2.** `max-w-[1280px]` in `apps/web/app/shell/app-shell.tsx:46` becomes `max-w-[2560px]` (owner ruling). Form pages keep their own widths (`max-w-[720px]`). Check the board, My Schedule and the projects list at 1920 and 2560px.

## Definition of Done

- [ ] Web test for the collapse: no peek until the pointer has left; focus still peeks.
- [ ] Container capped at 2560px; pages checked at 1920 and 2560px.
- [ ] `docs/findings.md` rows G-1, G-2 point to T36.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean.
