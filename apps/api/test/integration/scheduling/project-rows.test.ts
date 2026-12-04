import { env } from 'cloudflare:test';
import {
  type AllocationBar,
  BoardByPerson,
  type BoardPersonRow,
  DayViewByPerson,
  MyDayViewByPerson,
  MyScheduleByPerson,
  MyTimelineByPerson,
  TimelineByPerson,
} from '@arv/contracts/scheduling';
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
import { Schema } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, resetDb, withDb } from '../../helpers';

/**
 * T12 — schedule-effort-allocations reads: board (weeks), day view (week), timeline (day) and the
 * own schedule answer person rows — the summary, one row per project with work in the window, then
 * the leave row (D-15, AC-14, AC-15) — with bars by start, end, estimate and title (AC-16), and
 * the part past a limit marked needs attention (AC-08). Allocations are stored by start +
 * estimate, one segment per laid-out day (ADR-0001). Redaction of every field across every
 * permission combination lives in `redaction/matrix.test.ts` (AC-21).
 */

beforeEach(resetDb);

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (offset: number) => calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
};
const MON = () => addDays(mondayOf(day(0)), 7);
const WED = () => addDays(MON(), 2);

const call = (path: string, token: string) =>
  api(path, { headers: { authorization: `Bearer ${token}` } });
const body = async <S extends Schema.Schema.AnyNoContext>(
  schema: S,
  res: Response,
): Promise<Schema.Schema.Type<S>> => {
  expect(res.status).toBe(200);
  return Schema.decodeUnknownSync(schema)(await res.json());
};

const laidOut = (pieces: ReadonlyArray<readonly [string, number, number]>): SegmentSeed[] =>
  pieces.map(([date, startsAtMinute, endsAtMinute]) => ({
    startsOn: date,
    endsOn: date,
    startsAtMinute,
    endsAtMinute,
  }));

/**
 * Ann works 40 h, Mon–Fri from 09:00. Next week: «Alpha» Mon 10:00 + 20 h titled «Checkout
 * redesign» (Mon 10–17, Tue 9–17, Wed 9–14), «Beta» Wed 14:00 + 8 h (Wed 14–17, Thu 9–14) on a
 * project that closes on Wednesday, and «Alpha» again Fri 09:00 + 4 h. Users: a board viewer, a
 * planner (sees needing-attention marks), and Ann's own login without any permission.
 */
const setup = () =>
  withDb(async (db) => {
    const [viewer, planner, linked] = (
      await seedUsers(db, [makeUser(), makeUser({ name: 'Test Planner' }), makeUser()])
    ).map((u) => u!);
    const [viewers, planners] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Board viewers', permissionKeys: ['scheduling:view-whole-board'] }),
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
    ]);
    await seedUserAccessRoles(db, [
      { userId: viewer!.id, accessRoleId: viewers!.id },
      { userId: planner!.id, accessRoleId: planners!.id },
    ]);
    const [viewerToken = '', plannerToken = '', linkedToken = ''] = (
      await seedSessions(
        db,
        [viewer, planner, linked].map((u) => makeSession({ userId: u!.id })),
      )
    ).map((s) => s!.token);
    const [ann] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        userId: linked!.id,
        employmentStart: day(-400),
        lastChangedBy: planner!.id,
      }),
    ]);
    const [alpha, beta] = await seedProjects(db, [
      makeProject({ name: 'Alpha' }),
      makeProject({ name: 'Beta', closeDate: WED() }),
    ]);
    const mon = MON();
    const [first, second, third] = await seedAllocations(db, [
      makeAllocation({
        employeeId: ann!.id,
        projectId: alpha!.id,
        startsOn: mon,
        startsAtMinute: 600,
        estimateMinutes: 1200,
        title: 'Checkout redesign',
        segments: laidOut([
          [mon, 600, 1020],
          [addDays(mon, 1), 540, 1020],
          [addDays(mon, 2), 540, 840],
        ]),
        lastChangedBy: planner!.id,
      }),
      makeAllocation({
        employeeId: ann!.id,
        projectId: beta!.id,
        startsOn: addDays(mon, 2),
        startsAtMinute: 840,
        estimateMinutes: 480,
        segments: laidOut([
          [addDays(mon, 2), 840, 1020],
          [addDays(mon, 3), 540, 840],
        ]),
        lastChangedBy: planner!.id,
      }),
      makeAllocation({
        employeeId: ann!.id,
        projectId: alpha!.id,
        startsOn: addDays(mon, 4),
        startsAtMinute: 540,
        estimateMinutes: 240,
        title: 'Checkout redesign',
        segments: laidOut([[addDays(mon, 4), 540, 780]]),
        lastChangedBy: planner!.id,
      }),
    ]);
    return {
      viewerToken,
      plannerToken,
      linkedToken,
      alpha: { id: alpha!.id, name: 'Alpha', type: 'client' as const },
      beta: { id: beta!.id, name: 'Beta', type: 'client' as const },
      first: first!.id,
      second: second!.id,
      third: third!.id,
    };
  });

type Setup = Awaited<ReturnType<typeof setup>>;
type Rows = Pick<BoardPersonRow, 'projects' | 'leave'>;

/** Two projects, two rows even on different days; Alpha's two bars share its row (AC-14). */
const expectProjectRows = (s: Setup, rows: Rows, barIds: { alpha: string[]; beta: string[] }) => {
  expect(rows.projects.map((r) => r.project)).toEqual([s.alpha, s.beta]);
  expect(rows.projects.map((r) => r.allocations.map((b) => b.id))).toEqual([
    barIds.alpha,
    barIds.beta,
  ]);
  expect(rows.leave).toEqual([]);
};

