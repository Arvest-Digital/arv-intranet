import { env } from 'cloudflare:test';
import {
  AllocationDetail,
  AllocationHistoryPage,
  AllocationRemovalResult,
  AllocationRuleViolations,
  AllocationSaveResult,
  AllocationTermsConflictDetails,
  AllocationTermsRuleViolations,
  PastChangeNeedsConfirmation,
} from '@arv/contracts/scheduling';
import { ApiErrorBody } from '@arv/contracts/shared';
import {
  makeAccessRole,
  makeEmployeeRecord,
  makeProject,
  makeSession,
  makeUser,
  seedAccessRoles,
  seedEmployeeRecords,
  seedProjects,
  seedSessions,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { calendarDateIn } from '@arv/kernel';
import { Schema } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, resetDb, withDb } from '../../helpers';

/**
 * Schedule-effort-allocations T08 — the write endpoints on start + estimate through the person's
 * queue (contracts/openapi.yaml `createAllocation`, `updateAllocation`, `removeAllocation`,
 * `bookLeave`; BRIEF AC-01, AC-03–AC-06, AC-17, AC-18, AC-20) through the real Worker and
 * Postgres. Every 2xx body is decoded with its contract schema, every error with `ApiErrorBody`
 * and its `details` with the schema its `code` names.
 */

beforeEach(resetDb);

const UNKNOWN_ID = '01933b8e-0000-7000-8000-00000000ffff';
const DAY_MS = 24 * 60 * 60 * 1000;
const H = 60;

/** Today and its neighbours in the Worker's company time zone (wrangler `COMPANY_TIME_ZONE`). */
const day = (offset: number) => calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
};

/**
 * Monday two weeks ahead and its week; Ann works 40 h Monday to Friday from 09:00, a 09:00–18:00
 * window with the reserve hour (working-day-lunch ADR-0001): a full day of work is 9 h.
 */
const MON = addDays(mondayOf(day(0)), 14);
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const FRI = addDays(MON, 4);
/** The Monday of last week: wholly before today. */
const PAST_MON = addDays(mondayOf(day(0)), -7);

const send = (method: string, path: string, token: string, json?: unknown) =>
  api(path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(json === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

const body = async <S extends Schema.Schema.AnyNoContext>(
  schema: S,
  res: Response,
): Promise<Schema.Schema.Type<S>> => Schema.decodeUnknownSync(schema)(await res.json());

const errorOf = async (res: Response) => (await body(ApiErrorBody, res)).error;

const detailsOf = <S extends Schema.Schema.AnyNoContext>(
  schema: S,
  error: { readonly details?: unknown },
): Schema.Schema.Type<S> => Schema.decodeUnknownSync(schema)(error.details);

const DAY = 9 * 60;

const piece = (date: string, startMinute = 540, endMinute = 1080) => ({
  date,
  startMinute,
  endMinute,
});

/**
 * Users: a planner (edit-allocations), a board viewer (no edit) and a planner who may also see
 * leave reasons. Ann works Monday to Friday, 40 h a week from 09:00, with no end; Bob starts in 40
 * days. Atlas and Beacon are open client projects, Gone closed yesterday, Sick leave is a
 * leave-type project.
 */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Planner' }),
      makeUser({ name: 'Test Viewer' }),
      makeUser({ name: 'Test Reasons Planner' }),
    ]);
    const [planner, viewer, reasonsPlanner] = users.map((u) => u!);
    const [planners, viewers, reasons] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
      makeAccessRole({ name: 'Board viewers', permissionKeys: ['scheduling:view-whole-board'] }),
      makeAccessRole({
        name: 'Leave planners',
        permissionKeys: ['scheduling:edit-allocations', 'scheduling:see-leave-reasons'],
      }),
    ]);
    await seedUserAccessRoles(db, [
      { userId: planner!.id, accessRoleId: planners!.id },
      { userId: viewer!.id, accessRoleId: viewers!.id },
      { userId: reasonsPlanner!.id, accessRoleId: reasons!.id },
    ]);
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [plannerToken = '', viewerToken = '', reasonsToken = ''] = sessions.map((s) => s!.token);

    const [ann, bob] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        employmentStart: day(-400),
        lastChangedBy: planner!.id,
      }),
      makeEmployeeRecord({
        fullName: 'Bob Resource',
        employmentStart: day(40),
        lastChangedBy: planner!.id,
      }),
    ]);
    const [atlas, beacon, gone, sick] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Beacon' }),
      makeProject({ name: 'Gone', closeDate: day(-1) }),
      makeProject({ name: 'Sick leave', type: 'leave' }),
    ]);
    return {
      plannerToken,
      viewerToken,
      reasonsToken,
      planner: planner!,
      ann: ann!,
      bob: bob!,
      atlas: atlas!,
      beacon: beacon!,
      gone: gone!,
      sick: sick!,
    };
  });

