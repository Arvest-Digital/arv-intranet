# Release runbook

A release is one pull request that raises `version` in the root `package.json`. Merging it is the one human gate: `.github/workflows/release.yml` sees a version with no `vX.Y.Z` tag yet, runs `deploy.yml` (the whole CI on that commit, then migrate Neon, deploy the api, deploy the web, smoke-check sign-in), and only after a green deploy tags the commit and publishes a GitHub Release with the version's `CHANGELOG.md` section. A merge that does not raise the version releases nothing.

The order is the one in the [identity runbook](identity.md#deploy-checklist): migrate, api, web. Claude prepares the release PR; it never merges, tags or pushes on its own.

## Contents

- [One-time setup](#one-time-setup)
- [Release](#release)
- [Redeploy or release by hand](#redeploy-or-release-by-hand)
- [What the workflows check](#what-the-workflows-check)
- [When it fails](#when-it-fails)

## One-time setup

1. **Cloudflare API token.** Dashboard → Account API tokens → Create Token → template **Edit Cloudflare Workers**, scoped to the one account that runs `arv-api` and `arv-web`.
2. **GitHub environment `production`** (Settings → Environments). Put the secrets and the variable there, not in the repository, so only the deploy job sees them:

   | Name | Kind | Value |
   |---|---|---|
   | `CLOUDFLARE_API_TOKEN` | secret | the token from step 1 |
   | `CLOUDFLARE_ACCOUNT_ID` | secret | the account id |
   | `NEON_DATABASE_URL` | secret | Neon's **direct** (non-pooled) URL, never the Hyperdrive one |
   | `PRODUCTION_URL` | variable | the web origin, no trailing slash, e.g. `https://arv-web.<subdomain>.workers.dev`; empty skips the smoke check |

   ```sh
   gh secret set CLOUDFLARE_API_TOKEN --env production
   gh secret set CLOUDFLARE_ACCOUNT_ID --env production
   gh secret set NEON_DATABASE_URL --env production
   gh variable set PRODUCTION_URL --env production --body "https://…"
   ```

3. **Optional second gate:** add required reviewers to the `production` environment. The deploy job then waits for an approval after CI is green.
4. **Worker secrets and vars stay where they are.** Google client secrets are Worker secrets and survive a deploy. `FIRST_ADMIN_EMAIL` is reset to empty by every deploy, so the very first deploy of a new environment, before any admin exists, still goes by hand with `--var` ([identity runbook](identity.md#deploy-checklist)).

## Release

1. Run `/release` in Claude Code. It does this step for you: `pnpm release:next` computes the version from the Conventional Commits since the last tag (breaking → MAJOR, MINOR while 0.x; any `feat` → MINOR; else PATCH), and the skill, on a branch `chore/release-vX.Y.Z`, raises `version` in the root `package.json`, moves `[Unreleased]` in `CHANGELOG.md` to `## [X.Y.Z] - <date>` with curated entries, updates the compare links, adds the employee-facing part to `docs/release-notes.md` and commits `chore(release): X.Y.Z`. By hand it is the same edits; `pnpm release:next` prints the version and the commits grouped by section.
2. In the PR's `## Release` section, list what the workflow does not do: steps of a feature runbook (for example [scheduling-release.md](scheduling-release.md)) such as backfills, data fixes or project members, and whether they go before or after the merge.
3. Review and merge the PR. That starts **Release** on `main`; watch it with `gh run watch` or the Actions tab.
4. When it is green, the GitHub Release `vX.Y.Z` exists. Do the checks under [After the deploy](identity.md#after-the-deploy) and the feature runbook's smoke check.

## Redeploy or release by hand

A `vX.Y.Z` tag pushed by a person runs `deploy.yml` on its own (no GitHub Release is made): to redeploy a released version, or to release when the workflow on `main` can't be used. The tag must equal the `package.json` version of that commit.

```sh
git switch main && git pull
git tag -a v0.2.0 -m "v0.2.0"
git push origin v0.2.0
```

Tags created by `release.yml` use the workflow's token, which by GitHub's rule starts no other workflow, so a release never deploys twice.

## What the workflows check

- `release.yml`: the version has no tag yet and `CHANGELOG.md` has a `## [X.Y.Z]` section; otherwise it fails before deploying.
- `deploy.yml`: the commit is on `main` and its `package.json` version equals the release; the whole CI (`ci.yml`: lint, typecheck, unit, integration, e2e, agents lint) passes on it; `pnpm db:status` after `pnpm db:migrate` shows nothing pending, changed or skipped; `$PRODUCTION_URL/sign-in` answers 200 within a minute of the web deploy.
- One deploy and one release run at a time; a second one waits, it does not cancel the first.

## When it fails

- **Before `Migrate Neon`:** nothing changed in production and no tag exists. Fix on a branch and merge; the next merge on `main` with the same version releases it.
- **Re-running an old Release run** («Re-run failed jobs») reuses its first `detect` result. If that version has been tagged since on another commit, `deploy.yml` stops before `Migrate Neon` (`v… is already released at …`). Don't re-run it: raise the version in a new PR.
- **At `Migrate Neon`:** use the `db-migration-recovery` skill. There is no schema rollback; fix forward with a new migration.
- **At `Deploy api` or `Deploy web`:** the database is already migrated. Migrations are additive, so the old Workers keep running. Re-run the failed jobs from the Actions tab once the cause is fixed, or deploy by hand in the same order.
- **At `Smoke check`:** the new Workers are live, no tag yet. Open the site; if sign-in is broken, roll back with `wrangler rollback` in `apps/web` and `apps/api` (web first), then investigate.
- **At `Tag and publish`:** production is deployed. Re-run the job; never move a tag that was pushed.
