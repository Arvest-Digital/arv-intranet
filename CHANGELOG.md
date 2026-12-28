# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

User-facing notes for each release are in [docs/release-notes.md](docs/release-notes.md).

## [Unreleased]

### Changed

- `AGENTS.md` is the one instruction file for every coding agent and reviewer; `CLAUDE.md`
  imports it (`@AGENTS.md`), so Claude Code, Codex and Copilot read the same rules.

## [0.1.1] - 2026-12-28

No change for employees: the way releases are built, checked and shipped.

### Added

- Release by merge: a merge on `main` that raises the `package.json` version deploys production
  (CI, Neon migrations, api, then web, smoke check), then tags it and publishes a GitHub Release
  from `CHANGELOG.md`; a pushed `vX.Y.Z` tag redeploys by hand.
- `AGENTS.md` review guidelines (P0/P1/P2) shared by every review tool.
- CI fixer: when CI fails on a pull request, headless Claude proposes a draft fix into that
  branch, behind a log check before the model, a fixed tool list and a patch check after it,
  with regression tests of the guards in CI.

### Fixed

- Re-running an old Release run no longer deploys `main` under a version that was tagged since
  on another commit; the deploy stops before the migrations.

## [0.1.0] - 2026-12-24

First release. A modular monolith on Cloudflare Workers (`@arv/web` SSR → `@arv/api` →
Postgres) with three business areas: identity, scheduling and org/projects.

### Added

#### Infra and tooling

- Modular monolith skeleton: `apps/api` host, `apps/web`, hexagonal `modules/*`,
  shared `kernel`, `platform`, `db`, `contracts`, `migrations` packages, module graph
  check in lint, `modules/_template` and `pnpm new:module` (#1).
- Tailwind and shadcn/ui in the web app, design system and theme.
- Unit of work with the open transaction in a `CurrentTx` FiberRef that `query()` joins;
  contract errors `Unauthenticated`, `Forbidden`, `Refused`, `Invalid`,
  `ConfirmationRequired`, detailed `Conflict` and `ValidationError`;
  `runEffectNoContent` for 204 answers (#4, #5, #6).
- Structured request log in the api (#9).
- Claude Code tooling: `pnpm check:changed` (lint, typecheck and related tests of what
  changed, integration suites only when an adapter, route, table, migration or the host
  changed), `pnpm --filter @arv/e2e ui:check` screenshots, format and no-commit hooks,
  project skills and `implementer` / `reviewer` subagents (#11).
- Demo deploy on `workers.dev` with Neon behind Hyperdrive (#12).

#### Identity

- Sign-in with company Google (OIDC on `oauth4webapi`, PKCE) and server-side sessions
  of 7 days; routes `sign-in/begin`, `sign-in/complete`, `me`, `sign-out` (#4, #5).
- Access list, admin-composed access roles, a pre-selected role and the permission
  catalog; first-admin and last-admin rules (#5).
- Actor with its permissions resolved on every api request, no cache, and one
  `requirePermission` check (#5).
- Web: root gate on every page, sign-in, refused, not-set-up and access-removed screens,
  access list and access role pages (#5).
- `ALLOW_UNMANAGED_GOOGLE_ACCOUNTS` flag that skips the Google `hd` check on a deployed
  Worker for a company domain not on Google Workspace (#12).
- Planning docs: PRD, SAD, ADRs, data model, contract, tasks (#3).

#### Org and projects

- `@arv/org`: employee records (contract hours, working days, employment period, team,
  login link), teams, company-wide public holidays (#6).
- `@arv/projects`: projects, closing with a preview that trims later allocations (#6).
- Working day start on employee records; working window = start + capacity + lunch
  hour (#9).
- Project membership (#9).

#### Scheduling

- Team Availability Board: weekly hours against capacity with free / partly booked /
  overbooked cells, «who's free» list, leave booked as a project with private reasons,
  12-month allocation history with a monthly purge cron, one-time spreadsheet import
  (preview, then all or nothing), My schedule, People / Teams, Projects, Holidays pages;
  overbooking asks for confirmation (#6).
- Daily view: day columns over 1–4 weeks, per-day overbooking, drag / stretch / keyboard
  gestures, one-day timeline with times of day (#8, #9).
- Effort allocations laid out over days, split and reflow, history (#9).
- Employees edit their own work on My schedule (#9).
- Overtime: booking by the clock, the queue lays by-clock work out, «Overtime» state
  (#10).
- Planner-tracker: one booking across days and midnight, anchors and followers, one
  00:00–24:00 day scale, «now» line with quick actions, logged time (timer and spans,
  `time_entries`), asks before booking outside working time, «Day» by project (#10).
- Remove a split allocation as a whole; split parts join back (#10).
- Search people or projects in the name column, booked hours per project, toasts,
  sticky shadows and scroll areas, dark theme on Jira's dark palette (#10).
- Planning docs for the daily view (#2, #8), merged into one `docs/features/scheduling/`
  tree (#10).

### Changed

- Navigation split into sections (Schedule; Access & users) with a section switcher and
  collapsible side panel; schedule pages under `/schedule/*` (#6).
- A project filter narrows each person's rows to that project and keeps everyone with
  their whole figures (planner-tracker D-15) (#10).
- Scheduling contract at 0.20.0; web and api ship together (#10).

### Deprecated

- `dayPart` on allocation moves (contract 0.11.0) and `has_logged_time` (contract
  0.18.0) (#10).

### Fixed

- Project close, employment-record change or holiday on a booking with logged time no
  longer fails with a 500; logged time moves to the part that stays (#10).
- Pages without a date open on today in the company time zone, not the Worker's UTC
  date; `arv-web` declares `COMPANY_TIME_ZONE` (#10).
- The «Day» rail counts all of a person's work under a project filter (#10).
- Shell and filter findings from the owner reviews (identity T30, schedule T35/T36,
  projects filter contrast T13) (#10).

### Security

- Session token in a server-only cookie, Bearer forwarding to the api, `returnTo` and
  Origin checks on sign-in (#5).
- Access is re-checked on every request, so a revoked session or removed user loses
  access at once (#5).
- Leave reasons are redacted for viewers without the permission; redaction matrix
  covered by integration tests (#6, #10).
- `ALLOW_UNMANAGED_GOOGLE_ACCOUNTS` loosens the sign-in check (email verification,
  company domain and access list still apply); remove it once the domain is on Google
  Workspace or Cloud Identity (#12).

[Unreleased]: https://github.com/Arvest-Digital/arv-intranet/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/Arvest-Digital/arv-intranet/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Arvest-Digital/arv-intranet/releases/tag/v0.1.0
