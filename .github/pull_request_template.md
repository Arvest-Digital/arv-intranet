<!--
Title: a Conventional Commit for the whole branch — `type(scope): …`, scope = the main module
(`identity`, `scheduling`, `org`, `projects`, `web`, `api`, `db`, `migrations`, `contracts`, …), under ~90 characters.
Open as a draft until checks are green. Merge is a human decision.
-->

## Summary

<!-- One sentence on what the branch brings. -->

| Area | What changed | Rules |
|---|---|---|
| <!-- module / layer --> | <!-- what and why --> | <!-- decision id, AC, ADR or doc that holds the rule; — if none --> |

Closes #<!-- issue number, or delete the line -->

## Release

<!-- Only if needed: migrations (numbers), new vars or secrets per Worker, contract version, deploy order, runbook link. Otherwise delete the section. -->

## Test plan

<!-- [x] only for what ran green, with numbers. [ ] for what did not run, with the reason. -->

- [ ] `pnpm check:changed --branch`
- [ ] `pnpm check:changed --branch --e2e` (web changed)
- [ ] `/ui-check` screenshots (schedule UI changed)
- [ ] Review: `/code-review` + `/security-review` findings handled (`docs/features/<slug>/_review/`)

## Not in this PR

<!-- Open items someone might expect here, with links to the backlog. -->