type Setup = Awaited<ReturnType<typeof setup>>;

/** Ann on Atlas, a full day (9 h) from Monday 09:00. */
const terms = (s: Setup, overrides: Record<string, unknown> = {}) => ({
  // Ordinary work: a create without a mode is by the clock (overtime D-07).
  byClock: false,
  employeeId: s.ann.id,
  projectId: s.atlas.id,
  startsOn: MON,
  startsAtMinute: 9 * H,
  estimateMinutes: DAY,
  ...overrides,
});

const create = (s: Setup, overrides: Record<string, unknown> = {}, token = s.plannerToken) =>
  send('POST', '/scheduling/allocations', token, terms(s, overrides));

const created = async (s: Setup, overrides: Record<string, unknown> = {}) => {
  const res = await create(s, overrides);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await body(AllocationSaveResult, res)).allocation;
};

const read = async (s: Setup, id: string) => {
  const res = await send('GET', `/scheduling/allocations/${id}`, s.plannerToken);
  expect(res.status).toBe(200);
  return body(AllocationDetail, res);
};

const history = async (s: Setup, id: string) =>
  (
    await body(
      AllocationHistoryPage,
      await send('GET', `/scheduling/allocations/${id}/history`, s.plannerToken),
    )
  ).items;

const kinds = async (s: Setup, id: string) => (await history(s, id)).map((item) => item.changeKind);

/** Creates and answers the save result: the allocation and the day parts it was cut into (D-22). */
const createdWithParts = async (s: Setup, overrides: Record<string, unknown> = {}) => {
  const res = await create(s, overrides);
  expect(res.status, await res.clone().text()).toBe(201);
  const saved = await body(AllocationSaveResult, res);
  return {
    allocation: saved.allocation,
    parts: saved.shifted.filter((m) => m.kind === 'created').map((m) => m.allocationId!),
  };
};

const countWork = () =>
  withDb(async (db) => {
    const { rows } = await db.execute<{ n: number }>(
      'SELECT count(*)::int AS n FROM scheduling.allocations WHERE estimate_minutes IS NOT NULL',
    );
    return rows[0]!.n;
  });

