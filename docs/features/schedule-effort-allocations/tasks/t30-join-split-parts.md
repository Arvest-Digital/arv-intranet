---
id: T30
title: "Join split parts back when they become neighbours in the chain again (D-20, AC-23; finding S-6)"
layer: "domain"
deps: ["T29"]
acs: ["AC-03", "AC-23"]
files_hint: ["modules/scheduling/src/domain/effort-allocation.ts", "modules/scheduling/src/domain/reflow.ts", "modules/scheduling/src/domain/gesture-outcomes.ts", "modules/scheduling/src/application/allocations/events.ts", "modules/scheduling/src/application/history.ts", "modules/scheduling/src/infrastructure/schema.ts", "modules/scheduling/src/infrastructure/drizzle-history-repository.ts", "packages/contracts/src/scheduling/", "apps/web/app/features/scheduling/components/history-panel.tsx", "docs/features/schedule-effort-allocations/contracts/openapi.yaml", "e2e/tests/scheduling/effort-allocations.spec.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S4"
status: "todo"
---

# T30 — Join split parts back when they become neighbours in the chain again (D-20, AC-23; finding S-6)

> layer `domain` · estimate L · after T29 · ACs AC-03, AC-23 · decision D-20 · finding S-6

## Why

Owner finding S-6 ([findings](../../../findings.md)), reproduced on 2026-12-09 from the local history of «qsdasdsa», Mon 14 Dec 2026:

1. 18:48 «еуые» (Dev Project, 165 min) is created.
2. 18:50 «Test» (asdsa) is moved inside it: «еуые» splits (D-06), a 45-min part is created (`split_of` = the original). «Test» is then dragged out and back; the parts never join.
3. 18:54 «Test» is moved inside «еуые» again: another split, a 30-min part.
4. 18:56 «53цй…» is created inside «Test»: «Test» splits 15 + 105 min.

Result: the 30- and 45-min parts of «еуые» are neighbours (12:45–14:00) but stay two allocations. The BRIEF had only the split (D-06, AC-03), no way back. Owner ruling 2026-12-09: D-20 / AC-23.

## What

- **Lineage.** A part needs to know the original it was split from. Today only history carries it (`allocation_history.split_of`). Options: (a) a nullable `split_root` column on `scheduling.allocations` (drizzle-generated migration), set on split, backfilled from history by a custom migration that follows `split_of` to the root; (b) read lineage from history in the use case. Prefer (a): the domain then sees lineage on the allocation itself and the rule stays in `domain/`. Pick in an ADR note if (a) is rejected.
- **Rule (domain).** After every chain change (create, change, move, remove, reflow), walk the person's chain: two neighbours with the same `split_root` (or one is the other's root) join. The earlier part stays, takes the sum of the estimates, keeps its start, project and title; the later one is removed. Repeat until no pair is left (a double split joins transitively). Neighbours = consecutive in the chain, whatever lies between them in time (lunch, day end, non-working days, leave).
- **History.** New change kind `joined` on the kept part (before/after estimate); the later part gets `removed` with a «via join» marker (like `created` via split). Contract delta: the history kind enum in `packages/contracts/src/scheduling/` and this feature's `contracts/openapi.yaml`; the history panel shows «Joined».
- **Previews.** Layout preview and gesture outcomes show the join (the later part disappears, the kept one grows), so the user sees it before dropping.
- **Old data.** No data migration of allocations: the next save in the person's chain joins old neighbouring parts (lineage from the backfill).

## Definition of Done

- [ ] Domain tests (see `dod` in `tasks.json`).
- [ ] Application tests: history entries, previews.
- [ ] Integration: join in one transaction under the per-employee lock; old split data joins on the next save.
- [ ] e2e: a drag that splits an allocation and a drag back that joins it.
- [ ] `docs/findings.md` row S-6 points to T30.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean.
