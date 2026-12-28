# Docs

What lives where. **The code is the source of truth**: when a doc and the code disagree, the code wins and the doc gets fixed.

| Path | What |
|---|---|
| [`features/scheduling/`](features/scheduling/README.md) | Scheduling (planner and tracker): rules, views, access, org and projects, import and history, NFRs, decisions, data model, ADRs, the API contract |
| [`features/identity/`](features/identity/README.md) | Sign-in, sessions, access list, access roles, permissions: overview, data model, ADRs, the API contract |
| [`adr/`](adr/) | Repo-wide architecture decisions |
| [`runbooks/`](runbooks/) | Deploy and release steps: [release](runbooks/release.md), [identity](runbooks/identity.md), [scheduling release](runbooks/scheduling-release.md) |
| [`worktrees.md`](worktrees.md) | Running git worktrees side by side: own ports and databases (`pnpm worktree:setup`) |
| [`ci-fixer.md`](ci-fixer.md) | Headless Claude that proposes a draft fix when a PR's CI fails, and the layers that keep it safe |
| [`findings.md`](findings.md) | Open owner findings (UI notes, bugs) |
| [`blockers.md`](blockers.md) | Decisions the owner still has to make |

Repo-level docs outside this folder: [`ARCHITECTURE.md`](../ARCHITECTURE.md) (structure and why), [`CONTEXT.md`](../CONTEXT.md) (domain glossary), [`TODO.md`](../TODO.md) (technical debt).

## History

Until 2026-12-21 scheduling was documented per stage, one folder each: `resource-scheduling`, `schedule-daily-view`, `schedule-effort-allocations`, `own-schedule-editing`, `working-day-lunch`, `overtime`, `planner-tracker`, plus `part-day-leave` (an idea). They held PRDs, SADs, briefs, task cards, trackers, delta contracts and draft SQL. The live content was merged into `features/scheduling/`, and the rest was deleted. The full old set is in git:

```sh
git show ec0d17c:docs/features/planner-tracker/BRIEF.md
git ls-tree -r --name-only ec0d17c docs/features
```

Code comments cite decisions, acceptance criteria and tasks of those stages (`planner-tracker D-11`, `AC-23`, `T30`). [`features/scheduling/decisions.md`](features/scheduling/decisions.md) explains how to resolve them.

## Writing docs

- Describe what the system does now. History goes to git and to the decision registry, not into prose.
- One fact, one home. Link instead of repeating.
- English. Decision IDs keep their stage prefix (`PT D-12`, `SEA AC-23`, `RS ADR-0007`).
- A new feature built with the SDLC pipeline gets `features/<slug>/`. Once it ships, fold its live content into the feature folder it extends.
