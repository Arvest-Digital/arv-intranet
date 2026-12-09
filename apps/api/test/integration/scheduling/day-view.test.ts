import { env } from 'cloudflare:test';
import {
  DayViewByPerson as DayView,
  MyDayViewByPerson as MyDayView,
} from '@arv/contracts/scheduling';
import { ApiErrorBody } from '@arv/contracts/shared';
import {
  makeAccessRole,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makePublicHoliday,
  makeSession,
  makeUser,
  seedAccessRoles,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedPublicHolidays,
  seedSessions,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { calendarDateIn } from '@arv/kernel';
import { Schema } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, resetDb, withDb } from '../../helpers';

/**
 * T06 — the day view reads (openapi.yaml `getDayView`, `getMyDayView`; schedule-daily-view
 * AC-01, AC-03, AC-04, AC-12) through the real Worker. Every 200 body is decoded with its contract
 * schema, every error with `ApiErrorBody`. Redaction across every permission combination lives in
 * `redaction/matrix.test.ts`.
 */

beforeEach(resetDb);

const DAY_MS = 24 * 60 * 60 * 1000;

/** Today and its neighbours in the Worker's company time zone (wrangler `COMPANY_TIME_ZONE`). */
const day = (offset: number) => calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The Monday of the ISO week of `date`. */
const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
};

const call = (path: string, token?: string) =>
  api(path, { headers: token === undefined ? {} : { authorization: `Bearer ${token}` } });

const body = async <S extends Schema.Schema.AnyNoContext>(
  schema: S,
  res: Response,
): Promise<Schema.Schema.Type<S>> => Schema.decodeUnknownSync(schema)(await res.json());

const errorOf = async (res: Response) => (await body(ApiErrorBody, res)).error;

const THIS_MONDAY = () => mondayOf(day(0));
const NEXT_MONDAY = () => addDays(THIS_MONDAY(), 7);

/**
 * The AC-01 fixture: Ann has 40 contract hours over Monday to Friday, a 20-hours-per-week
 * allocation to Atlas from the start of the current week to next Wednesday, annual leave on next
 * Thursday and a public holiday on next Monday. Users: a board viewer, a planner, a leave-reasons
 * viewer, a plain user linked to Ann, and a plain user linked to nothing.
 */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser(),
      makeUser({ name: 'Test Planner' }),
      makeUser(),
      makeUser(),
      makeUser(),
    ]);
    const [viewer, planner, reasonsViewer, linked] = users.map((u) => u!);
    const [viewers, planners, reasons] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Board viewers', permissionKeys: ['scheduling:view-whole-board'] }),
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
      makeAccessRole({
        name: 'Leave readers',
        permissionKeys: ['scheduling:view-whole-board', 'scheduling:see-leave-reasons'],
      }),
    ]);
    await seedUserAccessRoles(db, [
      { userId: viewer!.id, accessRoleId: viewers!.id },
      { userId: planner!.id, accessRoleId: planners!.id },
      { userId: reasonsViewer!.id, accessRoleId: reasons!.id },
    ]);
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [token = '', plannerToken = '', reasonsToken = '', linkedToken = '', unlinkedToken = ''] =
      sessions.map((s) => s!.token);

    const monday = THIS_MONDAY();
    const nextMonday = NEXT_MONDAY();
    await seedPublicHolidays(db, [
      makePublicHoliday({ holidayDate: nextMonday, name: 'Test Holiday' }),
    ]);
    const [ann] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        userId: linked!.id,
        employmentStart: day(-400),
        lastChangedBy: planner!.id,
      }),
    ]);
    const [atlas, annual] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    const [work, leave] = await seedAllocations(db, [
      makeAllocation({
        employeeId: ann!.id,
        projectId: atlas!.id,
        segments: [
          {
            startsOn: monday,
            endsOn: addDays(nextMonday, 2),
            startsAtMinute: 540,
            endsAtMinute: 780,
          },
        ],
        lastChangedBy: planner!.id,
      }),
      makeAllocation({
        employeeId: ann!.id,
        projectId: annual!.id,
        segments: [
          {
            startsOn: addDays(nextMonday, 3),
            endsOn: addDays(nextMonday, 3),
            startsAtMinute: null,
            endsAtMinute: null,
          },
        ],
        lastChangedBy: planner!.id,
      }),
    ]);
    return {
      token,
      plannerToken,
      reasonsToken,
      linkedToken,
      unlinkedToken,
      ann: ann!,
      atlas: atlas!,
      annual: annual!,
      work: work!,
      leave: leave!,
    };
  });

