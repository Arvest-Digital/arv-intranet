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
status: "review"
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

- [x] Domain tests (see `dod` in `tasks.json`).
- [x] Application tests: history entries, previews.
- [x] Integration: join in one transaction under the per-employee lock; old split data joins on the next save.
- [x] e2e: a drag that splits an allocation and a drag back that joins it.
- [ ] `docs/findings.md` row S-6 points to T30.
- [x] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean.

(The `docs/findings.md` row is left to the lead: this task may not edit it.)

## As built

**Lineage: option (a).** `scheduling.allocations.split_root uuid` (nullable, no FK), migration `0010_scheduling_split_root` (drizzle-generated, also adds `allocation_history.joined_into uuid`). It is set once, when a split inserts a part (`root = parent.splitRoot ?? parent.id`, so a part of a part keeps the first original), and never updated. `0011_scheduling_split_root_backfill` (custom) follows `allocation_history.split_of` recursively to the first allocation that was not split off and writes it to parts with no root; re-runnable. `WorkAllocation.splitRoot` (`Schema.optionalWith(…, default null)`) carries it through the domain; `HistoryEntry.joinedInto` likewise.

**Rule: in `domain/reflow.ts`, last step of every `reflow`** (`joinNeighbours`), so create, change (move, resize), remove, event recalculation, leave saves and the import all join, and gesture tables and the layout preview, which run the same commands, show it. Walk of the sorted queue: neighbours (consecutive entries) with the same root (`splitRoot ?? id`) and neither a fixed block (closed project) merge; the earlier keeps id, start, project and title and takes the later one's estimate laid out from its own end (`layAround`, so a free gap between them, e.g. the slot X left, is filled: «laid out from A1's start»); the later is removed. Repeated along the walk, so it is transitive. Non-working time between them (night, weekend, leave, holidays) is just skipped by the layout. History: kept part `joined` (before/after terms, the estimate grows); the later part `removed` with `joinedInto` = the kept part; a part the same save created and then joined is never inserted (its sibling is `removed` into it). A kept part that is new in this save stays `created` via split, with the summed estimate.

- **Past (D-08, D-09).** Under `recalculate` (events) a part with any piece before the floor is never joined away, and the kept part grows from `max(its end, floor)`: events never rewrite the past. On a manual save, a join counts as touching the past only where the time the parts covered before today changes (contiguous past parts join silently; a past gap being filled asks for `confirmPast`, like any past change).
- **The edited allocation joined away.** When a save makes the operation's own allocation the later part (a part dragged right behind its sibling), its write is the removal. `changeAllocation` then answers the kept part as `allocation` (`keptIdOf`), the layout preview previews the kept part, and a gesture step keeps the aimed start/end (the web sends that start on drop) with `estimateMinutes: null`, the kept part growing in `shifted`.

**Transaction and lock.** Nothing new: the join is part of the command's `QueueUpdate`, stored by `storeWrites` inside the save's `UnitOfWork` after `lockEmployee` (events: `lockEmployees`). The integration test runs a joining save concurrently with another save of the same person and checks no estimate is lost.

**Contract (not additive for a strict client; api and web ship together).** `ChangeKind` and `AllocationMoveKind` gain `joined`; `AllocationHistoryEntry` gains required `joinedInto: uuid | null`. Delta in this feature's `contracts/openapi.yaml`; the base `resource-scheduling/contracts/openapi.yaml` bumped to 0.5.0 with a changelog line, since 0.2.0 folded this feature in. Web: history badge «Joined» on both entries; notes «Joined with the next part of the same split after {name}'s change» (kept) and «Joined into the part of {project · title} before it, after {name}'s change» (removed via join). The gesture preview already lists `after: null` moves as «removed».

**Docs.** `ARCHITECTURE.md` (scheduling row), `resource-scheduling/data-model.md` (`split_root`, `split_of`, `joined_into`), `release.md` (section T30: the two migrations).

**Tests.** Domain `modules/scheduling/src/domain/join-split-parts.test.ts` (18: lineage; X moved away / after A2 / removed; double split transitive and three old neighbours on one save; lunch gap, day end, weekend, leave; never-split twins and parts of different splits stay apart; a part moved by hand next to its sibling, the original moved next to its part; a new part joining a stored one; fixed block between; past gap asks to confirm; events keep the past). Application `modules/scheduling/src/application/join-split-parts.test.ts` (7: stored history, history reads, own part joined away, gesture table both ways, form preview both ways). Presenter (move kind `joined`), contracts (`joinedInto` required, uuid), web history panel. Integration `apps/api/test/integration/scheduling/join-split-parts.test.ts` (4, incl. the backfill on data split without lineage, through a part of a part). e2e in `effort-allocations.spec.ts`: drag Beta into Alpha (split), drag it back (join previewed, saved, «Joined» in history).

**Left as is / for the owner.**
1. Trims (project close, employment end) do not run the join: a trim can remove the allocation between two parts; they then join on the person's next save.
2. A kept part that was also the edited allocation records `joined`, not `changed` (one entry per allocation per save); the before/after shows the user's change too.
3. Lineage removed by the 12-month history purge before the backfill runs cannot be recovered: those old parts never join.

**Checks (2026-12-09).** `pnpm lint` clean; `pnpm typecheck` clean; `pnpm test` (scheduling 819, contracts 276, web 723, the rest unchanged) green; `pnpm test:integration` 1298 passed (42 files); `pnpm test:e2e` 61 passed.
