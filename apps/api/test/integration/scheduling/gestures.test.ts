import { env } from 'cloudflare:test';
import { GestureOutcomeTable } from '@arv/contracts/scheduling';
import { ApiErrorBody } from '@arv/contracts/shared';
import {
  makeAccessRole,
  makeAllocation,
  makeEmployeeRecord,
  makeProject,
  makeSession,
  makeUser,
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
 * T30 — the stage 2 gesture outcome table (schedule-daily-view critical flow 3; AC-13, AC-14,
 * AC-16; ADR-0004) through the real Worker. Dates are relative to today, so the expectations read
 * the dates the table itself names rather than assuming weekdays. The drop tests went with the
 * date range PATCH in schedule-effort-allocations T08; T10 replaces the table and its tests.
 */

beforeEach(resetDb);

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (offset: number) => calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);
const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return new Date(Date.parse(`${date}T00:00:00Z`) - weekday * DAY_MS).toISOString().slice(0, 10);
};

const read = (path: string, token: string) =>
  api(path, { headers: { authorization: `Bearer ${token}` } });
const decode = async <S extends Schema.Schema.AnyNoContext>(schema: S, res: Response) =>
  Schema.decodeUnknownSync(schema)(await res.json()) as Schema.Schema.Type<S>;
const errorOf = async (res: Response) => (await decode(ApiErrorBody, res)).error;

/** The window the tables are asked for: four weeks from the Monday of the week in two weeks. */
const FROM = () => mondayOf(day(14));
const table = (id: string, kind: string, token: string, from = FROM()) =>
  read(`/scheduling/allocations/${id}/gesture-outcomes?kind=${kind}&from=${from}&weeks=4`, token);

const NINE_TO_ONE = { startsAtMinute: 540, endsAtMinute: 780 };

/**
 * Two planners, a third planner whose role is later taken away, a board viewer, two resources and
 * five allocations: `future` (Ann, in two weeks), `started` (Ann, began 10 days ago), `ending`
 * (Bob, whose employment ends in 25 days), `closed` (Ann, on a project closed yesterday) and
 * `raced` (Ann, for the concurrent drops).
 */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Planner A' }),
      makeUser({ name: 'Test Planner B' }),
      makeUser({ name: 'Test Planner C' }),
      makeUser({ name: 'Test Viewer' }),
    ]);
    const [planners, viewers] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
      makeAccessRole({ name: 'Viewers', permissionKeys: ['scheduling:view-whole-board'] }),
    ]);
    await seedUserAccessRoles(db, [
      { userId: users[0]!.id, accessRoleId: planners!.id },
      { userId: users[1]!.id, accessRoleId: planners!.id },
      { userId: users[2]!.id, accessRoleId: planners!.id },
      { userId: users[3]!.id, accessRoleId: viewers!.id },
    ]);
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [ann, bob] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        employmentStart: day(-400),
        lastChangedBy: users[0]!.id,
      }),
      makeEmployeeRecord({
        fullName: 'Bob Resource',
        employmentStart: day(-400),
        employmentEnd: day(25),
        lastChangedBy: users[0]!.id,
      }),
    ]);
    const [atlas, shut] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Shut', closeDate: day(-1) }),
    ]);
    const allocation = (
      employeeId: string,
      projectId: string,
      from: number,
      to: number,
      time = NINE_TO_ONE,
    ) =>
      makeAllocation({
        employeeId,
        projectId,
        segments: [{ startsOn: day(from), endsOn: day(to), ...time }],
        lastChangedBy: users[0]!.id,
      });
    // Ann's other allocations sit at other times, two hours a day each: no overlap, no overbooking.
    const [future, started, ending, closed, raced] = await seedAllocations(db, [
      allocation(ann!.id, atlas!.id, 14, 16),
      allocation(ann!.id, atlas!.id, -10, 20, { startsAtMinute: 1080, endsAtMinute: 1200 }),
      allocation(bob!.id, atlas!.id, 14, 16),
      allocation(ann!.id, shut!.id, 15, 17, { startsAtMinute: 780, endsAtMinute: 900 }),
      allocation(ann!.id, atlas!.id, 22, 24, { startsAtMinute: 960, endsAtMinute: 1080 }),
    ]);
    const token = (i: number) => sessions[i]!.token;
    return {
      a: { id: users[0]!.id, token: token(0) },
      b: { id: users[1]!.id, token: token(1) },
      c: { id: users[2]!.id, token: token(2) },
      viewer: token(3),
      future: future!.id,
      started: started!.id,
      ending: ending!.id,
      closed: closed!.id,
      raced: raced!.id,
    };
  });

