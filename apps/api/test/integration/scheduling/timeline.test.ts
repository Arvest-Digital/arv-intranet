import { env } from 'cloudflare:test';
import {
  DayViewByPerson as DayView,
  MyDayViewByPerson as MyDayView,
  MyTimelineByPerson as MyTimeline,
  TimelineByPerson as Timeline,
} from '@arv/contracts/scheduling';
import { ApiErrorBody } from '@arv/contracts/shared';
import {
  makeAccessRole,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makePublicHoliday,
  makeSession,
  makeTeam,
  makeUser,
  seedAccessRoles,
  seedAllocations,
  seedEmployeeRecords,
  seedProjects,
  seedPublicHolidays,
  seedSessions,
  seedTeams,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { calendarDateIn } from '@arv/kernel';
import { Schema } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, resetDb, withDb } from '../../helpers';

/**
 * T20 — the timeline reads (openapi.yaml `getTimeline`, `getMyTimeline`; schedule-daily-view
 * AC-21, AC-22, AC-25, AC-29, AC-30) and the overlap mark on the day views' cells, through the
 * real Worker. Every 200 body is decoded with its contract schema, every error with
 * `ApiErrorBody`. Redaction across every permission combination lives in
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

const NEXT_MONDAY = () => addDays(mondayOf(day(0)), 7);
const NEXT_TUESDAY = () => addDays(NEXT_MONDAY(), 1);
const NEXT_WEDNESDAY = () => addDays(NEXT_MONDAY(), 2);

const call = (path: string, token?: string) =>
  api(path, { headers: token === undefined ? {} : { authorization: `Bearer ${token}` } });

const body = async <S extends Schema.Schema.AnyNoContext>(
  schema: S,
  res: Response,
): Promise<Schema.Schema.Type<S>> => Schema.decodeUnknownSync(schema)(await res.json());

const errorOf = async (res: Response) => (await body(ApiErrorBody, res)).error;

const span = (startMinute: number, endMinute: number) => ({ startMinute, endMinute });
const timed = (startsOn: string, endsOn: string, start: number, end: number) => ({
  startsOn,
  endsOn,
  startsAtMinute: start,
  endsAtMinute: end,
});

/**
 * - Ann (AC-21): 40 h over Monday to Friday from 09:00, linked to a plain user; next Tuesday Atlas
 *   09:00–13:00 and Beacon 14:00–16:00.
 * - Bob (AC-22): annual leave next Tuesday, with Atlas 10:00–12:00 on it and on next Wednesday,
 *   a public holiday.
 * - Cleo (AC-25): Atlas 09:00–13:00 every working day next week, Beacon 11:00–12:00 next Tuesday;
 *   in team Platform.
 * Users: a board viewer, a leave-reasons viewer, the plain user linked to Ann, one linked to none.
 */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [makeUser(), makeUser(), makeUser(), makeUser()]);
    const [viewer, reasonsViewer, linked] = users.map((u) => u!);
    const [viewers, reasons] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Board viewers', permissionKeys: ['scheduling:view-whole-board'] }),
      makeAccessRole({
        name: 'Leave readers',
        permissionKeys: ['scheduling:view-whole-board', 'scheduling:see-leave-reasons'],
      }),
    ]);
    await seedUserAccessRoles(db, [
      { userId: viewer!.id, accessRoleId: viewers!.id },
      { userId: reasonsViewer!.id, accessRoleId: reasons!.id },
    ]);
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [token = '', reasonsToken = '', linkedToken = '', unlinkedToken = ''] = sessions.map(
      (s) => s!.token,
    );

    const tuesday = NEXT_TUESDAY();
    const wednesday = NEXT_WEDNESDAY();
    await seedPublicHolidays(db, [makePublicHoliday({ holidayDate: wednesday, name: 'Test Day' })]);
    const [team] = await seedTeams(db, [makeTeam({ name: 'Platform' })]);
    const changedBy = viewer!.id;
    const [ann, bob, cleo] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        userId: linked!.id,
        employmentStart: day(-400),
        lastChangedBy: changedBy,
      }),
      makeEmployeeRecord({
        fullName: 'Bob Resource',
        employmentStart: day(-400),
        lastChangedBy: changedBy,
      }),
      makeEmployeeRecord({
        fullName: 'Cleo Resource',
        teamId: team!.id,
        employmentStart: day(-400),
        lastChangedBy: changedBy,
      }),
    ]);
    const [atlas, beacon, annual] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Beacon', type: 'internal' }),
      makeProject({ name: 'Annual leave', type: 'leave' }),
    ]);
    const [annAtlas, annBeacon, bobLeave, , cleoWeek, cleoTuesday] = await seedAllocations(db, [
      makeAllocation({
        employeeId: ann!.id,
        projectId: atlas!.id,
        segments: [timed(tuesday, tuesday, 540, 780)],
        lastChangedBy: changedBy,
      }),
      makeAllocation({
        employeeId: ann!.id,
        projectId: beacon!.id,
        segments: [timed(tuesday, tuesday, 840, 960)],
        lastChangedBy: changedBy,
      }),
      makeAllocation({
        employeeId: bob!.id,
        projectId: annual!.id,
        segments: [
          { startsOn: tuesday, endsOn: tuesday, startsAtMinute: null, endsAtMinute: null },
        ],
        lastChangedBy: changedBy,
      }),
      makeAllocation({
        employeeId: bob!.id,
        projectId: atlas!.id,
        segments: [timed(tuesday, wednesday, 600, 720)],
        lastChangedBy: changedBy,
      }),
      makeAllocation({
        employeeId: cleo!.id,
        projectId: atlas!.id,
        segments: [timed(NEXT_MONDAY(), addDays(NEXT_MONDAY(), 4), 540, 780)],
        lastChangedBy: changedBy,
      }),
      makeAllocation({
        employeeId: cleo!.id,
        projectId: beacon!.id,
        segments: [timed(tuesday, tuesday, 660, 720)],
        lastChangedBy: changedBy,
      }),
    ]);
    return {
      changedBy,
      token,
      reasonsToken,
      linkedToken,
      unlinkedToken,
      ann: ann!,
      bob: bob!,
      cleo: cleo!,
      teamId: team!.id,
      atlas: atlas!,
      beacon: beacon!,
      annual: annual!,
      annAtlas: annAtlas!,
      annBeacon: annBeacon!,
      bobLeave: bobLeave!,
      cleoWeek: cleoWeek!,
      cleoTuesday: cleoTuesday!,
    };
  });

