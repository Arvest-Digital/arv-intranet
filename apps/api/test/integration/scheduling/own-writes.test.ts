import { env } from 'cloudflare:test';
import {
  AllocationDetail,
  AllocationHistoryPage,
  AllocationRemovalResult,
  AllocationSaveResult,
  GestureStepTable,
  LayoutPreview,
  MyScheduleByPerson,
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
 * own-schedule-editing T06 — an employee without edit-allocations writes their own work over HTTP
 * (BRIEF AC-01–AC-08, AC-12; ADR-0001) through the real Worker and Postgres: change, remove, the
 * gesture outcomes and the layout preview of their own work answer as for a planner; a foreign,
 * missing or leave allocation answers 403 `scheduling.missing_permission`, the same for each, and
 * writes nothing. Creating needs membership of the project (T04): a member creates on it, anyone
 * else is refused. Unit coverage of the policy itself is in
 * `modules/scheduling/src/application/allocations.test.ts` (T05).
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
 * Monday two weeks ahead; everyone works 40 h Monday to Friday from 09:00, a 09:00–18:00 window
 * with the reserve hour (working-day-lunch ADR-0001).
 */
const MON = addDays(mondayOf(day(0)), 14);
const TUE = addDays(MON, 1);
const THU = addDays(MON, 3);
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

const expectDenied = async (res: Response) => {
  expect(res.status, await res.clone().text()).toBe(403);
  expect(await errorOf(res)).toMatchObject({
    _tag: 'Forbidden',
    code: 'scheduling.missing_permission',
  });
};

/**
 * A planner (edit-allocations); Olena, an employee with no permission whose login is linked to her
 * record; a user linked to no record. Ann is someone else. Atlas and Beacon are open client
 * projects, Sick leave a leave type.
 */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Planner' }),
      makeUser({ name: 'Test Owner' }),
      makeUser({ name: 'Test Stranger' }),
    ]);
    const [planner, owner] = users.map((u) => u!);
    const [planners] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
    ]);
    await seedUserAccessRoles(db, [{ userId: planner!.id, accessRoleId: planners!.id }]);
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [plannerToken = '', ownerToken = '', strangerToken = ''] = sessions.map((s) => s!.token);

    const [olena, ann] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Olena Owner',
        userId: owner!.id,
        employmentStart: day(-400),
        lastChangedBy: planner!.id,
      }),
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        employmentStart: day(-400),
        lastChangedBy: planner!.id,
      }),
    ]);
    const [atlas, beacon, sick] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Beacon' }),
      makeProject({ name: 'Sick leave', type: 'leave' }),
    ]);
    return {
      plannerToken,
      ownerToken,
      strangerToken,
      owner: owner!,
      olena: olena!,
      ann: ann!,
      atlas: atlas!,
      beacon: beacon!,
      sick: sick!,
    };
  });

type Setup = Awaited<ReturnType<typeof setup>>;

/**
 * Makes `employeeId` a member of `projectId` (own-schedule-editing T04). Straight into the table:
 * the members routes are covered in `projects/members.test.ts`, and this setup has no manager.
 */
const addMember = (projectId: string, employeeId: string, addedBy: string) =>
  withDb((db) =>
    db.execute(
      `INSERT INTO projects.project_members (project_id, employee_id, added_by)
       VALUES ('${projectId}', '${employeeId}', '${addedBy}')`,
    ),
  );

/**
 * A full day (9 h, the whole window) from Monday 09:00 on Atlas, for Olena unless overridden: a
 * queue of full days is contiguous, so a removal pulls the next one back.
 */
const terms = (s: Setup, overrides: Record<string, unknown> = {}) => ({
  // Ordinary work: a create without a mode is by the clock (overtime D-07).
  byClock: false,
  employeeId: s.olena.id,
  projectId: s.atlas.id,
  startsOn: MON,
  startsAtMinute: 9 * H,
  estimateMinutes: 9 * H,
  ...overrides,
});

/** Booked by the planner. */
const created = async (s: Setup, overrides: Record<string, unknown> = {}) => {
  const res = await send('POST', '/scheduling/allocations', s.plannerToken, terms(s, overrides));
  expect(res.status, await res.clone().text()).toBe(201);
  return (await body(AllocationSaveResult, res)).allocation;
};

const bookedLeave = async (s: Setup) => {
  const res = await send('POST', '/scheduling/leave', s.plannerToken, {
    employeeId: s.olena.id,
    projectId: s.sick.id,
    startsOn: FRI,
    endsOn: FRI,
  });
  expect(res.status, await res.clone().text()).toBe(201);
  return (await body(AllocationSaveResult, res)).allocation;
};

/** As the planner reads it: the version tells whether anything was written. */
const read = async (s: Setup, id: string) => {
  const res = await send('GET', `/scheduling/allocations/${id}`, s.plannerToken);
  expect(res.status).toBe(200);
  return body(AllocationDetail, res);
};

