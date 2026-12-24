# General

Read `ARCHITECTURE.md` before any structural change (new module, package, layer, cross-module call, event, table). Update it in the same PR when the architecture changes.

## Editing files

- Change files with Edit or Write, not with `sed -i` or a python heredoc: Edit/Write go through the Biome format hook at once and show the change in review. A Stop hook formats the rest at the end of each turn, but only then.
- Working notes listed in `.claude/no-commit` never go into git; a hook refuses a `git add`/`git commit` that would take them.
- A PreToolUse hook (`.claude/hooks/check-boundaries.mjs`) lints every Write/Edit of a `.ts`/`.tsx`/`.mts` file before it lands, with the repo's Biome and only `style/noRestrictedImports` — the layer and web overrides in `biome.json`. An edit that adds a forbidden import is refused with the rule's message and what to import instead; fix the import, don't route the edit around the hook. It lets the edit through on its own errors. Tests: `pnpm test:hooks`.

## Dependencies

- Versions are pinned deliberately (TS <7 for React Router 7, Vitest 4 for the Workers vitest plugin, Effect 3). Don't bump without asking.
- If pnpm's minimum-release-age blocks a dependency, prefer an older version over adding to `minimumReleaseAgeExclude`.
- Don't add a new tool or package (e.g. dependency-cruiser) without asking.

## Boundaries

- Package direction: `apps → modules → @arv/platform → @arv/db · @arv/kernel · @arv/contracts`, plus `@arv/db → @arv/kernel` (`UnitOfWorkLive` implements the kernel port). Never import upward. No package imports from `apps/*`.
- Modules talk to each other only through the other module's facade (root export of `@arv/<module>`). Never import another module's internals, tables, repositories or `./layer`.
- A new edge between modules must be added to the `module-graph` block in `ARCHITECTURE.md` (checked by `pnpm check:modules`). Ask before adding one; never add a cycle.
- Web must never import `@arv/db`, `@arv/kernel`, `@arv/platform` or any module package; it uses `@arv/contracts/*` and `import type` from `@arv/api`.
- Put code in the module that owns the business capability. If no module owns it, ask instead of putting it in `@arv/platform` or `@arv/kernel`.
- Layer rules are enforced by Biome overrides in `biome.json`. Don't silence `noRestrictedImports`; fix the import or ask.

## Before committing

- Run `pnpm check:changed`: lint, then typecheck and the related unit tests of the changed packages and their dependents, plus the integration suites of touched modules when an adapter, route, table, migration or the api host changed (needs docker). It covers what `pnpm lint && pnpm typecheck && pnpm test` and the integration rule used to.
- Before a PR: `pnpm check:changed --branch` (add `--e2e` when the web changed). The full suite (`pnpm lint && pnpm typecheck && pnpm test`, `pnpm test:integration`) runs when asked; CI runs on PRs and pushes to `main`.
- After a UI change on the schedule: `/ui-check` screenshots every view in both themes.

## Git

- Work on feature branches and open a PR; don't commit directly to `main`.
- Commit messages follow Conventional Commits with the module or package as scope, e.g. `feat(identity): add user search`, `fix(platform): ...`, `fix(web): ...`.
