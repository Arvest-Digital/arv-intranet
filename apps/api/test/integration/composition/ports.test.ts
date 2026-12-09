import { env } from 'cloudflare:test';
import {
  makeAccessRole,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makeSession,
  makeUser,
  type SegmentSeed,
  seedAccessRoles,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedSessions,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { calendarDateIn } from '@arv/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, resetDb, withDb } from '../../helpers';

/**
 * T30 — the host's real composition root: the per-day rule on the weekly reads and permissions
 * read on every request (AC-14). Scheduling's host-wired `ScheduleReflowHook` and
 * `ProjectClosingHook` (ADR-0007) are covered through it in `scheduling/event-reflow.test.ts`.
 */

beforeEach(resetDb);

const DAY_MS = 24 * 60 * 60 * 1000;
const H = 60;

/** Today and its neighbours in the Worker's company time zone (wrangler `COMPANY_TIME_ZONE`). */
const day = (offset: number) => calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The Monday of the ISO week of `date`. */
const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
};

/** A Monday two weeks ahead: whole future weeks keep the weekly figures exact. */
const MONDAY = addDays(mondayOf(day(0)), 14);

const send = (method: string, path: string, token: string, json?: unknown) =>
  api(path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(json === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

type ErrorBody = { _tag: string; code: string; message: string; details?: unknown };
const errorOf = async (res: Response) => ((await res.json()) as { error: ErrorBody }).error;

const select = (text: string) => withDb(async (db) => (await db.execute(text)).rows);

/**
 * A manager (employee records), a holiday keeper, a project manager, a planner (edit-allocations)
 * and a keeper who also manages employee records, each with a session. Ann works Monday to Friday, 40 h a week; Pat works
 * Wednesday to Friday, 24 h a week. Atlas is an open client project.
 */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Manager' }),
      makeUser({ name: 'Test Keeper' }),
      makeUser({ name: 'Test Closer' }),
      makeUser({ name: 'Test Planner' }),
      makeUser({ name: 'Test Keeping Manager' }),
    ]);
    const [manager, keeper, closer, planner, keepingManager] = users.map((u) => u!);
    const [managers, keepers, closers, planners] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Managers', permissionKeys: ['org:manage-employee-records'] }),
      makeAccessRole({ name: 'Holiday keepers', permissionKeys: ['org:manage-holiday-list'] }),
      makeAccessRole({ name: 'Project managers', permissionKeys: ['projects:manage-projects'] }),
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
    ]);
    await seedUserAccessRoles(db, [
      { userId: manager!.id, accessRoleId: managers!.id },
      { userId: keeper!.id, accessRoleId: keepers!.id },
      { userId: closer!.id, accessRoleId: closers!.id },
      { userId: planner!.id, accessRoleId: planners!.id },
      { userId: keepingManager!.id, accessRoleId: keepers!.id },
      { userId: keepingManager!.id, accessRoleId: managers!.id },
    ]);
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [managerToken, keeperToken, closerToken, plannerToken, keepingManagerToken] =
      sessions.map((s) => s!.token);

    const [ann, pat] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        employmentStart: day(-400),
        lastChangedBy: manager!.id,
      }),
      makeEmployeeRecord({
        fullName: 'Pat Resource',
        contractMinutes: 24 * H,
        workingDays: [3, 4, 5],
        employmentStart: day(-400),
        lastChangedBy: manager!.id,
      }),
    ]);
    const [atlas] = await seedProjects(db, [makeProject({ name: 'Atlas' })]);
    return {
      tokens: {
        manager: managerToken!,
        keeper: keeperToken!,
        closer: closerToken!,
        planner: plannerToken!,
        keepingManager: keepingManagerToken!,
      },
      closer: closer!,
      planner: planner!,
      plannersRoleId: planners!.id,
      ann: ann!,
      pat: pat!,
      atlas: atlas!,
    };
  });

type Setup = Awaited<ReturnType<typeof setup>>;

const seedOn = (s: Setup, employeeId: string, segments: SegmentSeed[]) =>
  withDb(async (db) => {
    const [allocation] = await seedAllocations(db, [
      makeAllocation({ employeeId, projectId: s.atlas.id, segments, lastChangedBy: s.planner.id }),
    ]);
    return allocation!;
  });

// --- schedule-daily-view AC-07: one per-day rule on the weekly reads and the host-wired ports ----

/** Ann's week of MONDAY booked 8, 8, 16, 8 and 0 hours: 40 of 40, Wednesday 8 hours over. */
const WEDNESDAY = addDays(MONDAY, 2);

const seedDailyOverload = async (s: Setup) => {
  const [beacon] = await withDb((db) => seedProjects(db, [makeProject({ name: 'Beacon' })]));
  const base = await withDb(async (db) => {
    const [allocation] = await seedAllocations(db, [
      makeAllocation({
        employeeId: s.ann.id,
        projectId: beacon!.id,
        segments: [
          {
            startsOn: MONDAY,
            endsOn: addDays(MONDAY, 3),
            startsAtMinute: 540,
            endsAtMinute: 540 + 8 * H,
          },
        ],
        lastChangedBy: s.planner.id,
      }),
    ]);
    return allocation!;
  });
  const extra = await seedOn(s, s.ann.id, [
    { startsOn: WEDNESDAY, endsOn: WEDNESDAY, startsAtMinute: 540, endsAtMinute: 540 + 8 * H },
  ]);
  return { base, extra };
};