const countWork = () =>
  withDb(async (db) => {
    const { rows } = await db.execute<{ n: number }>(
      'SELECT count(*)::int AS n FROM scheduling.allocations WHERE estimate_minutes IS NOT NULL',
    );
    return rows[0]!.n;
  });

const gestures = (id: string, token: string) =>
  send(
    'GET',
    `/scheduling/allocations/${id}/gesture-outcomes?kind=move&scale=day&from=${MON}&weeks=1`,
    token,
  );

const previewChange = (id: string, token: string) =>
  send(
    'GET',
    `/scheduling/layout-preview?allocationId=${id}&startsOn=${TUE}&startsAtMinute=540&estimateMinutes=480`,
    token,
  );

describe('an employee writes their own work (AC-01, AC-02, AC-05, AC-09)', () => {
  it('moves, resizes and retitles it; only their queue moves, and history names them', async () => {
    const s = await setup();
    const a = await created(s);
    const b = await created(s, { startsOn: TUE, projectId: s.beacon.id });
    const annsWork = await created(s, { employeeId: s.ann.id });

    const moved = await send('PATCH', `/scheduling/allocations/${a.id}`, s.ownerToken, {
      version: 1,
      startsOn: TUE,
      estimateMinutes: 4 * H,
      title: 'Spec',
    });
    expect(moved.status, await moved.clone().text()).toBe(200);
    const saved = await body(AllocationSaveResult, moved);
    expect(saved.allocation).toMatchObject({
      id: a.id,
      title: 'Spec',
      estimateMinutes: 4 * H,
      startsAt: { date: TUE, minute: 540 },
      version: 2,
      lastChangedBy: { id: s.owner.id },
    });
    // B, pushed to Tue 13:00, is cut at its day's end (D-22): its last 4 h a new part Wednesday.
    expect(saved.shifted.map((m) => m.kind)).toEqual(['split', 'created']);
    expect(saved.shifted[0]!.allocationId).toBe(b.id);
    expect(await read(s, annsWork.id)).toMatchObject({ version: 1 });

    // Their own allocation's history, read as them, names them as the changer (AC-09).
    const history = await send('GET', `/scheduling/allocations/${a.id}/history`, s.ownerToken);
    expect(history.status).toBe(200);
    expect((await body(AllocationHistoryPage, history)).items.at(-1)).toMatchObject({
      changeKind: 'changed',
      changedBy: { id: s.owner.id },
    });
  });

  it('removes it and pulls the chain back', async () => {
    const s = await setup();
    // On one day: a manual pull never crosses a day (D-22).
    const a = await created(s, { estimateMinutes: 4 * H });
    const b = await created(s, { startsAtMinute: 13 * H, estimateMinutes: 4 * H });
    const removed = await send('DELETE', `/scheduling/allocations/${a.id}?version=1`, s.ownerToken);
    expect(removed.status, await removed.clone().text()).toBe(200);
    const result = await body(AllocationRemovalResult, removed);
    expect(result.allocationId).toBe(a.id);
    expect(result.shifted.map((m) => m.allocationId)).toEqual([b.id]);
    expect(await read(s, b.id)).toMatchObject({ startsAt: { date: MON } });
  });

  it('gets the gesture outcomes and the layout preview of it', async () => {
    const s = await setup();
    const a = await created(s);
    const table = await gestures(a.id, s.ownerToken);
    expect(table.status, await table.clone().text()).toBe(200);
    expect(await body(GestureStepTable, table)).toMatchObject({ allocationId: a.id, version: 1 });

    const preview = await previewChange(a.id, s.ownerToken);
    expect(preview.status, await preview.clone().text()).toBe(200);
    expect(await body(LayoutPreview, preview)).toMatchObject({
      startsAt: { date: TUE, minute: 540 },
      endsAt: { date: TUE, minute: 1020 },
    });
  });

  it('asks the same past confirmation as a planner, saving nothing until confirmed (AC-06)', async () => {
    const s = await setup();
    const a = await created(s, { startsOn: PAST_MON, confirmPast: true });
    const change = { version: 1, title: 'Looked back' };
    const refused = await send('PATCH', `/scheduling/allocations/${a.id}`, s.ownerToken, change);
    expect(refused.status).toBe(409);
    const error = await errorOf(refused);
    expect(error.code).toBe('scheduling.past_change_needs_confirmation');
    expect(Schema.decodeUnknownSync(PastChangeNeedsConfirmation)(error.details)).toMatchObject({
      affected: [{ allocationId: a.id, kind: 'changed' }],
    });
    expect(await read(s, a.id)).toMatchObject({ version: 1, title: null });

    const saved = await send('PATCH', `/scheduling/allocations/${a.id}`, s.ownerToken, {
      ...change,
      confirmPast: true,
    });
    expect(saved.status).toBe(200);
    expect(await read(s, a.id)).toMatchObject({ version: 2, title: 'Looked back' });
  });
});