/** [date offset from this Monday, state, allocated, capacity, away] per day of the AC-01 row. */
const AC01_DAYS: ReadonlyArray<readonly [number, string, number, number, boolean]> = [
  [0, 'partly-booked', 240, 480, false],
  [1, 'partly-booked', 240, 480, false],
  [2, 'partly-booked', 240, 480, false],
  [3, 'partly-booked', 240, 480, false],
  [4, 'partly-booked', 240, 480, false],
  [5, 'non-working', 0, 0, false],
  [6, 'non-working', 0, 0, false],
  // Next Monday: the public holiday.
  [7, 'non-working', 0, 0, false],
  [8, 'partly-booked', 240, 480, false],
  [9, 'partly-booked', 240, 480, false],
  // Next Thursday: the annual leave, a full day of capacity.
  [10, 'partly-booked', 480, 480, true],
  [11, 'free', 0, 480, false],
  [12, 'non-working', 0, 0, false],
  [13, 'non-working', 0, 0, false],
];

describe('GET /scheduling/day-view (AC-01, AC-03, AC-04)', () => {
  it('answers 200 with the AC-01 cells, week figures and bars, two weeks by default', async () => {
    const s = await setup();
    const res = await call('/scheduling/day-view', s.token);
    expect(res.status).toBe(200);
    const view = await body(DayView, res);

    const monday = THIS_MONDAY();
    expect(view.from).toBe(monday);
    expect(view.to).toBe(addDays(monday, 13));
    expect(view.weeks).toEqual([monday, NEXT_MONDAY()]);
    expect(view.days).toEqual(AC01_DAYS.map(([offset]) => addDays(monday, offset)));

    const row = view.rows.find((r) => r.employee.id === s.ann.id);
    expect(row).toBeDefined();
    expect(row!.employmentEnd).toBeNull();
    expect(row!.incomplete).toBe(false);
    expect(row!.workingDayStartMinute).toBe(540);
    expect(
      row!.days.map((d) => [
        d.date,
        d.state,
        d.allocatedMinutes,
        d.capacityMinutes,
        d.away,
        d.timeOverlap,
        d.workingHours,
      ]),
    ).toEqual(
      AC01_DAYS.map(([offset, state, allocated, capacity, away]) => [
        addDays(monday, offset),
        state,
        allocated,
        capacity,
        away,
        false,
        // Each day's window, 09:00–18:00 with the reserve hour (working-day-lunch ADR-0001 D1),
        // the leave day included; none on a weekend or the holiday.
        capacity > 0 ? { startMinute: 540, endMinute: 1080 } : null,
      ]),
    );
    expect(row!.weeks).toEqual([
      {
        weekStart: monday,
        state: 'partly-booked',
        allocatedMinutes: 1200,
        capacityMinutes: 2400,
        leaveDays: 0,
        overbookedDays: [],
        daysOver: [],
      },
      {
        weekStart: NEXT_MONDAY(),
        state: 'partly-booked',
        allocatedMinutes: 960,
        capacityMinutes: 1920,
        leaveDays: 1,
        overbookedDays: [],
        daysOver: [],
      },
    ]);
    // The allocation as one bar on its project row (a date range row: a piece per working day,
    // none on the holiday), the leave on the leave row as «away» with no type for this viewer.
    expect(row!.projects.map((r) => r.project.id)).toEqual([s.atlas.id]);
    const work = row!.projects[0]!.allocations.find((a) => a.id === s.work.id);
    expect(work).toMatchObject({
      project: { id: s.atlas.id, name: 'Atlas', type: 'client' },
      startsAt: { date: monday, minute: 540 },
      endsAt: { date: addDays(NEXT_MONDAY(), 2), minute: 780 },
      lastChangedBy: { name: 'Test Planner' },
    });
    expect(work!.pieces.map((p) => p.date)).toEqual([
      monday,
      addDays(monday, 1),
      addDays(monday, 2),
      addDays(monday, 3),
      addDays(monday, 4),
      addDays(NEXT_MONDAY(), 1),
      addDays(NEXT_MONDAY(), 2),
    ]);
    const leave = row!.leave.find((a) => a.id === s.leave.id);
    expect(leave).toMatchObject({ project: null });
  });

  it('sends each row its working-day start, null for an incomplete record (T17)', async () => {
    const s = await setup();
    await withDb((db) =>
      seedEmployeeRecords(db, [
        makeEmployeeRecord({
          fullName: 'Early Resource',
          employmentStart: day(-400),
          workingDayStartMinute: 480,
          lastChangedBy: s.ann.id,
        }),
        makeEmployeeRecord({
          fullName: 'Incomplete Resource',
          employmentStart: null,
          lastChangedBy: s.ann.id,
        }),
      ]),
    );
    const view = await body(DayView, await call('/scheduling/day-view', s.token));
    const startOf = (name: string) =>
      view.rows.find((r) => r.employee.fullName === name)?.workingDayStartMinute;
    expect(startOf('Ann Resource')).toBe(540);
    expect(startOf('Early Resource')).toBe(480);
    // An incomplete record has no working hours, as on the timeline.
    expect(startOf('Incomplete Resource')).toBeNull();
    // Each day carries its window from that start (working-day-lunch ADR-0001 D1).
    const hoursOf = (name: string) =>
      view.rows.find((r) => r.employee.fullName === name)?.days[0]?.workingHours;
    expect(hoursOf('Early Resource')).toEqual({ startMinute: 480, endMinute: 1020 });
    expect(hoursOf('Incomplete Resource')).toBeNull();
  });

  it('shows the leave type to a holder of see-leave-reasons (AC-01)', async () => {
    const s = await setup();
    const view = await body(DayView, await call('/scheduling/day-view', s.reasonsToken));
    const leave = view.rows[0]!.leave.find((a) => a.id === s.leave.id);
    expect(leave?.project).toEqual({ id: s.annual.id, name: 'Annual leave', type: 'leave' });
  });

  it('shows one to four weeks from the week of `from` (AC-02)', async () => {
    const s = await setup();
    for (const weeks of [1, 4]) {
      const res = await call(`/scheduling/day-view?from=${day(9)}&weeks=${weeks}`, s.plannerToken);
      expect(res.status).toBe(200);
      const view = await body(DayView, res);
      expect(view.from).toBe(mondayOf(day(9)));
      expect(view.days).toHaveLength(7 * weeks);
      expect(view.rows[0]!.weeks).toHaveLength(weeks);
    }
  });

  it.each([
    ['five weeks', () => 'weeks=5'],
    ['zero weeks', () => 'weeks=0'],
    ['more than 12 months back', () => `from=${day(-380)}&weeks=1`],
    ['ending more than 52 weeks ahead', () => `from=${day(52 * 7)}&weeks=2`],
  ])('answers 400 window_out_of_range for %s (AC-03)', async (_, query) => {
    const s = await setup();
    const res = await call(`/scheduling/day-view?${query()}`, s.token);
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toEqual({
      _tag: 'ValidationError',
      code: 'scheduling.window_out_of_range',
      message: 'The day view shows one to four weeks within 12 months back and 52 weeks ahead',
      details: { rules: ['window_out_of_range'] },
    });
  });

  it('answers 400 validation_failed for a malformed date or a fractional number of weeks', async () => {
    const s = await setup();
    for (const query of ['from=2026-13-01', 'weeks=1.5', 'teamId=nope']) {
      const res = await call(`/scheduling/day-view?${query}`, s.token);
      expect(res.status, query).toBe(400);
      expect((await errorOf(res)).code).toBe('platform.validation_failed');
    }
  });

  it('answers 403 without view-whole-board or edit-allocations (AC-04)', async () => {
    const s = await setup();
    for (const token of [s.linkedToken, s.unlinkedToken]) {
      const res = await call('/scheduling/day-view', token);
      expect(res.status).toBe(403);
      expect(await errorOf(res)).toMatchObject({
        _tag: 'Forbidden',
        code: 'scheduling.missing_permission',
      });
    }
  });

  it('answers 401 without a session', async () => {
    expect((await call('/scheduling/day-view')).status).toBe(401);
  });
});

