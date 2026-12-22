# Architecture

arv-intranet is a **modular monolith with hexagonal modules** on Cloudflare Workers. There are two deployables: the public web Worker and the private api Worker. The api is split into business modules. Each module keeps its domain at the centre and reaches HTTP, Postgres and other modules only through ports.

This file explains why the code is shaped the way it is. Repo-wide decisions are recorded in [`docs/adr/`](docs/adr/), feature decisions in `docs/features/<f>/adr/` (index: [`docs/README.md`](docs/README.md)).

## Contents

- [Runtime topology](#runtime-topology)
- [Principles](#principles)
- [Package map](#package-map)
- [Module catalog](#module-catalog)
- [Module anatomy](#module-anatomy)
- [Data](#data)
- [Cross-module communication](#cross-module-communication)
- [Authentication and permissions](#authentication-and-permissions)
- [Errors](#errors)
- [Web](#web)
- [Testing](#testing)
- [Cloudflare constraints](#cloudflare-constraints)
- [How-to](#how-to)
- [Decisions](#decisions)

## Runtime topology

```mermaid
flowchart LR
  browser([Browser]) --> web
  subgraph cf["Cloudflare"]
    web["@arv/web Worker<br/>React Router 7 SSR<br/>features/*"]
    subgraph api["@arv/api Worker · host"]
      host["middleware<br/>requestLog → one JSON line<br/>authenticate → actor<br/>provideAppLayer"]
      mods["modules<br/>identity · org · projects · scheduling"]
      host --> mods
    end
    hd[("Hyperdrive")]
  end
  pg[("Postgres 18<br/>one schema per module")]
  web -- "service binding API" --> api
  mods --> hd --> pg
```

**Request log.** The api's `requestLog` middleware (`apps/api/src/middleware/request-log.ts`, registered right after `requestId`) writes one structured JSON line per request, `{"route":"GET /scheduling/day-view","status":200,"ms":42}`: the method plus the Hono route pattern of the route that answered (`routePath` from `hono/route`, read after `next()`), the response status and the duration in whole ms. It never carries the raw path, query string or personal data (names, dates, leave types); a request answered by a middleware (401) or by `notFound` logs that middleware's pattern. Workers Observability computes p95 per `route` from it ([schedule-daily-view SAD §7](docs/features/scheduling/nfr.md)). It replaces `hono/logger`; defects are still logged with their `Cause` by `runEffect`.

The api has no public URL; only web can call it. It has two entry points: `fetch`, and `scheduled` for its Cron Triggers (`triggers.crons` in `wrangler.jsonc`). Today the one cron, `0 3 1 * *`, runs scheduling's monthly allocation-history purge through the `SchedulingApi` facade, with a Layer built by `makeScheduledLayer` (no request, no actor). The outbox relay joins `scheduled`, and a `queue` entry point (event consumers) is added, together with the first asynchronous use case (see [Cross-module communication](#cross-module-communication)). All entry points go through the same composition root.

## Principles

- **Organise by business capability, not by technical layer.** Code that changes together lives in `modules/<name>`.
- **Dependencies point inward.** Domain ← application ← adapters. The domain knows nothing about Hono, Drizzle or Postgres.
- **Boundaries are enforced, not just agreed.** Each module is a pnpm package; undeclared imports don't resolve. Biome forbids imports that cross a layer, and `pnpm check:modules` checks the module graph below.
- **The package graph is acyclic.** `apps → modules → platform → db · kernel · contracts` (`db → kernel` too: it implements the kernel's `UnitOfWork` port). Nothing imports upward, and nothing imports `apps/*`.
- **One deployable, many seams.** Module facades are plain Effect services, so a module can later move into its own Worker behind a service binding without changing its callers.
- **Effect is the dependency-injection mechanism.** Ports are `Context.Tag`s, adapters are `Layer`s, and use cases are plain Effect functions whose requirements show up in their types.

## Package map

```
arv-intranet/
├── apps/
│   ├── api/                       @arv/api: host Worker. No business logic.
│   │   ├── src/index.ts           entry point; mounts module routers; exports route types
│   │   ├── src/composition.ts     builds the app Layer from module Layers
│   │   ├── src/middleware/        requestLog → log line; authenticate → actor; provideAppLayer → Hono context
│   │   └── test/integration/<m>/  workerd + arv_test, one folder per module
│   └── web/                       @arv/web: React Router 7
│       └── app/features/<m>/      routes, components, <m>.server.ts gateway
├── modules/
│   ├── identity/                  @arv/identity: sign-in, sessions, access list, access roles;
│   │                                resolves the actor of a request
│   ├── org/                       @arv/org: employee records, teams, public holidays
│   ├── projects/                  @arv/projects: projects, open/closed state
│   ├── scheduling/                @arv/scheduling: allocations, capacity, board, history, import
│   └── _template/                 copied by `pnpm new:module <name>` (not a workspace package)
├── packages/
│   ├── kernel/                    @arv/kernel: shared branded IDs (UserId, EmployeeId, ProjectId),
│   │                                Actor + CurrentActor, Permission + requirePermission,
│   │                                Today (company date and now over Clock), DomainEvent,
│   │                                UnitOfWork + DomainEvents ports. effect only.
│   ├── contracts/                 @arv/contracts: wire DTOs. /shared, /identity, … effect only.
│   ├── db/                        @arv/db: Database, query, DbError, UnitOfWorkLive, /testing, /migrate. No tables.
│   ├── platform/                  @arv/platform: /http (runEffect, validate, toHttpError)
│   ├── migrations/                @arv/migrations: leaf. drizzle.config, drizzle/ SQL, db:* scripts
│   └── tsconfig/
├── e2e/
├── scripts/                       new-module.mts, check-module-graph.mts
└── docs/
    ├── README.md                  docs index
    ├── adr/                       repo-wide decisions
    ├── features/<f>/              feature docs, data model, feature ADRs, contract (identity, scheduling)
    ├── runbooks/                  deploy checklists, release notes, recovery steps
    └── findings.md, blockers.md   owner findings, open owner decisions
```

```mermaid
flowchart TB
  web["apps/web"] -. "import type" .-> api["apps/api · host"]
  web --> contracts
  api --> mods["modules/*"]
  api --> platform
  mods --> platform["@arv/platform"]
  mods --> kernel
  mods --> contracts["@arv/contracts"]
  mods --> db
  platform --> contracts
  platform --> kernel
  db --> kernel
  migrations["@arv/migrations · leaf"] -. "reads schema.ts files by path" .-> mods
  db["@arv/db"]
  kernel["@arv/kernel"]
```

Every arrow points toward packages that change less often. `@arv/migrations` is a leaf: drizzle-kit loads `modules/*/src/infrastructure/schema.ts` by path, so no package depends on it and the tables never flow back into `@arv/db`.

## Module catalog

| Module | Purpose | Postgres schema | May call | Events published |
|---|---|---|---|---|
| `identity` | Google sign-in, sessions, the access list, access roles and the `identity:manage-access` permission. Resolves the actor (and its permissions) of each request. | `identity` | none (foundation) | none yet |
| `org` | Employee records (contract hours, working days, working-day start, employment period, team, login link), teams and the company-wide public-holiday list. Defines the `ScheduleReflowHook` port (holiday and terms changes reflow scheduled work, schedule-effort-allocations T09), implemented by scheduling and wired in the host ([resource-scheduling ADR-0003](docs/features/scheduling/adr/rs-0003-split-into-org-projects-scheduling-modules.md), [ADR-0007](docs/features/scheduling/adr/rs-0007-invert-capacity-and-close-checks-through-host-wired-ports.md)). Since working-day-lunch (T02, [ADR-0001](docs/features/scheduling/adr/wdl-0001-widen-the-working-window-by-one-hour-capacity-unchanged.md)) org owns the working window, start + daily capacity + `WORKING_DAY_RESERVE_MINUTES` (60, in `domain/employee-record.ts`): `workingDayEndMinute` is the window end (not cut at 24:00), the midnight check counts the reserve hour on new or changed hours, and `OrgApi.ResourceTerms` carries `reserveMinutes`. Org also serves the **employee directory** (`GET /org/employee-directory`: every record as id, name and team, nothing to redact) to holders of manage-employee-records, manage-projects or edit-allocations, for the project members dialog (own-schedule-editing open question 8, ruling (a), T07); the two foreign keys are spelled out like `listTeams`' readers (TODO.md). | `org` | identity | none |
| `projects` | Projects of every type (client, internal, bench, training, leave), open/closed state and close dates, name uniqueness. Defines the `ProjectClosingHook` port, implemented by scheduling and wired in the host. Project membership (own-schedule-editing T02–T04, [ADR-0002](docs/features/scheduling/adr/ose-0002-record-project-membership-in-the-projects-module.md)) in `projects.project_members` (`project_id`, `employee_id`, `added_at`, `added_by`): manage-projects holders add and remove members (`/projects/{id}/members*`; edit-allocations holders may list them read-only), and the facade answers `ProjectsApi.isMember(projectId, employeeId)` and `listMemberProjects(employeeId)` (by name). A member is a plain `EmployeeId`, not checked against org; the members routes and `listProjects` (`memberIds`, T12) carry ids only, and the web names them from org's employee directory (open question 8, ruled (a), T07). | `projects` | none | none |
| `scheduling` | Allocations booked by start + estimate + optional title, laid out over the person's working time, or by the clock on their start day (`allocations.by_clock`, [overtime D-01](docs/features/scheduling/decisions.md)), and stored as per-day segments; a per-person queue with ripple, split and event reflow, and split parts joined back when they become neighbours again (lineage in `allocations.split_root`, [SEA D-20, PT D-13](docs/features/scheduling/decisions.md), T30); leave as whole-day ranges ([schedule-effort-allocations ADR-0001](docs/features/scheduling/adr/sea-0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md)). Capacity, availability, per-day and per-week load figures, the board, day view, timeline and free list as person → project rows, the gesture outcome table, allocation history and its retention, the one-time planning import; logged time kept apart from the plan (`time_entries`: spans and a running timer per work allocation, [planner-tracker D-09](docs/features/scheduling/decisions.md)). Implements org's and projects' ports. Reads user names from identity for «last changed by». | `scheduling` | identity, org, projects | none |

**Scheduling reads.** The weekly board (`GET /scheduling/board`), the free list and the own schedule (`GET /scheduling/my-schedule`) are joined by dedicated reads beside them, not by a zoom parameter on the board ([schedule-daily-view ADR-0005](docs/features/scheduling/adr/sdv-0005-serve-day-view-and-timeline-through-dedicated-reads.md)):

| Read | Route | Who | What |
|---|---|---|---|
| Day view | `GET /scheduling/day-view?from&weeks&teamId&projectId` | view-whole-board or edit-allocations | 1–4 ISO weeks; per person a cell per day (figures, state, away), the board's week figures, project rows of allocation bars and a leave row |
| Own day view | `GET /scheduling/my-schedule/day-view?from&weeks` | any linked login | the same row for the viewer, own leave type shown |
| Timeline | `GET /scheduling/timeline?date&teamId&projectId` | view-whole-board or edit-allocations | one day per person: the day's figures, working hours (the window: working-day start + daily capacity + the reserve hour, cut at 24:00), free time, project rows of allocation bars and a leave row |
| Own timeline | `GET /scheduling/my-schedule/timeline?date` | any linked login | the same row for the viewer |

Since schedule-effort-allocations T12 the weekly board, the own schedule and these four answer **person rows** (`…ByPerson` schemas in `@arv/contracts/scheduling`): per person the summary figures, `projects[]` (one row per project with allocations in the window, bars with start, end, estimate, title, per-piece needs attention) and `leave[]`. Figures compute on read from `scheduling/domain` (`daily-figures.ts`, `working-hours.ts`) over the stored segments (the layout) and `OrgApi` employment terms; the working-day start reaches scheduling only through those terms. The presenters (`http/presenter.ts`, `http/day-view-presenter.ts`) apply the visibility policy before any DTO is built: leave becomes «away», and for a viewer who may not see the employment end a bar's span, estimate and pieces stop at it. Every read is in the QG-2 redaction matrix (`apps/api/test/integration/redaction/matrix.test.ts`). The gesture-outcome read (`GET /scheduling/allocations/{id}/gesture-outcomes`) serves the schedule-effort-allocations table per view scale (T10, ADR-0003). Contract: the one scheduling, org and projects contract, [`openapi.yaml`](docs/features/scheduling/contracts/openapi.yaml).

**Working hours and overbooking.** Decided in working-day-lunch [ADR-0001](docs/features/scheduling/adr/wdl-0001-widen-the-working-window-by-one-hour-capacity-unchanged.md), built in T02–T06 (release: [release.md](docs/runbooks/scheduling-release.md)). The working window is start + daily capacity + one reserve hour (09:00–18:00 for 40h / 5), owned by org (catalog row above); capacity stays the contract hours. Scheduling's `workingSlotOn` (`domain/work-calendar.ts`, `WorkCalendar.reserveMinutes`) and `workingHoursOn` (`domain/working-hours.ts`) take `reserveMinutes` from the `OrgApi` terms and cut the window at 24:00; every calendar builder passes it (`allocations/queue.ts`, `allocations/events.ts`, `schedule-reflow-hook.ts`, `timeline.ts`, `day-view.ts`), so layout, gestures, reflow, the confirmed import, the timeline band, leave filling it and free spans follow. A day with no capacity gets no reserve. The import **preview** still lays out without it (`PREVIEW_RESERVE_MINUTES = 0` in `import-preview.ts`: the records it would create have no org terms yet), so its end times run earlier than the confirmed import's (blocker B-2, ruled «skip» on 2026-12-05: [open questions](docs/features/scheduling/decisions.md)). The day view's cells carry the window (`DayCell.workingHours`, additive), so the web no longer computes it (T03, T05); only the org form's live hint keeps a web copy of the 60 for unsaved hours. Overbooking judges one threshold, `overbookingThreshold` in `weekly-figures.ts` (capacity + `ScheduleTerms.reserveMinutes`, read by `overbooking.ts` and `daily-figures.ts`, T04): a day with capacity is overbooked above capacity + reserve, a leave day or a day without capacity with any work, a week above capacity + reserve × its days with capacity that are not leave, or when it holds an overbooked day; `DayOver.overMinutes` is the part above the threshold. Figures, fill, free hours and the free list stay against capacity, so a 9h day reads «Fully booked · 9/8». No migration; stored queues are not laid out again at release (they move to the new window when a save or an event next touches them). Module graph unchanged (`scheduling → org` exists).

On the web every view reads the person rows as they come; `apps/web/app/features/scheduling/person-rows.ts` only maps a bar onto the allocation shape the details popover, the allocation form and the gesture layer take. The weekly board, «Days», «Day» and the own schedule drag through one shared gesture layer (`components/gesture-island.tsx`, [schedule-effort-allocations ADR-0003](docs/features/scheduling/adr/sea-0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md)).

**Scheduling writes.** Decided in own-schedule-editing [ADR-0001](docs/features/scheduling/adr/ose-0001-let-employees-write-their-own-work-allocations.md), built in T05 and T06. Create, change and remove, the layout preview and the gesture outcomes go through one policy, `requireAllocationWriter` in `modules/scheduling/src/application/viewer.ts`, next to `requireBoardViewer`. It answers `Planner` (`scheduling:edit-allocations`) or `Owner { employeeId, allocationsUntil }`, where the employee is the one linked to the actor's login (`OrgApi.employeeByLogin`, as the own schedule does). Anyone else gets `PermissionDenied`.

- A planner writes as today, on anyone's work and leave.
- An owner writes only *work* allocations whose employee is theirs. A foreign or missing allocation is `PermissionDenied` before any version or rules check, so the answer doesn't reveal whether it exists.
- An owner creates (and previews a create) only for themselves and only on a project they are a member of (`ProjectsApi.isMember`). Membership gates creation only; manage-projects holders record it (T04).
- Leave and the import stay planner-only.
- An owner may also read their own allocation and its history (`get-allocation`, `history`), beside view-whole-board and edit-allocations, redacted as on their own schedule. A foreign or missing one is `PermissionDenied` for them.

- An owner who may not see their employment end (no `org:manage-employee-records`) sees on these paths what their own schedule shows (T06, AC-10): `allocationsUntil` is the reads' cut-off (`employmentEndView`). An allocation wholly after it is `PermissionDenied`, as if missing; gesture positions, the preview, `shifted` and the past confirmation's `affected` are cut at it with no overflow marked past it (`stepUntil`, `writesUntil` in `domain/visibility.ts`), and a period refusal names no last bookable day (`refusalUntil`). `failuresSeenBy` and `shiftedSeenBy` apply this once per use case.
- The own reads (`getMySchedule`, `getMyDayView`, `getMyTimeline`) carry the editing context (T06, AC-03): `canEdit` and `projectOptions`, every open work project for a planner and the employee's open member projects otherwise, through `ProjectsApi.listMemberProjects`.

Everything else is the planner's path: the same contract, per-person lock, reflow and past confirmation. The module graph is unchanged (`scheduling → projects` already exists). The redaction matrix has owner rows for previews, outcomes and save results (T06).

On the web (T08, T09) the own weeks, day view and desktop timeline use the board's gesture layer, details popover and allocation form with the person fixed and `projectOptions` as the project list; phones stay read-only with a «larger screen» note. Managers keep membership on the projects page (T07: «Members» dialog, read-only for planners). Release: [own-schedule-editing release.md](docs/runbooks/scheduling-release.md); membership starts empty, so members are added before employees can create.

**Tiers.** *Foundation* modules (identity) depend on `@arv/kernel` only, and every other module may call them. *Core* modules may call the foundation and core modules listed before them. *Supporting* modules (notifications, search, audit) react to events and are never called synchronously.

The graph below is checked by `pnpm check:modules` (part of `pnpm lint`) against each module's `package.json`. A new edge needs review. Never add a cycle.

<!-- module-graph:start -->
- identity → (none)
- org → identity
- projects → (none)
- scheduling → identity, org, projects
<!-- module-graph:end -->

Domains we expect to add, as examples of how the graph grows: `documents`, `requests` → identity, org; `booking`, `news` → identity; `notifications`, `search`, `audit` → events only.

## Module anatomy

Every module has the same shape, generated from `modules/_template`. The application layer is the hexagon. Inbound adapters (HTTP routes, event handlers) call it, and outbound adapters (Drizzle repositories) implement its ports.

```
modules/identity/
├── package.json          exports: "." (facade), "./http" (router + type), "./layer" (module Layer)
└── src/
    ├── domain/           entities (Schema.Class), domain errors (Schema.TaggedError), events, policies
    ├── application/      ports.ts, one file per use case, identity-api.ts (facade)
    ├── infrastructure/   schema.ts (pgSchema tables), drizzle-*-repository.ts
    ├── http/             routes.ts (Hono sub-app), presenter.ts (domain → DTO, domain error → contract error)
    ├── events/           optional: handlers for other modules' events
    ├── permissions.ts    the permissions this module checks (key, name, description, feature)
    ├── layer.ts          <Name>ModuleLive
    └── index.ts          public API: facade tag, public IDs, public events, permissions
```

```mermaid
flowchart LR
  subgraph inbound["Inbound adapters"]
    http["http/routes.ts"]
    sub["events/handlers.ts"]
  end
  subgraph hex["Module core"]
    app["application<br/>use cases · facade · ports"]
    domain["domain"]
    app --> domain
  end
  subgraph outbound["Outbound adapters"]
    repo["infrastructure/<br/>drizzle-*-repository.ts"]
  end
  ext["other modules' facades"]
  http --> app
  sub --> app
  repo -. "implements ports" .-> app
  app --> ext
```

**Import rules** (enforced by Biome overrides in `biome.json`):

| Layer | May import |
|---|---|
| `domain/` | `effect`, `@arv/kernel`, its own domain |
| `application/` | the above, its own application, other modules' facades (root export only) |
| `infrastructure/` | the above minus facades, its application's ports, `@arv/db`, `drizzle-orm` |
| `http/` | its domain and application, `hono`, `@arv/contracts/*`, `@arv/platform/http` |
| `apps/web` | `@arv/contracts/*`, `import type` from `@arv/api` |

A domain never imports another module, not even for an ID type. IDs that cross modules (`UserId`, …) live in `@arv/kernel`. IDs used by one module stay in its domain.

**Code shape**, from `modules/identity`:

```ts
// application/ports.ts: the outbound port. Database failures are defects, so no error channel.
export class UserRepository extends Context.Tag('identity/UserRepository')<
  UserRepository,
  {
    readonly findByEmail: (email: string) => Effect.Effect<Option.Option<User>>;
    readonly create: (input: NewUser) => Effect.Effect<User>;
    // …
  }
>() {}

// application/create-user.ts: a use case is a function; its requirements are in its type.
export const createUser = (input: NewUser) =>
  Effect.gen(function* () {
    const repo = yield* UserRepository;
    const existing = yield* repo.findByEmail(input.email);
    if (Option.isSome(existing)) return yield* new EmailTaken({ email: input.email });
    return yield* repo.create(input);
  });
// Effect<User, EmailTaken, UserRepository>

// infrastructure/drizzle-user-repository.ts: every query goes through query() from @arv/db.
create: (input) =>
  run(query((db) => db.insert(users).values(input).returning()).pipe(Effect.map(…))),
```

## Data

- **One database, one Postgres schema per module.** Tables live in the module's `infrastructure/schema.ts`, via `pgSchema('<module>')`. Only that folder imports them; they aren't exported.
- **Foreign keys inside a module are fine. Across modules there are none:** no FKs, joins or queries across schemas. Modules reference each other's rows by ID only.
- **Integrity across modules** is checked in the application layer: validate an ID through the owner's facade on write, and react to lifecycle events (e.g. `UserDeactivated`). This keeps every module movable to its own database.
- **Migrations** live in the leaf package `@arv/migrations`. Its `drizzle.config.ts` loads every `modules/*/src/infrastructure/schema.ts` by path (folders starting with `_` are skipped) and lists the module schemas in `schemaFilter`. Applied migrations are never edited.
- **Test reset.** `resetDatabase` (`@arv/db/testing`) reads the table list from `information_schema` and truncates every table outside Postgres' own schemas and drizzle's journal. There's nothing to register.
- **Read models** that combine several modules (dashboards, search) are projections built from events, in the module that owns the screen.
- **Non-additive changes before production.** schedule-daily-view stage 3 (migrations `0006_scheduling_time_interval`, `0007_org_working_day_start`) replaced the allocation rate with a daily time interval and dropped the rate columns, which the expand/backfill/contract rule would forbid. It is allowed only because scheduling held no production data ([ADR-0003](docs/features/scheduling/decisions.md#adrs)), and each environment is released by the [stage 3 runbook](docs/runbooks/scheduling-release.md). schedule-effort-allocations migration `0008_scheduling_effort_allocations` does the same for start + estimate + title: a hand-added guard refuses to run while any work allocation exists, and test work allocations are deleted, not converted ([ADR-0002](docs/features/scheduling/decisions.md#adrs)); each environment is released by the [effort-allocations runbook](docs/runbooks/scheduling-release.md), and api and web ship back to back.
- **IDs** are UUIDv7 (`uuidv7()`, Postgres 18): time-ordered, so index inserts stay sequential.

## Cross-module communication

| Mechanism | Use when | Consistency | Example |
|---|---|---|---|
| Facade query | You need another module's data to decide something | Read in the same request | `OrgApi.approverChain(userId)` |
| Facade command | Rare: the caller must know the outcome right away | Joins the caller's `UnitOfWork` while both share a database. Becomes an event + compensation if either moves out. | `IdentityApi.provisionUser(…)` |
| Domain event via outbox | Side effects the publisher shouldn't know about | Eventual, at-least-once | `RequestApproved` → notifications, audit |
| Host-wired port | A module's own command needs a *dependent* module's data, which a direct call would turn into a cycle | Same request, joins the caller's `UnitOfWork` | org's `ScheduleReflowHook` and projects' `ProjectClosingHook`, implemented by scheduling |

**Host-wired ports** (resource-scheduling ADR-0007). The called-into module owns the port (`Context.Tag` in its `application/ports.ts`), exports it from its facade, and ships a no-op default Layer from `./layer` so it composes and tests on its own. The dependent module implements the port; only `apps/api/src/composition.ts` provides that implementation in place of the no-op. The package graph keeps its direction (scheduling → org); forgetting to swap the no-op silently skips the check, so each such operation gets an api integration test through the real composition root (`apps/api/test/integration/composition/`, `apps/api/test/integration/scheduling/event-reflow.test.ts`).

**Status.** The `UnitOfWork` and `DomainEvents` ports exist in `@arv/kernel`. `UnitOfWorkLive` is in `@arv/db` and provided by the host's app Layer: `transactional(effect)` runs one `db.transaction` and puts the transaction in the `CurrentTx` FiberRef that `query()` reads, so every repository call inside it (in any module, forked fibers included) joins it with no change to the repository. Success commits; a failure, defect or interruption rolls back and is re-raised unchanged; a nested `transactional` joins the outer transaction (no savepoints). A failed COMMIT is a defect. The rest is added with the first real asynchronous use case: `DomainEventsLive` (inserts into `platform.outbox`), a Cron relay that forwards unsent rows to a Queue, and Queue consumers that dedupe through `platform.inbox`. Repositories need no changes then, because they already go through `query()`.

```mermaid
sequenceDiagram
  participant U as use case
  participant TX as UnitOfWork
  participant OB as outbox
  participant C as Cron relay
  participant Q as Queue
  participant N as subscriber
  U->>TX: transactional(save + record)
  TX->>OB: INSERT event, same tx
  TX->>TX: COMMIT or ROLLBACK both
  C->>OB: SELECT unsent … SKIP LOCKED
  C->>Q: sendBatch
  C->>OB: mark sent_at
  Q->>N: deliver
  N->>N: dedupe by event id (inbox)
```

Event schemas extend `DomainEvent` from `@arv/kernel`, live in the publisher's `domain/events.ts`, and are exported from its public API. They are versioned contracts like HTTP DTOs: changes are additive only, and a breaking change is a new event.

## Authentication and permissions

Decided in identity [ADR-0003](docs/features/identity/adr/0003-sign-in-with-google-oidc-and-server-side-sessions.md), [ADR-0004](docs/features/identity/adr/0004-declare-permissions-in-module-code-and-collect-them-in-the-host.md) and [ADR-0005](docs/features/identity/adr/0005-check-permissions-with-one-kernel-require-permission-over-a-per-request-actor.md). This resolves the «Authentication source» open question in ADR 0001.

- **Sign-in.** Google OpenID Connect (authorization code with PKCE), for verified accounts on the company domain only. Identity keeps server-side sessions (a SHA-256 hash of a random token, 7-day absolute expiry). The web Worker holds the token in the `__Host-arv_session` cookie and forwards it to the api as `Authorization: Bearer`.
- **Every request.** The api's `authenticate` middleware calls `IdentityApi.resolveActor` with no cache and puts the result in `CurrentActor`. Routes outside `PUBLIC_ROUTES` (`/health`, sign-in begin and complete) are refused without a valid session. A failure to resolve is a 500, never an anonymous actor (fail closed).
- **Declaring permissions.** Each module that checks a permission declares it in `src/permissions.ts` and exports it from its root. The key is `<module>:<kebab-action>` (e.g. `identity:manage-access`); the declaration adds a plain-language name, a one-sentence description and the feature. `apps/api/src/composition.ts` collects every module's declarations into the permission catalog. A key is never renamed once granted: a rename retires the old key and adds a new one.
- **Checking permissions.** Use cases call `requirePermission(permission)` from `@arv/kernel`. The actor's permissions are the keys its access roles grant, limited to the catalog, so a retired or undeclared key grants nothing. The one exception: reads open to holders of any of several keys use a local `requireAnyPermission` over the same actor (`modules/org/src/application/access.ts`, `modules/projects/src/application/access.ts`; see TODO.md on keys spelled as strings). A check of ownership on top of a permission lives in the module's application layer (scheduling's `requireBoardViewer`, `requireAllocationWriter`).
- **No cache for identity data.** Identity queries run only on the main Hyperdrive config, which has query caching disabled, so a revoked session or a removed permission is refused on the next request. Never point identity at a cached config, KV or an in-isolate cache.

Deploy steps, secrets and the first-admin recovery steps are in the [identity runbook](docs/runbooks/identity.md).

## Errors

There are three kinds of failure, and each is handled in one place. Adding a module never touches a central list of errors.

```mermaid
flowchart LR
  de["expected: domain error<br/>EmailTaken"] --> pr["presenter<br/>toContractError"] --> ce["contract error<br/>Conflict"] --> th["toHttpError"] --> r1["404 / 409"]
  ae["refused: kernel<br/>PermissionDenied / Unauthenticated"] --> rf["runEffect<br/>toContractError"] --> r4["403 Forbidden / 401 Unauthenticated"]
  ve["bad input: Schema<br/>decode failure"] --> va["validate"] --> r2["400 ValidationError"]
  db["defect: pg / Drizzle"] --> od["adapter orDie"] --> re["runEffect logs Cause"] --> r3["500 InternalError"]
```

- Domain errors are `Schema.TaggedError`s in the module's `domain/errors.ts`.
- The module's `http/presenter.ts` maps them to the shared contract errors in `@arv/contracts/shared`: `NotFound` (404), `Conflict` (409; `details` carries current values on a concurrent edit), `ConfirmationRequired` (409; warn-then-confirm, `details` is the impact list, the client re-sends with `confirm: true` — feature ADR resource-scheduling/0010), `Invalid` (400 `ValidationError` for a broken domain rule, `details.rules`) and `Refused` (403 `Forbidden` for a module rule).
- **The impact list.** Every save whose consequence needs a confirm answers `ConfirmationRequired` with a list of what it changes. Since schedule-effort-allocations that list is **what moves** (the person's queue after ripple, split, reflow or trim, computed by the aggregate and `reflow.ts` in `scheduling/domain`), not overbooked days and weeks: the overbooking and time-overlap confirmations are gone from every save (SEA D-16), and per-day and per-week load figures stay on the reads only:
  - allocation and leave saves: since schedule-effort-allocations T08 none. Work is saved by start + estimate through the person's queue (ripple, split; [ADR-0001](docs/features/scheduling/adr/sea-0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md)), and the only confirmation left is a save that touches days before today (`scheduling.past_change_needs_confirmation`, `details.affected`: every allocation it would move, re-sent with `confirmPast: true`). Saves for one person are serialized by a transaction-scoped Postgres advisory lock per employee (`AllocationRepository.lockEmployee`, `pg_advisory_xact_lock`), taken before the queue is read inside the save's `UnitOfWork`. The gesture table (`GET /scheduling/allocations/{id}/gesture-outcomes?kind=move|end&scale=week|day|quarter`, schedule-effort-allocations T10, [ADR-0003](docs/features/scheduling/adr/sea-0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md)) runs the same save command per step on the queue read without the lock, so each step carries what that save would move (`shifted`), `touchesPast` and overflow instead of an impact;
  - employee-record and public-holiday changes (`org.capacity_confirmation_required`, `CapacityImpact`): since schedule-effort-allocations T09 «N allocations of M people will move» (`details.reflow`; the overbooking warning is gone, D-16), from org's `ScheduleReflowHook.preview`. Counts only, so nothing reveals an employment end. On save, inside org's `UnitOfWork`, `ScheduleReflowHook.apply` lays the affected work out again: a holiday added or removed moves everyone with work on or after it, from that day; a change of contract hours, working days, working-day start or employment period moves that person from today (never the past, D-08), estimates kept, each moved allocation `reflowed` by the user; a new or earlier employment end then trims the estimates past it (`trimmed` / `removed`, D-17). Removing a holiday asks nothing. The people are locked in one statement in id order (`AllocationRepository.lockEmployees`) and their queues read and written in batches, so a holiday over ~100 people stays one short transaction;
  - project close (`projects.closing_confirmation_required`, `ProjectClosingImpact`, through `ProjectClosingHook`): the allocations whose estimate it cuts at the close date (`trimmed`) or removes, under the same per-person locks. The chain behind a cut allocation is not pulled back. Work a later reflow pushes past a close date or an employment end is saved and marked needs attention on read (AC-08);
  - the import preview (`scheduling.import_confirmation_required`): since schedule-effort-allocations T11 each row as the person's queue laid it out (start, computed end, split parts, needs attention), by the spreadsheet's names; no resource-weeks over (the queue never overbooks). The commit stores each person's rows through the same save path (lock, `loadQueue`, the aggregate's commands, `storeNewWrites`).
- `ContractError` and `toHttpError` live in `@arv/platform/http`. Only a new *kind* of HTTP failure needs a new contract error there, which should be rare.
- Access refusals from the kernel's `requirePermission` are mapped once, in `runEffect`: `PermissionDenied` → 403 `Forbidden` (code `<module>.missing_permission`, from the permission key's prefix), `Unauthenticated` → 401 `Unauthenticated` (`platform.unauthenticated`, or `identity.access_removed` when `reason: 'access-removed'`). Presenters never see them (ADR-0005).
- Every error response has the shape `{ error: { _tag, code, message, details? } }` (`ApiErrorBody`). `code` is `module.error_name`; presenters set the module code on `NotFound` (default `platform.not_found`) and must set it on `Conflict`, `ConfirmationRequired`, `Invalid` and `Refused`, host-level failures use `platform.*`.

## Web

The web app mirrors the modules as feature folders. Each feature has its own typed client, so Hono's type inference stays fast as routes grow.

```
apps/web/app/
├── routes.ts                         registers feature routes, grouped into sections by layout()
├── routes/home.tsx                   pages that belong to no feature
├── sections/schedule.tsx             a section: its side navigation (`section`), `handle`, <Outlet/>
├── sections/index.ts                 SECTIONS: the switcher's order
├── shell/                            top bar + section switcher, side navigation, its cookie
├── shared/paths.ts                   PATHS: the one place page URLs are written
├── shared/nav/section.ts             Section / NavItem types, visibility by `me`
├── features/identity/
│   ├── routes/access-users.tsx       loader · action · UI
│   ├── components/user-list.tsx
│   ├── gate.server.ts                root gate: session cookie → me, or redirect to sign-in
│   └── identity.server.ts            hc<IdentityRoutes> + decode with @arv/contracts/identity
└── shared/lib/api.server.ts          API_BASE_URL, bindingFetch, ApiResult, failure()
```

- Loaders and actions stay thin. They call the feature's `*.server.ts` gateway, which wraps the client, decodes responses with contract schemas, and turns `ApiErrorBody` into a UI message (`ApiResult`).
- Features don't import each other. Shared code goes in `shared/`; a page that combines several domains is composed at route level.
- The app is split into **sections** (Schedule, Access & users). A section is a pathless `layout()` in `routes.ts` whose route module exports a `Section` (label, icon, nav items with a `visible(me)` predicate from `features/identity/gate.ts`) as its `handle`. The root `Layout` takes the deepest match's section and renders the shell: the switcher in the top bar and that section's side navigation. Pages outside a section (Home, 404) get the top bar only. Features know nothing of sections. Adding one: a file in `sections/`, an entry in `SECTIONS`, a `layout()` block in `routes.ts`, its URLs in `PATHS`.
- Web never imports `@arv/db`, `@arv/kernel`, `@arv/platform` or a module package.

## Testing

| Level | Scope | Runs in | Doubles | Command |
|---|---|---|---|---|
| Domain | Entities, policies | Node, module package | none (pure) | `pnpm --filter @arv/<m> test` |
| Application | Use cases, facade | Node, module package | in-memory ports via `Layer.succeed` | `pnpm --filter @arv/<m> test` |
| Presenter | DTO encoding, error mapping | Node, module package | none | `pnpm --filter @arv/<m> test` |
| Contracts | Schema decode/encode rules | Node | none | `pnpm --filter @arv/contracts test` |
| Adapters + routes | SQL, status codes, error bodies | workerd + `arv_test` | none | `pnpm test:integration` |
| Web | Loaders, actions, components | jsdom | `fakeApi` | `pnpm --filter @arv/web test` |
| E2E | Critical journeys | Playwright | none | `pnpm test:e2e` |

Turbo caches each package separately, so a change in one module reruns only its own tests and those of packages that depend on it.

## Cloudflare constraints

- **Hyperdrive caching.** Create the main Hyperdrive config with query caching disabled, so a read right after a write sees it. Use a separate cached config only for data that may be stale. Identity queries (sessions, access list, permissions) use only the uncached main config (ADR-0005).
- **Connections.** One lazy `pg.Pool` (max 5) per request: `requestDatabase` (`apps/api/src/middleware/request-database.ts`) opens it on first use with `openDatabase` and hands the same `Database` to the access check and the app Layer, so a request connects at most once; Hyperdrive holds the real pool. Never close connections explicitly ("socket has been closed").
- **Transactions on Hyperdrive** hold one connection for their whole duration. Keep them short and never await network calls (other Workers, Queues) inside one.
- **Per-request Layers.** Bindings are request-scoped, so the app Layer is built per request in `provideAppLayer`.
- **Cron** triggers fire at most once a minute. When the outbox exists, publish from `ctx.waitUntil` right after commit as the fast path, and let the Cron relay catch up on anything missed.
- **Limits.** Assume Workers Paid plan limits on CPU time, subrequests and bundle size. Moving a module to its own Worker is the answer to bundle-size pressure (see How-to).

## How-to

**Add a module**

1. `pnpm new:module <name>` (kebab-case), then `pnpm install`.
2. Add `<Name>ModuleLive` to `apps/api/src/composition.ts`, dependents before the modules they call.
3. Mount `<name>Routes` in `apps/api/src/index.ts` and re-export `<Name>Routes`. If the module checks permissions, add its declarations from `permissions.ts` to the catalog in `composition.ts`.
4. Add the schema name to `schemaFilter` in `packages/migrations/drizzle.config.ts`.
5. Add the module and its edges to the module graph and catalog above, and to `CODEOWNERS`.

**Add a use case:** a new file in `application/` exporting an Effect function. Ask for ports with `yield*`. Add a unit test with in-memory ports. If it's reachable over HTTP, add the route in `http/routes.ts`, map new domain errors in `presenter.ts`, and add an integration test in `apps/api/test/integration/<module>/`.

**Add a permission:** declare it in the module's `src/permissions.ts` (key `<module>:<kebab-action>`, name, description, feature) and export it from the module root. Make sure `apps/api/src/composition.ts` adds the module's declarations to the catalog. Check it in the use case with `yield* requirePermission(KEY)`. Admins can then grant it through an access role; no migration is needed. Never rename a granted key.

**Call another module:** add `"@arv/<other>": "workspace:*"` to the module's `package.json`, add the edge to the module graph above, then use `<Other>Api` from `application/`. Keep facades small: add a method only when another module needs it.

**Add a table:** define it with `<schema>.table(…)` in the module's `infrastructure/schema.ts`, run `pnpm db:generate`, review the SQL, then `pnpm db:migrate`.

**Publish and consume an event** (once the outbox exists): define the event in `domain/events.ts` extending `DomainEvent`, record it with `DomainEvents.record` inside the same `UnitOfWork.transactional` as the state change, and subscribe in the consumer's `events/handlers.ts`. Handlers must be idempotent.

**Move a module to its own Worker:** give it a Worker entry that mounts its routes and Layer, and replace its facade's Live Layer in the host with one that calls the new Worker over a service binding. Callers don't change. Facade commands that joined a shared `UnitOfWork` become events.

**Move a module to its own database:** give it its own Hyperdrive config and `Database` Layer. There are no cross-schema FKs or joins to break.

## Decisions

- [ADR 0001: Modular monolith with hexagonal modules](docs/adr/0001-modular-monolith.md)
- Identity feature decisions (sign-in, sessions, permissions): [`docs/features/identity/adr/`](docs/features/identity/adr/)
- Scheduling feature decisions (modules split, host-wired ports, layout and queue, gestures, own writes, working window, by-the-clock layout): [`docs/features/scheduling/adr/`](docs/features/scheduling/adr/); every decision ID (RS, SDV, SEA, OSE, WDL, OT, PT) in [`docs/features/scheduling/decisions.md`](docs/features/scheduling/decisions.md)