/** A board viewer whose login is Ann's, so the same user reads the board and their own schedule. */
const annAsViewer = (s: Setup) =>
  withDb(async (db) => {
    const [user] = await seedUsers(db, [makeUser({ name: 'Test Viewer' })]);
    const [role] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Viewers', permissionKeys: ['scheduling:view-whole-board'] }),
    ]);
    await seedUserAccessRoles(db, [{ userId: user!.id, accessRoleId: role!.id }]);
    const [session] = await seedSessions(db, [makeSession({ userId: user!.id })]);
    await db.execute(
      `UPDATE org.employee_records SET user_id = '${user!.id}' WHERE id = '${s.ann.id}'`,
    );
    return session!.token;
  });

type Cell = {
  weekStart: string;
  state: string;
  allocatedMinutes: number;
  capacityMinutes: number | null;
  overbookedDays?: string[];
  daysOver?: { date: string; overMinutes: number }[];
};

describe('a pre-existing daily overload on the weekly reads (schedule-daily-view AC-07)', () => {
  it('getBoard and getMySchedule show the «40/40» week overbooked, naming Wednesday', async () => {
    const s = await setup();
    await seedDailyOverload(s);
    const token = await annAsViewer(s);
    const overbooked = {
      weekStart: MONDAY,
      state: 'overbooked',
      allocatedMinutes: 40 * H,
      capacityMinutes: 40 * H,
      leaveDays: 0,
      overbookedDays: [WEDNESDAY],
      // design V3 «Wed +8h» (T34); over the window, 8 h + the 1 h reserve (working-day-lunch C2).
      daysOver: [
        { date: WEDNESDAY, capacityMinutes: 8 * H, allocatedMinutes: 16 * H, overMinutes: 7 * H },
      ],
    };

    const board = await send('GET', `/scheduling/board?from=${MONDAY}&weeks=2`, token);
    expect(board.status).toBe(200);
    const { rows } = (await board.json()) as {
      rows: { employee: { id: string }; cells: Cell[] }[];
    };
    const annRow = rows.find((r) => r.employee.id === s.ann.id);
    expect(annRow?.cells).toEqual([
      overbooked,
      {
        weekStart: addDays(MONDAY, 7),
        state: 'free',
        allocatedMinutes: 0,
        capacityMinutes: 40 * H,
        leaveDays: 0,
        overbookedDays: [],
        daysOver: [],
      },
    ]);

    const mine = await send('GET', `/scheduling/my-schedule?from=${MONDAY}&weeks=1`, token);
    expect(mine.status).toBe(200);
    expect(((await mine.json()) as { cells: Cell[] }).cells).toEqual([overbooked]);
  });

  it('the free list counts 8 free hours for the 8-8-16-8-0 week', async () => {
    const s = await setup();
    await seedDailyOverload(s);
    const token = await annAsViewer(s);

    const res = await send('GET', '/scheduling/free-list?weeks=3&minFreeHours=0', token);
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as {
      items: {
        employee: { id: string };
        freeMinutesPerWeek: { weekStart: string; minutes: number }[];
      }[];
    };
    const ann = items.find((i) => i.employee.id === s.ann.id);
    expect(ann?.freeMinutesPerWeek.find((w) => w.weekStart === MONDAY)).toEqual({
      weekStart: MONDAY,
      minutes: 8 * H,
    });
  });
});

describe('permissions read on every request (AC-14)', () => {
  it('changing the grants between two requests changes the outcome', async () => {
    const s = await setup();
    const allocation = (startsOn: string) => ({
      employeeId: s.ann.id,
      projectId: s.atlas.id,
      startsOn,
      startsAtMinute: 540,
      estimateMinutes: H,
    });

    const granted = await send(
      'POST',
      '/scheduling/allocations',
      s.tokens.planner,
      allocation(MONDAY),
    );
    expect(granted.status).toBe(201);

    // The role loses edit-allocations while the planner's session stays valid.
    await select(
      `DELETE FROM identity.user_access_roles WHERE user_id = '${s.planner.id}'
         AND access_role_id = '${s.plannersRoleId}'`,
    );
    const revoked = await send(
      'POST',
      '/scheduling/allocations',
      s.tokens.planner,
      allocation(addDays(MONDAY, 7)),
    );
    expect(revoked.status).toBe(403);
    expect(await errorOf(revoked)).toMatchObject({
      _tag: 'Forbidden',
      code: 'scheduling.missing_permission',
      details: { missingPermissions: ['scheduling:edit-allocations'] },
    });

    // And back: granted again, the next save goes through.
    await select(
      `INSERT INTO identity.user_access_roles (user_id, access_role_id)
       VALUES ('${s.planner.id}', '${s.plannersRoleId}')`,
    );
    const regranted = await send(
      'POST',
      '/scheduling/allocations',
      s.tokens.planner,
      allocation(addDays(MONDAY, 14)),
    );
    expect(regranted.status).toBe(201);
    expect(await select('SELECT id FROM scheduling.allocations')).toHaveLength(2);
  });
});