describe('POST /scheduling/allocations (AC-01, AC-03, AC-04, AC-18)', () => {
  it('answers 201 with Mon 10:00 + 20 h laid out to Wed 12:00 as one allocation per day, stamped by the planner (AC-01, D-22)', async () => {
    const s = await setup();
    const res = await create(s, { startsAtMinute: 10 * H, estimateMinutes: 20 * H, title: 'Spec' });
    expect(res.status).toBe(201);
    const saved = await body(AllocationSaveResult, res);
    expect(saved.allocation).toMatchObject({
      away: false,
      employee: { id: s.ann.id, fullName: 'Ann Resource' },
      project: { id: s.atlas.id, name: 'Atlas' },
      title: 'Spec',
      startsAt: { date: MON, minute: 600 },
      endsAt: { date: MON, minute: 1080 },
      estimateMinutes: 8 * H,
      pieces: [piece(MON, 600)],
      version: 1,
      lastChangedBy: { id: s.planner.id, name: 'Test Planner' },
    });
    // Tuesday and Wednesday are parts of the same split (D-22).
    expect(saved.shifted).toMatchObject([
      {
        kind: 'created',
        title: 'Spec',
        before: null,
        after: { startsAt: { date: TUE, minute: 540 }, endsAt: { date: TUE, minute: 1080 } },
      },
      {
        kind: 'created',
        title: 'Spec',
        before: null,
        after: { startsAt: { date: WED, minute: 540 }, endsAt: { date: WED, minute: 720 } },
      },
    ]);
    expect(await kinds(s, saved.allocation.id)).toEqual(['created']);
    const wed = await read(s, saved.shifted[1]!.allocationId!);
    expect(wed).toMatchObject({ estimateMinutes: 3 * H, pieces: [piece(WED, 540, 720)] });
    expect(await history(s, wed.id)).toMatchObject([
      { changeKind: 'created', splitOf: saved.allocation.id },
    ]);
  });

  it('splits the allocation its start falls inside and stores both parts with history (AC-03)', async () => {
    const s = await setup();
    // All on Monday, so no day cut comes in (D-22): A 09:00–15:00, X inserted at 12:00 for 2 h.
    const a = await created(s, { estimateMinutes: 6 * H, title: 'Feature' });
    const res = await create(s, {
      projectId: s.beacon.id,
      startsAtMinute: 12 * H,
      estimateMinutes: 2 * H,
    });
    expect(res.status).toBe(201);
    const { allocation: x, shifted } = await body(AllocationSaveResult, res);

    expect(x).toMatchObject({
      startsAt: { date: MON, minute: 720 },
      pieces: [piece(MON, 720, 840)],
    });
    expect(shifted.map((m) => m.kind)).toEqual(['split', 'created']);
    const [split, rest] = shifted;
    expect(split).toMatchObject({
      allocationId: a.id,
      title: 'Feature',
      after: { startsAt: { date: MON, minute: 540 }, endsAt: { date: MON, minute: 720 } },
    });
    expect(rest).toMatchObject({
      project: { id: s.atlas.id },
      title: 'Feature',
      before: null,
      after: { startsAt: { date: MON, minute: 840 }, endsAt: { date: MON, minute: 1020 } },
    });

    expect(await read(s, a.id)).toMatchObject({ estimateMinutes: 3 * H, version: 2 });
    const a2 = await read(s, rest!.allocationId!);
    expect(a2).toMatchObject({ estimateMinutes: 3 * H, title: 'Feature', version: 1 });
    expect((await history(s, a.id)).map((i) => [i.changeKind, i.splitOf])).toEqual([
      ['created', null],
      ['split', null],
    ]);
    // The rest's creation names the allocation it was split off from (D-06).
    expect(await history(s, a2.id)).toMatchObject([
      {
        changeKind: 'created',
        splitOf: a.id,
        project: { id: s.atlas.id },
        afterSpan: { title: 'Feature' },
      },
    ]);
  });

  it('never asks to confirm overbooking or a time overlap; the queue moves instead (AC-18)', async () => {
    const s = await setup();
    const full = await created(s);
    const res = await create(s, { projectId: s.beacon.id });
    expect(res.status).toBe(201);
    const { allocation, shifted } = await body(AllocationSaveResult, res);
    expect(allocation).toMatchObject({ pieces: [piece(MON)] });
    expect(shifted).toMatchObject([{ allocationId: full.id, kind: 'shifted', touchesPast: false }]);
    expect(await read(s, full.id)).toMatchObject({
      startsAt: { date: TUE, minute: 540 },
      endsAt: { date: TUE, minute: 1080 },
    });
  });

  it('asks to confirm a create touching days before today, saves nothing, then saves it (AC-06)', async () => {
    const s = await setup();
    const refused = await create(s, { startsOn: PAST_MON });
    expect(refused.status).toBe(409);
    const error = await errorOf(refused);
    expect(error).toMatchObject({
      _tag: 'ConfirmationRequired',
      code: 'scheduling.past_change_needs_confirmation',
    });
    expect(detailsOf(PastChangeNeedsConfirmation, error).affected).toMatchObject([
      { kind: 'created', before: null, touchesPast: true, project: { id: s.atlas.id } },
    ]);
    expect(await countWork()).toBe(0);

    const confirmed = await create(s, { startsOn: PAST_MON, confirmPast: true });
    expect(confirmed.status).toBe(201);
    expect(await countWork()).toBe(1);
  });

  it('refuses a closed project with 409 and a leave-type project with 400 (AC-11, T05)', async () => {
    const s = await setup();
    const closed = await create(s, { projectId: s.gone.id });
    expect(closed.status).toBe(409);
    expect((await errorOf(closed)).code).toBe('scheduling.project_closed');

    const leave = await create(s, { projectId: s.sick.id });
    expect(leave.status).toBe(400);
    const error = await errorOf(leave);
    expect(error.code).toBe('scheduling.invalid_allocation');
    expect(detailsOf(AllocationTermsRuleViolations, error).rules).toEqual([
      'work_on_leave_project',
    ]);
  });

  it('refuses off-step values with every rule named, and a start before the employment start', async () => {
    const s = await setup();
    const offStep = await create(s, { startsAtMinute: 545, estimateMinutes: 50 });
    expect(offStep.status).toBe(400);
    expect(detailsOf(AllocationTermsRuleViolations, await errorOf(offStep)).rules).toEqual([
      'start_off_quarter_hour',
      'estimate_off_quarter_hour',
    ]);

    const early = await create(s, { employeeId: s.bob.id });
    expect(early.status).toBe(400);
    expect((await errorOf(early)).code).toBe('scheduling.outside_employment_period');
  });

  it('refuses the old date range body with 400 platform.validation_failed', async () => {
    const s = await setup();
    const res = await send('POST', '/scheduling/allocations', s.plannerToken, {
      ...terms(s),
      endsOn: FRI,
    });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('platform.validation_failed');
  });

  it('answers 404 for an unknown project or resource, 403 for a viewer, 401 without a session', async () => {
    const s = await setup();
    expect((await create(s, { projectId: UNKNOWN_ID })).status).toBe(404);
    expect((await create(s, { employeeId: UNKNOWN_ID })).status).toBe(404);
    const viewer = await create(s, {}, s.viewerToken);
    expect(viewer.status).toBe(403);
    expect((await errorOf(viewer)).code).toBe('scheduling.missing_permission');
    const anonymous = await api('/scheduling/allocations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(terms(s)),
    });
    expect(anonymous.status).toBe(401);
  });
});

