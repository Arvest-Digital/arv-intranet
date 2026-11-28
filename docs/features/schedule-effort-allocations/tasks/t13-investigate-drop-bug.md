---
id: T13
title: "Reproduce and root-cause the «drag up to make the drop apply» bug on the current gesture island; add a failing e2e"
layer: "ui"
deps: []
acs: ["AC-11"]
files_hint: ["apps/web/app/features/scheduling/components/gesture-island.tsx", "e2e/tests/scheduling/gestures.spec.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S2"
status: "todo"
---

# T13 — Reproduce and root-cause the «drag up to make the drop apply» bug on the current gesture island; add a failing e2e

> UI · layer `ui` · estimate S · blocked by — · ACs AC-11

## Why

Finding R-6. The rewrite (T15) must not carry the cause over, so it is found first on today's code.

## What

Reproduce with Playwright (`e2e/tests/scheduling/gestures.spec.ts`, real mouse moves, horizontal only). Check the hypothesis: `begin()` captures on `event.target` (inner element) and `onLostPointerCapture={onPointerCancel}` cancels silently when the preview re-renders that element; also check `geometry()` using `closest('td')` with `bar.span`. Write the finding into ADR-0003 (T02) or its Notes; fix in place only if the fix is ≤ 10 lines.

Files: `apps/web/app/features/scheduling/components/gesture-island.tsx`, `e2e/tests/scheduling/gestures.spec.ts`

## Definition of Done

- [ ] A horizontal-only drag e2e fails on main before the fix (or a written proof it can't be reproduced, with the trace), the root cause is written down with the file:line, and if fixed in place the e2e passes.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Independent of everything else: can start today.