describe('GET /scheduling/my-schedule/day-view (AC-04, AC-12)', () => {
  it('answers 200 with the own row and own leave type, without any board permission', async () => {
    const s = await setup();
    const res = await call('/scheduling/my-schedule/day-view', s.linkedToken);
    expect(res.status).toBe(200);
    const mine = await body(MyDayView, res);
    expect(mine.from).toBe(THIS_MONDAY());
    expect(mine.weeks).toHaveLength(2);
    expect(mine.days).toHaveLength(14);
    expect(mine.row.employee.id).toBe(s.ann.id);
    expect(mine.row.days.map((d) => [d.allocatedMinutes, d.away])).toEqual(
      AC01_DAYS.map(([, , allocated, , away]) => [allocated, away]),
    );
    const leave = mine.row.leave.find((a) => a.id === s.leave.id);
    expect(leave?.project).toEqual({ id: s.annual.id, name: 'Annual leave', type: 'leave' });
  });

  it('answers 404 not_a_resource for a login linked to no employee record (AC-04)', async () => {
    const s = await setup();
    const res = await call('/scheduling/my-schedule/day-view', s.unlinkedToken);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('scheduling.not_a_resource');
  });

  it('answers 400 window_out_of_range like the day view (AC-12)', async () => {
    const s = await setup();
    const res = await call('/scheduling/my-schedule/day-view?weeks=5', s.linkedToken);
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('scheduling.window_out_of_range');
  });

  it('answers 401 without a session', async () => {
    expect((await call('/scheduling/my-schedule/day-view')).status).toBe(401);
  });
});