describe('PATCH /scheduling/allocations/:id (AC-04, AC-06, AC-16, AC-17)', () => {
  it('grows an estimate and pushes the contiguous chain, each moved one shifted in history (AC-04)', async () => {
    const s = await setup();
    const a = await created(s);
    const b = await created(s, { projectId: s.beacon.id, startsOn: TUE });
    const c = await created(s, { startsOn: FRI });

    const res = await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, {
      version: 1,
      estimateMinutes: 2 * DAY,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const { allocation, shifted } = await body(AllocationSaveResult, res);
    // The growth lands on Tuesday as a new day part (D-22); B is pushed to Wednesday.
    expect(allocation).toMatchObject({ version: 2, pieces: [piece(MON)] });
    expect(shifted.map((m) => m.kind)).toEqual(['created', 'shifted']);
    expect(shifted[0]).toMatchObject({ after: { startsAt: { date: TUE, minute: 540 } } });
    expect(shifted[1]!.allocationId).toBe(b.id);
    expect(await read(s, b.id)).toMatchObject({ startsAt: { date: WED }, version: 2 });
    expect(await read(s, c.id)).toMatchObject({ startsAt: { date: FRI }, version: 1 });
    expect(await kinds(s, b.id)).toEqual(['created', 'shifted']);
  });

  it('changes a title alone, and clears it with null (AC-16)', async () => {
    const s = await setup();
    const a = await created(s, { title: 'Draft' });
    const renamed = await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, {
      version: 1,
      title: null,
    });
    expect(renamed.status).toBe(200);
    expect((await body(AllocationSaveResult, renamed)).allocation).toMatchObject({
      title: null,
      version: 2,
    });
  });

  it('lists every allocation a past change moves, then saves it with confirmPast (D-10, AC-06)', async () => {
    const s = await setup();
    const a = await created(s, { startsOn: PAST_MON, confirmPast: true });
    const b = await created(s, {
      startsOn: addDays(PAST_MON, 1),
      projectId: s.beacon.id,
      confirmPast: true,
    });
    const change = { version: 1, estimateMinutes: 2 * DAY };
    const refused = await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, change);
    expect(refused.status).toBe(409);
    const { affected } = detailsOf(PastChangeNeedsConfirmation, await errorOf(refused));
    // A's growth is a new day part on Tuesday (D-22).
    expect(affected.map((m) => m.kind)).toEqual(['changed', 'created', 'shifted']);
    expect(affected[0]!.allocationId).toBe(a.id);
    expect(affected[2]!.allocationId).toBe(b.id);
    expect(await read(s, b.id)).toMatchObject({ version: 1 });

    const saved = await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, {
      ...change,
      confirmPast: true,
    });
    expect(saved.status).toBe(200);
    expect(await read(s, b.id)).toMatchObject({
      startsAt: { date: addDays(PAST_MON, 2) },
      version: 2,
    });
  });

  it('answers a stale version with 409 and the current values, who changed them (AC-17)', async () => {
    const s = await setup();
    const a = await created(s);
    await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, {
      version: 1,
      title: 'First',
    });
    const res = await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, {
      version: 1,
      estimateMinutes: 4 * H,
    });
    expect(res.status).toBe(409);
    const error = await errorOf(res);
    expect(error).toMatchObject({
      code: 'scheduling.version_conflict',
      message: 'Test Planner changed this allocation meanwhile',
    });
    expect(detailsOf(AllocationTermsConflictDetails, error).current).toMatchObject({
      id: a.id,
      version: 2,
      title: 'First',
      estimateMinutes: DAY,
    });
  });

  it('refuses an end date for work, a closed project, an unknown id, a viewer and no version', async () => {
    const s = await setup();
    const a = await created(s);
    const end = await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, {
      version: 1,
      endsOn: WED,
    });
    expect(end.status).toBe(400);
    expect(detailsOf(AllocationTermsRuleViolations, await errorOf(end)).rules).toEqual([
      'end_date_on_work',
    ]);
    expect(
      (await send('PATCH', `/scheduling/allocations/${UNKNOWN_ID}`, s.plannerToken, { version: 1 }))
        .status,
    ).toBe(404);
    expect(
      (await send('PATCH', `/scheduling/allocations/${a.id}`, s.viewerToken, { version: 1 }))
        .status,
    ).toBe(403);
    expect(
      (await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, { title: 'x' }))
        .status,
    ).toBe(400);
  });
});