const barOf = (rows: Rows, id: string): AllocationBar => {
  const bar = rows.projects.flatMap((r) => r.allocations).find((b) => b.id === id);
  if (bar === undefined) throw new Error(`no bar ${id}`);
  return bar;
};

describe('schedule reads as person → project rows (AC-14, AC-16, AC-08)', () => {
  it('weeks: a row per project, bars by start with start, end, estimate and title', async () => {
    const s = await setup();
    const board = await body(
      BoardByPerson,
      await call(`/scheduling/board?from=${MON()}&weeks=2`, s.viewerToken),
    );
    const [row] = board.rows;
    expect(row!.employee.fullName).toBe('Ann Resource');
    expectProjectRows(s, row!, { alpha: [s.first, s.third], beta: [s.second] });
    expect(barOf(row!, s.first)).toMatchObject({
      title: 'Checkout redesign',
      startsAt: { date: MON(), minute: 600 },
      endsAt: { date: WED(), minute: 840 },
      estimateMinutes: 1200,
      pieces: [
        { date: MON(), startMinute: 600, endMinute: 1020, needsAttention: null },
        { date: addDays(MON(), 1), startMinute: 540, endMinute: 1020, needsAttention: null },
        { date: WED(), startMinute: 540, endMinute: 840, needsAttention: null },
      ],
      minutesPerWeek: [
        { weekStart: MON(), minutes: 1200 },
        { weekStart: addDays(MON(), 7), minutes: 0 },
      ],
      needsAttention: null,
      lastChangedBy: { name: 'Test Planner' },
    });
    expect(barOf(row!, s.second).title).toBeNull();
    // The summary still sums every bar: 32 of 40 hours.
    expect(row!.cells[0]).toMatchObject({ allocatedMinutes: 1920, state: 'partly-booked' });
  });

  it('marks only the part past the project close date, for a viewer who may see marks (AC-08)', async () => {
    const s = await setup();
    const board = await body(
      BoardByPerson,
      await call(`/scheduling/board?from=${MON()}&weeks=1`, s.plannerToken),
    );
    const beta = barOf(board.rows[0]!, s.second);
    expect(beta.needsAttention).toBe(true);
    expect(beta.pieces.map((p) => [p.date, p.needsAttention])).toEqual([
      [WED(), false],
      [addDays(MON(), 3), true],
    ]);
    expect(barOf(board.rows[0]!, s.first).needsAttention).toBe(false);
  });

  it('week (day view): the same rows; only the bars in the window', async () => {
    const s = await setup();
    const view = await body(
      DayViewByPerson,
      await call(`/scheduling/day-view?from=${MON()}&weeks=1`, s.viewerToken),
    );
    expectProjectRows(s, view.rows[0]!, { alpha: [s.first, s.third], beta: [s.second] });
    expect(view.rows[0]!.days.map((d) => d.allocatedMinutes)).toEqual([
      420, 480, 480, 300, 240, 0, 0,
    ]);
    // A week later nobody has work: no project rows at all.
    const later = await body(
      DayViewByPerson,
      await call(`/scheduling/day-view?from=${addDays(MON(), 7)}&weeks=1`, s.viewerToken),
    );
    expect(later.rows[0]!.projects).toEqual([]);
  });

  it('day (timeline): the rows of the day with their pieces, and the free time', async () => {
    const s = await setup();
    const timeline = await body(
      TimelineByPerson,
      await call(`/scheduling/timeline?date=${WED()}`, s.plannerToken),
    );
    const [row] = timeline.rows;
    // Friday's Alpha bar is not on Wednesday.
    expectProjectRows(s, row!, { alpha: [s.first], beta: [s.second] });
    expect(barOf(row!, s.first).pieces).toEqual([
      { date: WED(), startMinute: 540, endMinute: 840, needsAttention: false },
    ]);
    expect(barOf(row!, s.second)).toMatchObject({
      endsAt: { date: addDays(MON(), 3), minute: 840 },
      pieces: [{ date: WED(), startMinute: 840, endMinute: 1020, needsAttention: false }],
    });
    // Booked to capacity, 09:00–17:00: the reserve hour of the 09:00–18:00 window stays free
    // (working-day-lunch ADR-0001, open question 5).
    expect(row!.freeTime).toEqual([{ startMinute: 1020, endMinute: 1080 }]);
    expect(row!.day).toMatchObject({ allocatedMinutes: 480, timeOverlap: false });
  });

  it('own schedule: the same project rows on weeks, week and day, read only (AC-15)', async () => {
    const s = await setup();
    const weeks = await body(
      MyScheduleByPerson,
      await call(`/scheduling/my-schedule?from=${MON()}&weeks=1`, s.linkedToken),
    );
    expectProjectRows(s, weeks, { alpha: [s.first, s.third], beta: [s.second] });
    expect(barOf(weeks, s.first).title).toBe('Checkout redesign');

    const week = await body(
      MyDayViewByPerson,
      await call(`/scheduling/my-schedule/day-view?from=${MON()}&weeks=1`, s.linkedToken),
    );
    expectProjectRows(s, week.row, { alpha: [s.first, s.third], beta: [s.second] });

    const today = await body(
      MyTimelineByPerson,
      await call(`/scheduling/my-schedule/timeline?date=${WED()}`, s.linkedToken),
    );
    expectProjectRows(s, today.row, { alpha: [s.first], beta: [s.second] });
  });
});
