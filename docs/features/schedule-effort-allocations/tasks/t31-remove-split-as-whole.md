---
id: T31
title: "Remove a split allocation as a whole: «All N parts» in the Remove dialog, with the past-change confirmation (D-21, AC-24; finding S-8)"
layer: "app"
deps: ["T30"]
acs: ["AC-05", "AC-06", "AC-24"]
files_hint: ["modules/scheduling/src/application/allocations/remove-allocation.ts", "modules/scheduling/src/domain/effort-allocation.ts", "modules/scheduling/src/http/routes.ts", "modules/scheduling/src/http/presenter.ts", "packages/contracts/src/scheduling/", "apps/web/app/features/scheduling/components/allocation-dialog.tsx", "apps/web/app/features/scheduling/components/allocation-popover.tsx", "docs/features/schedule-effort-allocations/contracts/openapi.yaml", "docs/features/resource-scheduling/contracts/openapi.yaml", "apps/api/test/integration/scheduling/", "e2e/tests/scheduling/effort-allocations.spec.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S4"
status: "todo"
---

# T31 — Remove a split allocation as a whole: «All N parts» in the Remove dialog, with the past-change confirmation (D-21, AC-24; finding S-8)

> layer `app` · estimate M · after T30 · ACs AC-05, AC-06, AC-24 · decision D-21 · finding S-8

## Why

Owner request 2026-12-09 (finding S-8): a split allocation (D-06) is removed one part at a time today. The owner wants to remove it as a whole, with a confirmation. T30 gave every part its lineage (`split_root`), so the parts of one split can be found.

## What

- **Dialog.** On «Remove» for a part whose split still has other parts, the Remove dialog offers two choices: «All N parts (X h)» (default) with each part's day and time listed, and «Only this part» (today's behaviour). An allocation never split, or whose other parts are gone, keeps today's dialog.
- **Api.** A way to remove all parts of a split in one save: e.g. a `scope=split` (or `all-parts`) option on the existing remove operation, or a new operation. Same permission as removing one part (edit-allocations, or the owner of their own work allocation, own-schedule-editing T05); the parts listed and removed are only those the viewer may see (employment end redaction, AC-22). Contract delta in this feature's `contracts/openapi.yaml` and the base contract (it is folded there; bump its version with a changelog line, as T30 did).
- **Past.** Parts before today are removed too; if any part or any allocation that moves lies before today, the past-change confirmation (D-09, AC-06) lists everything that moves first; cancel changes nothing.
- **Chain.** The chain closes up behind each removed part (AC-05), in one save, inside the unit of work under the per-employee lock. History: each part `removed`.
- **Previews.** The confirmation shows what moves, as the single remove does.

## Definition of Done

- [ ] Application, presenter, contract and web tests (see `dod` in `tasks.json`).
- [ ] Integration: one transaction, per-employee lock, history per part.
- [ ] e2e: split by a drag, Remove → all parts gone.
- [ ] `docs/findings.md` row S-8 points to T31.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e` clean.