describe('GET /scheduling/allocations/{id}/gesture-outcomes', () => {
  it('answers 403 without edit-allocations, 404 for an unknown allocation, 400 past 4 weeks (D-1)', async () => {
    const s = await setup();
    const forbidden = await table(s.future, 'move', s.viewer);
    expect(forbidden.status).toBe(403);
    expect(await errorOf(forbidden)).toMatchObject({
      _tag: 'Forbidden',
      code: 'scheduling.missing_permission',
    });

    const missing = await table('01933b8e-0000-7000-8000-0000000006ff', 'move', s.a.token);
    expect(missing.status).toBe(404);
    expect((await errorOf(missing)).code).toBe('scheduling.allocation_not_found');

    const tooLong = await read(
      `/scheduling/allocations/${s.future}/gesture-outcomes?kind=move&from=${FROM()}&weeks=5`,
      s.a.token,
    );
    expect(tooLong.status).toBe(400);
    expect((await errorOf(tooLong)).code).toBe('scheduling.window_out_of_range');

    const badKind = await read(
      `/scheduling/allocations/${s.future}/gesture-outcomes?kind=resize`,
      s.a.token,
    );
    expect(badKind.status).toBe(400);
    expect((await errorOf(badKind)).code).toBe('platform.validation_failed');
  });

  it('serves every reachable position to an editor and with what each would do (AC-13)', async () => {
    const s = await setup();
    const res = await table(s.future, 'move', s.a.token);
    expect(res.status).toBe(200);
    const outcomes = await decode(GestureOutcomeTable, res);
    expect(outcomes).toMatchObject({ allocationId: s.future, version: 1, kind: 'move' });
    expect(outcomes.positions.length).toBeGreaterThan(0);

    // Two working days later: allowed, and nothing else on Ann's days, so nothing made worse.
    const target = outcomes.positions.find((p) => p.steps === 2);
    expect(target).toBeDefined();
    expect(target!.refusal).toBeNull();
    expect(target!.impact).toEqual({
      overbookedDays: [],
      overbookedWeeks: [],
      workOnLeaveDays: [],
      timeOverlaps: [],
    });
    expect(target!.weeks.length).toBeGreaterThan(0);
    // The move keeps the working-day count, so its weeks hold 4 hours per working day it covers.
    const workingDays = (from: string, to: string) => {
      let count = 0;
      for (
        let t = Date.parse(`${from}T00:00:00Z`);
        t <= Date.parse(`${to}T00:00:00Z`);
        t += DAY_MS
      ) {
        if (![0, 6].includes(new Date(t).getUTCDay())) count++;
      }
      return count;
    };
    expect(workingDays(target!.startsOn, target!.endsOn)).toBe(workingDays(day(14), day(16)));
    expect(target!.minutesPerWeek.reduce((sum, w) => sum + w.minutes, 0)).toBe(
      240 * workingDays(target!.startsOn, target!.endsOn),
    );
  });

  it('refuses every move of a started allocation in the table (AC-14)', async () => {
    const s = await setup();
    const outcomes = await decode(GestureOutcomeTable, await table(s.started, 'move', s.a.token));
    expect(outcomes.positions.length).toBeGreaterThan(0);
    for (const position of outcomes.positions) {
      expect(position.refusal).toMatchObject({
        code: 'scheduling.past_not_rewritable',
        rules: expect.arrayContaining(['starts_before_today']),
      });
      expect(position.impact).toBeNull();
    }
  });

  it('refuses an end past the employment end, naming the last date (AC-16)', async () => {
    const s = await setup();
    const outcomes = await decode(
      GestureOutcomeTable,
      await table(s.ending, 'end-edge', s.a.token),
    );
    const past = outcomes.positions.filter((p) => p.endsOn > day(25));
    expect(past.length).toBeGreaterThan(0);
    for (const position of past) {
      expect(position.refusal).toEqual({
        code: 'scheduling.outside_employment_period',
        rules: ['outside_employment_period'],
        lastBookableDate: day(25),
      });
    }
    for (const position of outcomes.positions.filter((p) => p.endsOn <= day(25))) {
      expect(position.refusal).toBeNull();
    }
  });

  it('refuses every position of a closed project in the table (AC-16)', async () => {
    const s = await setup();
    for (const kind of ['move', 'start-edge', 'end-edge']) {
      const outcomes = await decode(GestureOutcomeTable, await table(s.closed, kind, s.a.token));
      expect(outcomes.positions.length).toBeGreaterThan(0);
      for (const position of outcomes.positions) {
        expect(position.refusal).toEqual({
          code: 'scheduling.project_closed',
          rules: [],
          lastBookableDate: null,
        });
      }
    }
  });
});