describe('GET /scheduling/timeline (AC-21, AC-22, AC-25, AC-29)', () => {
  it('answers 200 with the AC-21 row: working hours 09:00–18:00, a row per project, 6/8 and the free time', async () => {
    const s = await setup();
    const res = await call(`/scheduling/timeline?date=${NEXT_TUESDAY()}`, s.token);
    expect(res.status).toBe(200);
    const timeline = await body(Timeline, res);

    expect(timeline.date).toBe(NEXT_TUESDAY());
    // The moment it answered, on the company calendar, for the «now» line (planner-tracker D-08).
    expect(timeline.now?.minute).toBeGreaterThanOrEqual(0);
    expect(timeline.now?.minute).toBeLessThan(1440);
    expect(timeline.now?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Always grouped by resource, by full name.
    expect(timeline.rows.map((r) => r.employee.fullName)).toEqual([
      'Ann Resource',
      'Bob Resource',
      'Cleo Resource',
    ]);
    expect(timeline.rows[0]).toEqual({
      employee: { id: s.ann.id, fullName: 'Ann Resource', team: null },
      employmentEnd: null,
      incomplete: false,
      day: {
        date: NEXT_TUESDAY(),
        state: 'partly-booked',
        allocatedMinutes: 360,
        capacityMinutes: 480,
        away: false,
        timeOverlap: false,
        workingHours: span(540, 1080),
      },
      // The window is capacity + the reserve hour (working-day-lunch ADR-0001).
      workingHours: span(540, 1080),
      freeTime: [span(780, 840), span(960, 1080)],
      // The day's work over all projects, for the day rail (planner-tracker D-15).
      dayWork: [
        { ...span(540, 780), project: { id: s.atlas.id, name: 'Atlas', type: 'client' } },
        { ...span(840, 960), project: { id: s.beacon.id, name: 'Beacon', type: 'internal' } },
      ],
      projects: [
        {
          project: { id: s.atlas.id, name: 'Atlas', type: 'client' },
          allocations: [
            expect.objectContaining({
              id: s.annAtlas.id,
              title: null,
              startsAt: { date: NEXT_TUESDAY(), minute: 540 },
              endsAt: { date: NEXT_TUESDAY(), minute: 780 },
              estimateMinutes: 240,
              pieces: [
                { date: NEXT_TUESDAY(), startMinute: 540, endMinute: 780, needsAttention: null },
              ],
            }),
          ],
        },
        {
          project: { id: s.beacon.id, name: 'Beacon', type: 'internal' },
          allocations: [
            expect.objectContaining({
              id: s.annBeacon.id,
              pieces: [
                { date: NEXT_TUESDAY(), startMinute: 840, endMinute: 960, needsAttention: null },
              ],
            }),
          ],
        },
      ],
      leave: [],
    });
  });

  it('fills the working hours with leave as «away» and shows a public holiday as non-working (AC-22)', async () => {
    const s = await setup();
    const tuesday = await body(
      Timeline,
      await call(`/scheduling/timeline?date=${NEXT_TUESDAY()}`, s.token),
    );
    const bob = tuesday.rows.find((r) => r.employee.id === s.bob.id)!;
    expect(bob.leave.map((b) => [b.project, b.startsOn, b.endsOn])).toEqual([
      [null, NEXT_TUESDAY(), NEXT_TUESDAY()],
    ]);
    expect(
      bob.projects.map((r) => [r.project.name, r.allocations[0]!.pieces.map((p) => p.date)]),
    ).toEqual([['Atlas', [NEXT_TUESDAY()]]]);
    expect(bob.day).toMatchObject({ away: true, state: 'overbooked', timeOverlap: false });
    // Leave fills the whole window, reserve hour included: no free time.
    expect(bob.workingHours).toEqual(span(540, 1080));
    expect(bob.freeTime).toEqual([]);

    // The leave type for a viewer allowed to see it (AC-05).
    const named = await body(
      Timeline,
      await call(`/scheduling/timeline?date=${NEXT_TUESDAY()}`, s.reasonsToken),
    );
    expect(named.rows.find((r) => r.employee.id === s.bob.id)?.leave[0]?.project).toEqual({
      id: s.annual.id,
      name: 'Annual leave',
      type: 'leave',
    });

    const wednesday = await body(
      Timeline,
      await call(`/scheduling/timeline?date=${NEXT_WEDNESDAY()}`, s.token),
    );
    const holiday = wednesday.rows.find((r) => r.employee.id === s.bob.id)!;
    // The date range row covers the holiday but books nothing on it: no bar.
    expect(holiday).toMatchObject({ workingHours: null, projects: [], leave: [], freeTime: [] });
    expect(holiday.day).toMatchObject({
      state: 'non-working',
      capacityMinutes: 0,
      workingHours: null,
    });
  });

  it('shows 17:00–18:00 free on a day booked to its capacity, 09:00–17:00 (working-day-lunch open question 5)', async () => {
    const s = await setup();
    const monday = NEXT_MONDAY();
    await withDb((db) =>
      seedAllocations(db, [
        makeAllocation({
          employeeId: s.ann.id,
          projectId: s.atlas.id,
          segments: [timed(monday, monday, 540, 1020)],
          lastChangedBy: s.changedBy,
        }),
      ]),
    );
    const timeline = await body(
      Timeline,
      await call(`/scheduling/timeline?date=${monday}`, s.token),
    );
    const ann = timeline.rows.find((r) => r.employee.id === s.ann.id)!;
    expect(ann.day).toMatchObject({ allocatedMinutes: 480, capacityMinutes: 480 });
    expect(ann.workingHours).toEqual(span(540, 1080));
    expect(ann.freeTime).toEqual([span(1020, 1080)]);
  });

  it('marks the day of an overlap left by date range rows, each project on its row (AC-25, D-15)', async () => {
    const s = await setup();
    const timeline = await body(
      Timeline,
      await call(`/scheduling/timeline?date=${NEXT_TUESDAY()}&teamId=${s.teamId}`, s.token),
    );
    expect(timeline.rows.map((r) => r.employee.id)).toEqual([s.cleo.id]);
    const [cleo] = timeline.rows;
    expect(cleo!.day.timeOverlap).toBe(true);
    expect(cleo!.projects.map((r) => [r.project.name, r.allocations.map((b) => b.id)])).toEqual([
      ['Atlas', [s.cleoWeek.id]],
      ['Beacon', [s.cleoTuesday.id]],
    ]);
  });

  it('keeps everyone on a project filter, each with only that project’s rows (planner-tracker D-15)', async () => {
    const s = await setup();
    const timeline = await body(
      Timeline,
      await call(`/scheduling/timeline?date=${NEXT_TUESDAY()}&projectId=${s.beacon.id}`, s.token),
    );
    expect(timeline.rows.map((r) => r.employee.id)).toEqual([s.ann.id, s.bob.id, s.cleo.id]);
    const rowsOf = (id: string) => {
      const row = timeline.rows.find((r) => r.employee.id === id)!;
      return [row.projects.map((p) => p.project.name), row.leave.length];
    };
    expect(rowsOf(s.ann.id)).toEqual([['Beacon'], 0]);
    // Bob works on Atlas and is on leave: no rows under him, his figures still count both.
    expect(rowsOf(s.bob.id)).toEqual([[], 0]);
    expect(rowsOf(s.cleo.id)).toEqual([['Beacon'], 0]);
    const ann = timeline.rows.find((r) => r.employee.id === s.ann.id)!;
    expect(ann.day.allocatedMinutes).toBe(240 + 120);
  });

  it.each([
    ['more than 12 months back', () => day(-380)],
    ['more than 52 weeks ahead', () => addDays(mondayOf(day(0)), 53 * 7)],
  ])('answers 400 window_out_of_range for a date %s (AC-21 → AC-03)', async (_, date) => {
    const s = await setup();
    const res = await call(`/scheduling/timeline?date=${date()}`, s.token);
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toEqual({
      _tag: 'ValidationError',
      code: 'scheduling.window_out_of_range',
      message: 'The day view shows one to four weeks within 12 months back and 52 weeks ahead',
      details: { rules: ['window_out_of_range'] },
    });
  });

  it('answers 400 validation_failed without a date or with a malformed one', async () => {
    const s = await setup();
    for (const query of ['', 'date=2026-13-01', `date=${NEXT_TUESDAY()}&teamId=nope`]) {
      const res = await call(`/scheduling/timeline?${query}`, s.token);
      expect(res.status, query).toBe(400);
      expect((await errorOf(res)).code).toBe('platform.validation_failed');
    }
  });

  it('answers 403 without view-whole-board or edit-allocations (AC-29 → AC-04)', async () => {
    const s = await setup();
    const res = await call(`/scheduling/timeline?date=${NEXT_TUESDAY()}`, s.linkedToken);
    expect(res.status).toBe(403);
    expect(await errorOf(res)).toMatchObject({
      _tag: 'Forbidden',
      code: 'scheduling.missing_permission',
    });
  });

  it('answers 401 without a session', async () => {
    expect((await call(`/scheduling/timeline?date=${NEXT_TUESDAY()}`)).status).toBe(401);
  });
});

describe('GET /scheduling/my-schedule/timeline (AC-29, AC-30)', () => {
  it('answers 200 with the own row, without any board permission', async () => {
    const s = await setup();
    const res = await call(
      `/scheduling/my-schedule/timeline?date=${NEXT_TUESDAY()}`,
      s.linkedToken,
    );
    expect(res.status).toBe(200);
    const mine = await body(MyTimeline, res);
    expect(mine.date).toBe(NEXT_TUESDAY());
    expect(mine.row.employee.id).toBe(s.ann.id);
    expect(mine.row.workingHours).toEqual(span(540, 1080));
    expect(mine.row.projects.flatMap((r) => r.allocations.map((b) => b.id))).toEqual([
      s.annAtlas.id,
      s.annBeacon.id,
    ]);
    expect(mine.row.day).toMatchObject({ allocatedMinutes: 360, capacityMinutes: 480 });
  });

  it('answers 404 not_a_resource for a login linked to no employee record (D-2)', async () => {
    const s = await setup();
    const res = await call(
      `/scheduling/my-schedule/timeline?date=${NEXT_TUESDAY()}`,
      s.unlinkedToken,
    );
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('scheduling.not_a_resource');
  });

  it('answers 400 window_out_of_range like the timeline', async () => {
    const s = await setup();
    const res = await call(`/scheduling/my-schedule/timeline?date=${day(-380)}`, s.linkedToken);
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('scheduling.window_out_of_range');
  });

  it('answers 400 validation_failed without a date', async () => {
    const s = await setup();
    const res = await call('/scheduling/my-schedule/timeline', s.linkedToken);
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('platform.validation_failed');
  });

  it('answers 401 without a session', async () => {
    expect((await call(`/scheduling/my-schedule/timeline?date=${NEXT_TUESDAY()}`)).status).toBe(
      401,
    );
  });
});

describe('DayCell.timeOverlap on the day views (AC-25)', () => {
  it('marks only the overlapping day on the day view', async () => {
    const s = await setup();
    const view = await body(
      DayView,
      await call(`/scheduling/day-view?from=${NEXT_MONDAY()}&weeks=1`, s.token),
    );
    const flagged = (id: string) =>
      view.rows
        .find((r) => r.employee.id === id)!
        .days.filter((d) => d.timeOverlap)
        .map((d) => d.date);
    expect(flagged(s.cleo.id)).toEqual([NEXT_TUESDAY()]);
    // Work on a leave day is overbooked, never an overlap (AC-22).
    expect(flagged(s.bob.id)).toEqual([]);
    expect(flagged(s.ann.id)).toEqual([]);
  });

  it('marks it on the own day view too', async () => {
    const s = await setup();
    const res = await call(
      `/scheduling/my-schedule/day-view?from=${NEXT_MONDAY()}&weeks=1`,
      s.linkedToken,
    );
    const mine = await body(MyDayView, res);
    expect(mine.row.days.every((d) => !d.timeOverlap)).toBe(true);
  });
});
