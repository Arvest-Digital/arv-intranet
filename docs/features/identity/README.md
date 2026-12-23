# Identity

Sign-in, sessions, the access list, access roles and the permission check for the whole intranet.
Code: `modules/identity` (schema `identity`), `apps/api/src/middleware/authenticate.ts`,
`apps/web/app/features/identity`, `apps/web/app/shared/lib/{session,return-to,origin-check}.server.ts`.

Related: [data model](./data-model.md) · [HTTP contract](./contracts/openapi.yaml) · [ADRs](./adr/) ·
[runbook](../../runbooks/identity.md) · glossary terms (user, admin, access list, access role, permission,
retired permission) in [CONTEXT.md](../../../CONTEXT.md).

Section numbers below keep the old PRD and SAD numbering where code comments cite them
(`PRD §6`, `sad §5`–`§10`, `AC-xx`).

## Contents

- [1. Purpose and scope](#1-purpose-and-scope)
- [2. Users and admins](#2-users-and-admins)
- [3. Non-goals (old PRD §3)](#3-non-goals-old-prd-3)
- [4. Permissions catalogue](#4-permissions-catalogue)
- [5. Building blocks and tactical decisions (old SAD §5)](#5-building-blocks-and-tactical-decisions-old-sad-5)
- [6. Runtime flows (old SAD §6)](#6-runtime-flows-old-sad-6)
- [7. Deployment, configuration and monitoring (old SAD §7)](#7-deployment-configuration-and-monitoring-old-sad-7)
- [8. Crosscutting concepts (old SAD §8)](#8-crosscutting-concepts-old-sad-8)
- [9. Acceptance criteria (old PRD §5)](#9-acceptance-criteria-old-prd-5)
- [10. Quality requirements and NFRs (old PRD §6, SAD §10)](#10-quality-requirements-and-nfrs-old-prd-6-sad-10)
- [11. Security and privacy (old PRD §6.1)](#11-security-and-privacy-old-prd-61)
- [12. Open points and accepted debt](#12-open-points-and-accepted-debt)

## 1. Purpose and scope

Only people an admin has put on the **access list**, signing in with a verified company-domain Google
account, can use the intranet. Admins compose **access roles** from the permissions each module declares and
give each user zero or more of them. Every request re-checks the session, the access list and what the
user's access roles grant right now; nothing is cached. Features check access only through the kernel's
shared check, so no feature invents its own access model.

The company has one email domain (`COMPANY_EMAIL_DOMAIN`); every staff member has a Google account managed by
the company's Google organisation on that domain.

## 2. Users and admins

- **User** — a person on the access list (~30 staff). Signs in with their company Google account, holds zero
  or more access roles and gets the union of their permissions.
- **Admin** — a user holding `identity:manage-access` through an access role (1–2 people). Adds and removes
  users, corrects names, creates, changes, deletes and assigns access roles, and marks at most one access role
  as pre-selected for new people. Manage access grants nothing else (AC-19).
- **First admin** — the address in `FIRST_ADMIN_EMAIL`; it becomes admin on sign-in only while no user holds
  manage access (AC-15).

User stories (cited by ACs): US-01 sign in with company Google · US-02 tell outsiders whom to ask ·
US-03 keep the access list · US-04 compose access roles · US-05 assign access roles · US-06 never lose the
last admin · US-07 spot retired permissions · US-08 act with my current access · US-09 sign out.

## 3. Non-goals (old PRD §3)

- Contractors, clients or anyone outside the company domain.
- Changing a user's email address: a new address is removed and added as a new user; only the name is editable (AC-21).
- Personal Google accounts registered on a company address (AC-02).
- Own passwords, password reset or a second sign-in method.
- An audit log of who granted or removed access (current state only).
- Permissions limited to a team or project: all permissions are company-wide.
- Self-service access requests, «view as» previews, «why can't I» explanations.
- Enforcing a second factor on staff Google accounts.

## 4. Permissions catalogue

Each module declares its permissions in `modules/<name>/src/permissions.ts` and exports them from its root;
`apps/api/src/composition.ts` collects them into identity's `PermissionCatalog` ([ADR-0004](./adr/0004-declare-permissions-in-module-code-and-collect-them-in-the-host.md)).
Keys are `<module>:<kebab-action>` and are never renamed once granted (a rename retires the old key).

| Key | Module | Name (UI) | Grants |
|---|---|---|---|
| `identity:manage-access` | identity | Manage access | Add and remove people on the access list; create, change and assign access roles |
| `org:manage-employee-records` | org | Manage employee records | Create employee records, link logins, set team, contract hours, working days, employment period; maintain teams and team leads |
| `org:manage-holiday-list` | org | Manage holiday list | Add and remove public holidays |
| `projects:manage-projects` | projects | Manage projects | Create client, internal, bench, training and leave projects; close them |
| `scheduling:view-whole-board` | scheduling | View the whole board | See every resource's schedule, the free list and allocation history |
| `scheduling:edit-allocations` | scheduling | Edit allocations | Create, change and remove allocations and book leave; includes view the whole board |
| `scheduling:see-leave-reasons` | scheduling | See leave reasons | See a leave's type instead of «away» |

Names and descriptions are the glossary wording; the launch labels were never formally agreed (old PRD §8 Q1).
What each scheduling, org and projects permission unlocks in detail is in
[scheduling access](../scheduling/access.md).

**Retired permission:** a key an access role still grants but no module declares. It grants nothing, the role
is flagged to admins naming it, and it cannot be added to a role (`RetiredPermissionNotAssignable`); a role may
keep it. If a module declares the key again, roles that still list it grant it again (AC-16).

## 5. Building blocks and tactical decisions (old SAD §5)

Identity is one module ([ADR-0006](./adr/0006-keep-sign-in-sessions-and-access-roles-in-one-identity-module.md)):
users, sessions, access roles, grants, the catalog port and actor resolution live in `modules/identity` and the
`identity` schema, so the per-request check is one query and the last-admin guard is one transaction. Module
graph: `identity → (none)`. Other modules never call identity; they read the actor from `@arv/kernel` and
declare their own permissions.

Layout of `modules/identity/src`:

- `domain/` — `user.ts` (normalised email, name), `session.ts` (token, hash, 7-day expiry), `access-role.ts`,
  `sign-in-eligibility.ts` (claims → eligible | refused), `last-admin.ts`, `errors.ts`.
- `application/` — `ports.ts`; `begin-sign-in`, `complete-sign-in` (with first admin), `resolve-actor`,
  `get-me`, `sign-out`, `list-permissions`; `access-list/*` and `access-roles/*` use cases; `identity-api.ts`
  (facade used by the host).
- `infrastructure/` — `schema.ts`, Drizzle repositories, `google-sign-in.ts` (adapter over `oauth4webapi`).
- `http/` — `sign-in-routes.ts`, `access-list-routes.ts`, `access-role-routes.ts`, `presenter.ts`.
- `permissions.ts` — `identity:manage-access`.

HTTP routes: `POST /identity/sign-in/begin`, `POST /identity/sign-in/complete` (both public),
`GET /identity/me`, `POST /identity/sign-out`; access list under `/users` (`GET`, `POST`, `GET|PATCH|DELETE
/users/:userId`, `PUT /users/:userId/access-roles`); access roles under `/identity/access-roles`
(`GET`, `POST`, `GET|PUT|DELETE /identity/access-roles/:accessRoleId`), `PUT /identity/preselected-access-role`,
`GET /identity/permissions`. Full contract: [openapi.yaml](./contracts/openapi.yaml).

Web: routes `sign-in`, `sign-in/return`, `sign-out` (public) and `/access/users`, `/access/roles`,
`/access/roles/new`, `/access/roles/:accessRoleId`. The «not set up yet» screen is rendered by `sign-in/return`
(`NotSetUpScreen`); there is no separate route. The root gate is `root.tsx` → `features/identity/gate.server.ts`.

Sign-in is split along the trust boundary ([ADR-0007](./adr/0007-split-sign-in-into-a-web-browser-leg-and-an-identity-server-leg.md)):
web owns the browser leg (state, PKCE verifier and `returnTo` in a 10-minute cookie, checks `state`, sets the
session cookie, forwards the token as `Authorization: Bearer` from `shared/lib/api.server.ts`); identity owns
the server leg (builds Google's address, exchanges the code with the client secret, checks claims, applies the
access list and first-admin rule, creates the session). The Google secret, company domain and first-admin
address exist only in the api.

**Tactical decisions:**

- **Last-admin guard (AC-14): apply, verify, roll back.** Removing a user, taking an access role from a user,
  removing manage access from a role, and deleting a role each run in one `UnitOfWork.transactional`: apply the
  change, count users still holding `identity:manage-access` through a declared grant, and fail with
  `LastAdminRequired` (409 `Conflict`) if none remain, which rolls back. Two admins removing each other at the
  same instant can both pass under default isolation; accepted, recovered via the first admin or the runbook.
- **First-admin bootstrap (AC-15)** runs inside sign-in completion: only if the verified email equals
  `FIRST_ADMIN_EMAIL` (normalised) and no user holds manage access, identity creates or renames the user to the
  Google name and gives them the access role «Admin» (created with manage access only, or reused). Otherwise the
  address is ordinary.
- **Removal revokes sessions:** removing a user revokes all their sessions with reason `access-removed`, so
  their next request gets 401 `identity.access_removed` («you no longer have access», AC-07); their role
  assignments are deleted with them.
- **Expired sessions are purged lazily:** every successful sign-in deletes all expired sessions
  (`purgeExpired`); there is no scheduled job.
- **Uniqueness by normalised key:** emails are stored lower-cased and trimmed, unique (AC-06); access-role
  names keep their display form but are unique on lower-cased, trimmed text (AC-10). At most one access role is
  pre-selected (partial unique index, AC-13); deleting it clears the mark.

## 6. Runtime flows (old SAD §6)

### Critical flow 1: Sign in with company Google (AC-01, AC-02, AC-03, AC-15)

1. A person opens an intranet page without a session. The gate redirects to `/sign-in?returnTo=<path>`.
   The sign-in page only shows «Sign in with Google»; the Google redirect starts when the person chooses it,
   never on page load, so sign-out holds while they stay signed in to Google (AC-20).
2. Web calls `POST /identity/sign-in/begin`. Identity returns Google's address with `state`, the PKCE challenge
   and the verifier. Web stores `state`, verifier and a safe `returnTo` in `__Host-arv_sign_in` (10 minutes)
   and redirects to Google.
3. Google returns to `/sign-in/return` with a code. Web checks `state` against the cookie, clears it and calls
   `POST /identity/sign-in/complete` with the code and verifier.
4. Identity exchanges the code (outside any transaction), the adapter checks issuer, audience, expiry and
   signature, then `signInEligibility` checks `email_verified`, `hd` = company domain and the email's domain.
   - Refused → `SignInRefused`; web shows «only verified company Google accounts can sign in». Nothing is stored
     or logged.
   - Not on the access list → `NotSetUp` with every admin's name and email; web shows the «not set up yet»
     screen (or «ask your manager» if there is no admin).
   - On the list (or the first admin while no admin exists) → in one transaction: first-admin bootstrap if it
     applies, purge expired sessions, store the new session's token hash with expiry now + 7 days. Identity logs
     `identity.sign_in.succeeded {userId}`.
5. Web sets `__Host-arv_session` (expires with the session) and redirects to `returnTo`, or `/` if unsafe.

### Critical flow 2: Access check on every request (AC-07, AC-17, AC-18, AC-19, AC-20; fail closed)

1. Web sends every api call with `Authorization: Bearer <token>`. `authenticate` lets only `PUBLIC_ROUTES`
   (`GET /health`, `POST /identity/sign-in/begin`, `POST /identity/sign-in/complete`) through as `Anonymous`.
2. Otherwise `IdentityApi.resolveActor` runs one query: session → user → access roles → granted keys, then keeps
   only keys the catalog declares, and the host sets `Actor.User { id, permissions }`.
   - Database or query failure → defect → 500, never an anonymous fallback.
   - No, unknown or expired session → 401 `platform.unauthenticated`; the gate sends the user to sign-in with
     `returnTo`.
   - Revoked session → 401 `identity.access_removed`; the gate clears the cookie and shows «you no longer have
     access».
3. The use case calls `requirePermission(p)`; missing → `PermissionDenied` → 403 `Forbidden`
   (`<module>.missing_permission`).
4. `authenticate` logs `api.access_check {accessCheckMs, dbConnectMs}` and answers
   `Server-Timing: accessCheck;dur=…, dbConnect;dur=…`.

### Critical flow 3: Admin change guarded against losing the last admin (AC-07, AC-11, AC-14)

The admin's change runs as the resolved actor: `requirePermission(manage access)`, begin transaction, apply the
change (for a removal also revoke all the user's sessions), count manage-access holders through declared
grants; zero → roll back and 409 «the intranet must keep at least one admin»; otherwise commit. Affected users
see the change on their next request.

Other flows (add user, rename, create/rename/delete role, assign roles, pre-selected role, retired flag,
sign-out) follow the ACs in §9 directly.

## 7. Deployment, configuration and monitoring (old SAD §7)

No separate deployable: identity ships in `arv-web` and `arv-api` and the Neon database behind `HYPERDRIVE`,
whose config must keep query caching disabled. Deploy order: migrate → api → web. Step-by-step deploy,
first-admin setup and recovery: [runbook](../../runbooks/identity.md).

Configuration (api only; web holds none):

| Name | Kind | Purpose |
|---|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secret | Google OAuth client (consent screen **Internal**, type Web application) |
| `COMPANY_EMAIL_DOMAIN` | var | the single company domain; empty refuses every sign-in |
| `SIGN_IN_RETURN_URL` | var | web's `/sign-in/return`, registered with Google as the redirect URI |
| `FIRST_ADMIN_EMAIL` | var | first admin (AC-15); empty creates none |
| `SKIP_HOSTED_DOMAIN_CHECK` | `.dev.vars` only | skips the `hd` check, honoured only when `SIGN_IN_RETURN_URL` is `http://` on `localhost`, `127.0.0.1` or `[::1]` |
| `ALLOW_UNMANAGED_GOOGLE_ACCOUNTS` | var (demo) | `true` skips the `hd` check on a deployed Worker, while the company domain is not on Google Workspace ([ADR-0003](./adr/0003-sign-in-with-google-oidc-and-server-side-sessions.md) amendment) |

Local development uses `.dev.vars` and a separate Google OAuth client; production and local never share a secret.

`arv-web` still runs on `workers.dev`. A custom domain in the company's Cloudflare zone is needed for a stable
redirect URI and for the zone Rate Limiting rule on `/sign-in*` (see `TODO(Tech Lead)` in
`apps/web/wrangler.jsonc`).

**Monitoring** (Workers Logs, no personal data):

- `identity.sign_in.succeeded` — `userId` only. Refused sign-ins log nothing.
- `identity.google.unavailable` — Google's token endpoint failed or timed out (excluded from availability).
- `api.access_check` — `accessCheckMs`, and within it `dbConnectMs` (opening the request's connection; 0 when
  there is no token). Also in `Server-Timing`.
- `signInCompleteMs` — logged by web's sign-in return handler.
- Availability: share of non-5xx responses on sign-in and authenticated routes (Workers Analytics).
- Alerts: none.

Neon keeps scale-to-zero; turn it off if the 25 ms or 800 ms p95 targets are missed in production.

## 8. Crosscutting concepts (old SAD §8)

| Concept | Rule |
|---|---|
| Logging | Never log an email, name, session token, code or Google claim; refused sign-ins log nothing. Allowed: the events and timing fields in §7. |
| Authentication | Cookie `__Host-arv_session`: HttpOnly, Secure, `SameSite=Lax`, `Path=/`, expires with the session; set and cleared only by the web server, forwarded as `Authorization: Bearer`. The api refuses every route without a valid session except `PUBLIC_ROUTES` ([ADR-0002](./adr/0002-gate-every-web-page-at-the-root-with-a-server-only-session-cookie.md), [ADR-0003](./adr/0003-sign-in-with-google-oidc-and-server-side-sessions.md), [ADR-0007](./adr/0007-split-sign-in-into-a-web-browser-leg-and-an-identity-server-leg.md)). |
| Authorization | Deny by default. Use cases call `requirePermission` from `@arv/kernel` over `CurrentActor`; the actor's set is granted keys ∩ catalog, resolved per request, uncached ([ADR-0005](./adr/0005-check-permissions-with-one-kernel-require-permission-over-a-per-request-actor.md)). `org` and `projects` also have local `requireAnyPermission` helpers that fail with the same kernel `PermissionDenied`. |
| Permission declaration | `src/permissions.ts` per module, collected in the host (§4). |
| CSRF | `SameSite=Lax`; state changes only through POST actions; web refuses any non-GET/HEAD request whose `Origin` is not its own (`workers/app.ts`, `shared/lib/origin-check.server.ts`); sign-in bound by OAuth `state` and PKCE. |
| Open redirect | `safeReturnTo` accepts only a path starting with `/`, not `//`, with no backslash or control character; anything else → `/` (AC-01). |
| Rate limiting | A Cloudflare zone rule on `/sign-in*`, per IP, sized for ~30 people behind one office IP. Not set up yet (no custom domain). |
| Errors | DB failures are defects → 500 (fail closed). 401 `Unauthenticated` (`platform.unauthenticated`, or `identity.access_removed`), 403 `Forbidden`, `LastAdminRequired` and duplicate email/role name → 409 `Conflict`, non-company address → 400. |
| IDs and tokens | UUIDv7 ids. The session token is 256 random bits, stored only as its SHA-256 hash. |
| Transactions | Admin changes that can affect manage access run in one transaction; the Google call is never inside a transaction. |
| Caching | None for identity data: no isolate cache, no KV, no cached Hyperdrive config. |
| Events | Identity publishes none. |

## 9. Acceptance criteria (old PRD §5)

IDs are kept because code and tests cite them. All 21 hold in the code today.

| AC | US | Rule |
|---|---|---|
| AC-01 | US-01 | A listed person with a verified, company-managed, company-domain Google account signs in and lands on the page first opened (or `/` if none or unsafe); stays signed in until sign-out or 7 days. |
| AC-02 | US-01 | Other domain, unverified email or not company-managed (no `hd`) → refused with «only verified company Google accounts can sign in»; nothing recorded in data or logs. |
| AC-03 | US-02 | Verified company person not on the list → refused, told they are not on the access list, shown every admin's name and email (or «ask your manager» if none); no other page or data; nothing recorded. |
| AC-04 | US-03 | Admin adds a company address and name with the pre-selected roles (changeable); the joiner can sign in at once with exactly those roles. |
| AC-05 | US-03 | Adding a non-company or invalid address is refused; the list is unchanged. |
| AC-06 | US-03 | An address appears once; letter case and surrounding spaces don't make a different address. |
| AC-07 | US-03 | Removing a user refuses their next action with «you no longer have access», ends every session on every device, and removes their access roles. |
| AC-08 | US-03 | Without manage access a user cannot view or change the access list, access roles or assignments, and is told they lack the permission. |
| AC-09 | US-04 | Admin creates an access role from permissions shown with name, description and feature; nobody holds it until assigned. |
| AC-10 | US-04 | Access-role names are unique regardless of letter case and surrounding spaces. |
| AC-11 | US-04 | Removing a permission from a role, or deleting a role after a warning naming how many users hold it (and whether it is pre-selected), takes effect on holders' next action unless another role grants it; deleting the pre-selected role clears the mark. |
| AC-12 | US-05 | A user may hold several access roles and gets the union; the admin sees the combined permissions in plain words. |
| AC-13 | US-05 | At most one access role is pre-selected for new people; it is ticked (and untickable) in the add form; changing or clearing the mark changes no existing user. |
| AC-14 | US-06 | Any single change after which no user would hold manage access (remove user, take role, remove manage access from a role, delete role) is refused: «keep at least one admin»; nothing changes. |
| AC-15 | US-06 | While no user holds manage access, the configured first-admin address signing in is put on (or kept on) the list under its Google name and given «Admin» (manage access only; created or reused). Otherwise the address grants nothing extra. |
| AC-16 | US-07 | A permission no module declares any more grants nothing; roles still listing it are flagged naming it; it cannot be added to a role; re-declared under the same key it grants again and the flag disappears. |
| AC-17 | US-08 | A permission taken away is refused on the user's next action, even if the page was opened while granted. |
| AC-18 | US-08 | A permission no module declares is never granted, admins included. |
| AC-19 | US-08 | Manage access grants no other permission. |
| AC-20 | US-09 | After sign-out or 7 days the browser must sign in again and sees no page or data; a signed-out session cannot be reused even if copied; other devices stay signed in; the user stays signed in to Google. |
| AC-21 | US-03 | An admin can correct a user's name; roles and sessions are kept; the email cannot be changed. |

`AC-22` and above in code comments belong to the scheduling stages, not identity (see
[scheduling decisions](../scheduling/decisions.md)).

## 10. Quality requirements and NFRs (old PRD §6, SAD §10)

| Aspect | Target | How it is checked | Status |
|---|---|---|---|
| Latency p95 — access check per request | ≤ 25 ms | `accessCheckMs` in production; k6 threshold `access_check p(95)<=25` from `Server-Timing` | Not met locally. The CI `load` job's k6 step is `continue-on-error: true`, so a crossed threshold does not fail a PR. Whether the target is `accessCheckMs` or `accessCheckMs − dbConnectMs` is undecided. |
| Latency p95 — sign-in completion | ≤ 800 ms | `signInCompleteMs` in production | No k6 scenario: it needs a Google test double that cannot be selected in production (pending in `e2e/load/identity.k6.js`). |
| Latency p95 — admin actions | ≤ 500 ms | k6 `http_req_duration{kind:admin}`; production request timing | In the (non-blocking) k6 job. |
| Availability — sign-in and access check | ≥ 99.5% monthly, excluding Google outages | Workers Analytics non-5xx share | Production measurement only; no alerts. |
| Revocation (QG-1) | 0 requests accepted after a removal or permission change | `apps/api/test/integration/identity/revocation.test.ts` | In CI (`pnpm test:integration`). |
| Session lifetime (QG-1) | ≤ 7 days absolute; 0 requests after sign-out or removal | `apps/api/test/integration/identity/sessions.test.ts` | In CI. |
| Fail closed (QG-1) | 100% refused when access cannot be determined | `apps/api/test/integration/identity/fail-closed.test.ts` | In CI. |
| Capacity headroom (QG-2) | latency targets hold at 100 users, 50 access roles | CI `load` job: `e2e/load/seed.ts` + `identity.k6.js`, k6 1.3.0 | Runs, non-blocking (see first row). Local Postgres is a lower bound; production `accessCheckMs` is the source of truth. |

## 11. Security and privacy (old PRD §6.1)

- **Classification:** confidential — identity decides who sees confidential data such as leave reasons.
- **Personal data:** each user's company email and name (the first admin's name comes from Google), access-role
  assignments and active sessions. No passwords, no sign-in history, no last-sign-in date. Refused attempts
  record nothing. Logs hold successful sign-ins only (`userId`).
- **Abuse cases accepted or handled:**
  - Personal, other-domain or unverified accounts → refused generically, nothing recorded (AC-02).
  - A company person not on the list learns the admins' names and emails (AC-03) — accepted.
  - A leaver keeps a working Google account or their mailbox is reassigned → removal on the last working day is
    a process rule; removal takes effect on the next action (AC-07).
  - A user grants themselves access → refused (AC-08). An admin can grant themselves any role — accepted.
  - Removing the last admin → refused (AC-14); the simultaneous two-admin race → accepted, recovered via the
    first admin or the runbook.
  - Stolen device → session ends within 7 days, on removal, or on sign-out even if copied (AC-07, AC-20).
  - Misspelled or renamed permission → refused for everyone; roles flagged (AC-16, AC-18).

## 12. Open points and accepted debt

Open:

- Launch labels for the seven permissions (old PRD §8 Q1): code uses the glossary wording.
- Offboarding checklist with HR — remove on the last working day, never reassign the mailbox before (old PRD §8 Q2).
- 25 ms access-check target: make the k6 step blocking once met; decide what is measured (Tech Lead).
- Google test double for the sign-in k6 scenario (Security Lead).
- Custom domain for `arv-web` and the sign-in Rate Limiting rule (Tech Lead; zone not decided).
- Runbook review by the Tech Lead.
- No test asserts that permission keys are unique across modules (only within identity,
  `modules/identity/src/permissions.test.ts`), although [ADR-0004](./adr/0004-declare-permissions-in-module-code-and-collect-them-in-the-host.md) promised one.

Closed: authentication source ([ADR-0003](./adr/0003-sign-in-with-google-oidc-and-server-side-sessions.md));
recovery runbook ([runbooks/identity.md](../../runbooks/identity.md), old PRD §8 Q4).

Accepted debt: no audit log; no enforced second factor; the two-admin race is not guarded; no alerting;
expired sessions purged lazily.