describe('DELETE /scheduling/allocations/:id (AC-05, AC-06)', () => {
  it('removes it whole and pulls the contiguous chain back; the history keeps the removal (AC-05)', async () => {
    const s = await setup();
    // On one day: a manual pull never crosses a day (D-22). A 09–12, B 12–15, a gap, C 16–17.
    const a = await created(s, { estimateMinutes: 3 * H });
    const b = await created(s, {
      projectId: s.beacon.id,
      startsAtMinute: 12 * H,
      estimateMinutes: 3 * H,
    });
    const c = await created(s, { startsAtMinute: 16 * H, estimateMinutes: H });

    const res = await send('DELETE', `/scheduling/allocations/${a.id}?version=1`, s.plannerToken);
    expect(res.status).toBe(200);
    const removed = await body(AllocationRemovalResult, res);
    expect(removed.allocationId).toBe(a.id);
    expect(removed.shifted.map((m) => [m.allocationId, m.kind])).toEqual([[b.id, 'shifted']]);
    expect(await read(s, b.id)).toMatchObject({ startsAt: { date: MON, minute: 540 } });
    expect(await read(s, c.id)).toMatchObject({
      startsAt: { date: MON, minute: 960 },
      version: 1,
    });
    expect(await kinds(s, a.id)).toEqual(['created', 'removed']);
    expect((await send('GET', `/scheduling/allocations/${a.id}`, s.plannerToken)).status).toBe(404);
  });

  it('asks to confirm removing one that ran before today, then removes it (AC-06)', async () => {
    const s = await setup();
    const a = await created(s, { startsOn: PAST_MON, confirmPast: true });
    const refused = await send(
      'DELETE',
      `/scheduling/allocations/${a.id}?version=1`,
      s.plannerToken,
    );
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe('scheduling.past_change_needs_confirmation');
    const removed = await send(
      'DELETE',
      `/scheduling/allocations/${a.id}?version=1&confirmPast=true`,
      s.plannerToken,
    );
    expect(removed.status).toBe(200);
  });

  it('answers a stale version with 409, a missing version with 400, a viewer with 403', async () => {
    const s = await setup();
    const a = await created(s);
    const stale = await send('DELETE', `/scheduling/allocations/${a.id}?version=2`, s.plannerToken);
    expect(stale.status).toBe(409);
    expect(detailsOf(AllocationTermsConflictDetails, await errorOf(stale)).current.version).toBe(1);
    expect((await send('DELETE', `/scheduling/allocations/${a.id}`, s.plannerToken)).status).toBe(
      400,
    );
    expect(
      (await send('DELETE', `/scheduling/allocations/${a.id}?version=1`, s.viewerToken)).status,
    ).toBe(403);
  });
});

