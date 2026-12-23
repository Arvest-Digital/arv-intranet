import { type Database, UnitOfWorkLive } from '@arv/db';
import { identityPermissions } from '@arv/identity';
import { IdentityConfig, IdentityModuleLive, permissionCatalogLayer } from '@arv/identity/layer';
import { type Actor, CurrentActor, TodayLive } from '@arv/kernel';
import { orgPermissions } from '@arv/org';
import { OrgModuleLive } from '@arv/org/layer';
import { projectsPermissions } from '@arv/projects';
import { ProjectsModuleLive } from '@arv/projects/layer';
import { schedulingPermissions } from '@arv/scheduling';
import {
  ProjectClosingHookLive,
  ScheduleReflowHookLive,
  SchedulingModuleLive,
} from '@arv/scheduling/layer';
import { Layer } from 'effect';
import type { Bindings } from './env';

/**
 * Every module's permission declarations (ADR-0004). Add a module's declarations here when it
 * lands; nothing else builds the catalog.
 */
const PermissionCatalogLive = permissionCatalogLayer([
  ...identityPermissions,
  ...orgPermissions,
  ...projectsPermissions,
  ...schedulingPermissions,
]);

/**
 * Identity's configuration from the api's env (sad §7). A missing value reads as empty, which
 * fails closed: with no company domain every sign-in is refused, with no first admin none is made.
 */
const identityConfigFrom = (env: Bindings): IdentityConfig['Type'] => ({
  companyDomain: env.COMPANY_EMAIL_DOMAIN ?? '',
  firstAdminEmail: env.FIRST_ADMIN_EMAIL ?? '',
  signInReturnUrl: env.SIGN_IN_RETURN_URL ?? '',
  googleClientId: env.GOOGLE_CLIENT_ID ?? '',
  // Local development only; the identity module ignores it unless the return URL is localhost.
  skipHostedDomainCheck: env.SKIP_HOSTED_DOMAIN_CHECK === 'true',
  // Demo only: the company domain is not on Google Workspace, so no account carries `hd`.
  allowUnmanagedAccounts: env.ALLOW_UNMANAGED_GOOGLE_ACCOUNTS === 'true',
});

// provideMerge: route handlers read the catalog too (combined permissions on the access list).
const IdentityLive = (env: Bindings) =>
  IdentityModuleLive({ google: { clientSecret: env.GOOGLE_CLIENT_SECRET ?? '' } }).pipe(
    Layer.provideMerge(
      Layer.merge(PermissionCatalogLive, Layer.succeed(IdentityConfig, identityConfigFrom(env))),
    ),
  );

/**
 * The only place that knows every module. Stack module Layers in dependency order, dependents
 * first and the foundation last, so a cycle between modules can't be expressed.
 */
const ModulesLive = (env: Bindings) =>
  Layer.empty.pipe(
    // org's schedule-reflow and projects' closing ports, implemented by scheduling (ADR-0007).
    // Built from scheduling's repositories, `OrgApi`, `ProjectsApi` and `Today`; org's and
    // projects' use cases read them per call, so no Layer cycle. Never the modules' no-op
    // defaults here.
    Layer.provideMerge(Layer.merge(ScheduleReflowHookLive, ProjectClosingHookLive)),
    Layer.provideMerge(SchedulingModuleLive), // calls identity, org, projects
    Layer.provideMerge(ProjectsModuleLive), // calls no module
    Layer.provideMerge(OrgModuleLive), // calls identity
    Layer.provideMerge(IdentityLive(env)), // foundation
  );

/**
 * Built per request: Workers bindings and connections are request-scoped. `database` is the
 * request's one Database (`requestDatabase`), shared with the access check, so a request connects
 * once; modules and UnitOfWork share it too. Identity reads only the main Hyperdrive config,
 * whose query cache is off (ADR-0005).
 */
export const makeAppLayer = (env: Bindings, actor: Actor, database: Layer.Layer<Database>) =>
  ModulesLive(env).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        UnitOfWorkLive,
        Layer.succeed(CurrentActor, actor),
        TodayLive(env.COMPANY_TIME_ZONE),
      ),
    ),
    Layer.provide(database),
  );

/** Everything route handlers may depend on, derived from the composed Layer. */
export type AppServices = Layer.Layer.Success<ReturnType<typeof makeAppLayer>>;

/** Just enough to resolve the actor, before the full app Layer exists. */
export const makeIdentityLayer = (env: Bindings, database: Layer.Layer<Database>) =>
  IdentityLive(env).pipe(Layer.provide(database));

/**
 * For the `scheduled` entry point (Cron Trigger): no request and no actor, so only what the jobs
 * need, the scheduling facade over its repositories, `Today` and the run's one Database.
 */
export const makeScheduledLayer = (env: Bindings, database: Layer.Layer<Database>) =>
  SchedulingModuleLive.pipe(
    Layer.provide(TodayLive(env.COMPANY_TIME_ZONE)),
    Layer.provide(database),
  );