describe('an employee creates their own work on a member project (AC-03, AC-04)', () => {
  it('201: previews and books it for themselves, history naming them', async () => {
    const s = await setup();
    await addMember(s.atlas.id, s.olena.id, s.owner.id);

    const preview = await send(
      'GET',
      `/scheduling/layout-preview?employeeId=${s.olena.id}&projectId=${s.atlas.id}&startsOn=${MON}&startsAtMinute=540&estimateMinutes=540`,
      s.ownerToken,
    );
    expect(preview.status, await preview.clone().text()).toBe(200);

    const res = await send('POST', '/scheduling/allocations', s.ownerToken, terms(s));
    expect(res.status, await res.clone().text()).toBe(201);
    const saved = (await body(AllocationSaveResult, res)).allocation;
    expect(saved).toMatchObject({
      startsAt: { date: MON, minute: 540 },
      estimateMinutes: 9 * H,
      version: 1,
      lastChangedBy: { id: s.owner.id },
    });
    expect(await read(s, saved.id)).toMatchObject({ version: 1 });
    expect(await countWork()).toBe(1);
  });
});

describe("what isn't theirs is refused alike, nothing written (AC-04, AC-07, AC-08)", () => {
  it('answers 403 for a foreign, a missing and their own leave allocation, on every write path', async () => {
    const s = await setup();
    const foreign = await created(s, { employeeId: s.ann.id });
    const leave = await bookedLeave(s);
    for (const id of [foreign.id, UNKNOWN_ID, leave.id]) {
      // A wrong version would answer 409 if the ownership check came later.
      await expectDenied(
        await send('PATCH', `/scheduling/allocations/${id}`, s.ownerToken, {
          version: 9,
          startsOn: TUE,
        }),
      );
      await expectDenied(
        await send('DELETE', `/scheduling/allocations/${id}?version=9`, s.ownerToken),
      );
      await expectDenied(await gestures(id, s.ownerToken));
      if (id !== leave.id) await expectDenied(await previewChange(id, s.ownerToken));
    }
    expect(await read(s, foreign.id)).toMatchObject({ version: 1 });
    expect(await read(s, leave.id)).toMatchObject({ version: 1 });
  });

  it('refuses leave bookings and creates for someone else or on a project they are no member of', async () => {
    const s = await setup();
    await expectDenied(
      await send('POST', '/scheduling/leave', s.ownerToken, {
        employeeId: s.olena.id,
        projectId: s.sick.id,
        startsOn: THU,
        endsOn: THU,
      }),
    );
    // Olena is a member of Beacon only: Atlas is refused for her, Beacon for Ann (someone else).
    await addMember(s.beacon.id, s.olena.id, s.owner.id);
    for (const overrides of [{}, { employeeId: s.ann.id, projectId: s.beacon.id }]) {
      await expectDenied(
        await send('POST', '/scheduling/allocations', s.ownerToken, terms(s, overrides)),
      );
      const { employeeId, projectId } = terms(s, overrides);
      await expectDenied(
        await send(
          'GET',
          `/scheduling/layout-preview?employeeId=${employeeId}&projectId=${projectId}&startsOn=${MON}&startsAtMinute=540&estimateMinutes=480`,
          s.ownerToken,
        ),
      );
    }
    expect(await countWork()).toBe(0);
  });

  it('refuses a login linked to no employee record', async () => {
    const s = await setup();
    const a = await created(s);
    await expectDenied(
      await send('PATCH', `/scheduling/allocations/${a.id}`, s.strangerToken, {
        version: 1,
        title: 'Not mine',
      }),
    );
    await expectDenied(await gestures(a.id, s.strangerToken));
    expect(await read(s, a.id)).toMatchObject({ version: 1, title: null });
  });
});

describe('planners and the own reads (AC-03, AC-12, AC-13)', () => {
  it('lets a planner book anyone on any project, members or not', async () => {
    const s = await setup();
    const a = await created(s, { projectId: s.beacon.id });
    const changed = await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, {
      version: 1,
      startsOn: TUE,
    });
    expect(changed.status).toBe(200);
  });

  it('tells the owner they may edit, offering no project before they are a member of one', async () => {
    const s = await setup();
    const res = await send('GET', '/scheduling/my-schedule', s.ownerToken);
    expect(res.status).toBe(200);
    expect(await body(MyScheduleByPerson, res)).toMatchObject({
      canEdit: true,
      projectOptions: [],
    });
  });

  it('offers the owner their open member projects by name, never leave (AC-03)', async () => {
    const s = await setup();
    await addMember(s.beacon.id, s.olena.id, s.owner.id);
    await addMember(s.atlas.id, s.olena.id, s.owner.id);
    await addMember(s.sick.id, s.olena.id, s.owner.id);
    await addMember(s.atlas.id, s.ann.id, s.owner.id);
    const res = await send('GET', '/scheduling/my-schedule', s.ownerToken);
    expect(res.status).toBe(200);
    expect((await body(MyScheduleByPerson, res)).projectOptions).toEqual([
      { id: s.atlas.id, name: 'Atlas', type: 'client', closeDate: null },
      { id: s.beacon.id, name: 'Beacon', type: 'client', closeDate: null },
    ]);
  });
});