describe('leave (D-11, AC-20)', () => {
  const book = (s: Setup, startsOn: string, endsOn: string, token = s.plannerToken) =>
    send('POST', '/scheduling/leave', token, {
      employeeId: s.ann.id,
      projectId: s.sick.id,
      startsOn,
      endsOn,
    });

  it('books leave over work and reflows the work around it, redacted for the booker (AC-20)', async () => {
    const s = await setup();
    const { parts } = await createdWithParts(s, { estimateMinutes: 2 * DAY });
    const tue = parts[0]!;
    const res = await book(s, TUE, TUE);
    expect(res.status, await res.clone().text()).toBe(201);
    const saved = await body(AllocationSaveResult, res);
    expect(saved.allocation).toMatchObject({
      away: true,
      project: null,
      startsOn: TUE,
      endsOn: TUE,
      version: 1,
    });
    // The Tuesday part (D-22) moves to Wednesday.
    expect(saved.shifted).toMatchObject([{ allocationId: tue, kind: 'shifted' }]);
    expect(await read(s, tue)).toMatchObject({ estimateMinutes: DAY, pieces: [piece(WED)] });
    expect(await kinds(s, tue)).toEqual(['created', 'reflowed']);

    const shown = await body(AllocationSaveResult, await book(s, FRI, FRI, s.reasonsToken));
    expect(shown.allocation).toMatchObject({ project: { id: s.sick.id, name: 'Sick leave' } });
  });

  it('moves leave by whole days and removes it, the work flowing back each time', async () => {
    const s = await setup();
    const { parts } = await createdWithParts(s, { estimateMinutes: 2 * DAY });
    const tue = parts[0]!;
    const leave = (await body(AllocationSaveResult, await book(s, WED, WED))).allocation;

    const moved = await send('PATCH', `/scheduling/allocations/${leave.id}`, s.plannerToken, {
      version: 1,
      startsOn: TUE,
      endsOn: TUE,
    });
    expect(moved.status, await moved.clone().text()).toBe(200);
    expect(await read(s, tue)).toMatchObject({ pieces: [piece(WED)] });

    const timed = await send('PATCH', `/scheduling/allocations/${leave.id}`, s.plannerToken, {
      version: 2,
      estimateMinutes: 60,
    });
    expect(timed.status).toBe(400);
    expect(detailsOf(AllocationRuleViolations, await errorOf(timed)).rules).toEqual([
      'interval_on_leave',
    ]);

    const removed = await send(
      'DELETE',
      `/scheduling/allocations/${leave.id}?version=2`,
      s.plannerToken,
    );
    expect(removed.status).toBe(200);
    expect(await read(s, tue)).toMatchObject({ pieces: [piece(TUE)] });
  });

  it('asks to confirm leave before today, booking, moving and removing it (ADR-0003 «Drop»)', async () => {
    const s = await setup();
    const refused = await book(s, PAST_MON, PAST_MON);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe('scheduling.past_change_needs_confirmation');

    const booked = await send('POST', '/scheduling/leave', s.plannerToken, {
      employeeId: s.ann.id,
      projectId: s.sick.id,
      startsOn: PAST_MON,
      endsOn: addDays(PAST_MON, 1),
      confirmPast: true,
    });
    expect(booked.status, await booked.clone().text()).toBe(201);
    const leave = (await body(AllocationSaveResult, booked)).allocation;

    const shorten = { version: 1, startsOn: PAST_MON, endsOn: PAST_MON };
    const moveRefused = await send(
      'PATCH',
      `/scheduling/allocations/${leave.id}`,
      s.plannerToken,
      shorten,
    );
    expect((await errorOf(moveRefused)).code).toBe('scheduling.past_change_needs_confirmation');
    const moved = await send('PATCH', `/scheduling/allocations/${leave.id}`, s.plannerToken, {
      ...shorten,
      confirmPast: true,
    });
    expect(moved.status, await moved.clone().text()).toBe(200);

    const removeRefused = await send(
      'DELETE',
      `/scheduling/allocations/${leave.id}?version=2`,
      s.plannerToken,
    );
    expect((await errorOf(removeRefused)).code).toBe('scheduling.past_change_needs_confirmation');
    const removed = await send(
      'DELETE',
      `/scheduling/allocations/${leave.id}?version=2&confirmPast=true`,
      s.plannerToken,
    );
    expect(removed.status).toBe(200);
  });

  it('refuses a project that is not leave with 400 and a viewer with 403', async () => {
    const s = await setup();
    const notLeave = await send('POST', '/scheduling/leave', s.plannerToken, {
      employeeId: s.ann.id,
      projectId: s.atlas.id,
      startsOn: TUE,
      endsOn: TUE,
    });
    expect(notLeave.status).toBe(400);
    expect((await errorOf(notLeave)).code).toBe('scheduling.not_a_leave_project');
    expect((await book(s, TUE, TUE, s.viewerToken)).status).toBe(403);
  });
});
