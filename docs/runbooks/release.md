# Release runbook — deploy by tag

Production deploys when a person pushes a version tag (`vX.Y.Z`) on a commit of `main`. `.github/workflows/deploy.yml` then runs the whole CI on that commit and, only if it is green, migrates Neon, deploys the api, deploys the web and checks the sign-in page. The order is the one in the [identity runbook](identity.md#deploy-checklist): migrate, api, web.

Claude never tags or pushes (`git push` is denied); the tag is the human decision.

## Contents

- [One-time setup](#one-time-setup)
- [Release](#release)
- [What the workflow checks](#what-the-workflow-checks)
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

1. On a branch: bump `version` in the root `package.json`, move `[Unreleased]` in `CHANGELOG.md` under the new version, add `docs/release-notes.md`. Merge the PR.
2. Read the PR's `## Release` section and any feature runbook it links (for example [scheduling-release.md](scheduling-release.md)). Steps the workflow does not do (backfills, data fixes, project members) are still done by hand, before or after the tag as that runbook says.
3. Tag the merge commit on `main` and push the tag:

   ```sh
   git switch main && git pull
   git tag -a v0.2.0 -m "v0.2.0"
   git push origin v0.2.0
   ```

4. Watch the run: `gh run watch` or the Actions tab, workflow **Deploy**.
5. Do the checks under [After the deploy](identity.md#after-the-deploy) and the feature runbook's smoke check.

## What the workflow checks

- The tagged commit is on `main`, and the tag equals `v` + the root `package.json` version.
- The whole CI (`ci.yml`: lint, typecheck, unit, integration, e2e, agents lint) passes on that commit. A red CI deploys nothing.
- `pnpm db:status` after `pnpm db:migrate` shows nothing pending, changed or skipped.
- `$PRODUCTION_URL/sign-in` answers 200 within a minute of the web deploy.
- One deploy runs at a time; a second tag waits, it does not cancel the first.

## When it fails

- **Before `Migrate Neon`:** nothing changed in production. Fix on a branch, merge, bump the version and tag again; never move a tag that was pushed.
- **At `Migrate Neon`:** use the `db-migration-recovery` skill. There is no schema rollback; fix forward with a new migration.
- **At `Deploy api` or `Deploy web`:** the database is already migrated. Migrations are additive, so the old Workers keep running. Re-run the failed job from the Actions tab once the cause is fixed, or deploy by hand in the same order.
- **At `Smoke check`:** the new Workers are live. Open the site; if sign-in is broken, roll back with `wrangler rollback` in `apps/web` and `apps/api` (web first), then investigate.
