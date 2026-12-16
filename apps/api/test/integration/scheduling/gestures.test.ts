import { env } from 'cloudflare:test';
import { AllocationSaveResult, GestureStepTable } from '@arv/contracts/scheduling';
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
 * Schedule-effort-allocations T10 — the gesture outcome table with the ripple, per view scale
 * (contracts/openapi.yaml `getGestureOutcomes`; ADR-0003; BRIEF AC-06, AC-08–AC-10) through the
 * real Worker and Postgres. Ann's queue is A (Mon 8 h) → B (Tue 8 h) → gap (Wed) → C (Thu 8 h),
 * two weeks ahead, created through the api so its layouts are the ones a save stores.
 */

beforeEach(resetDb);

const DAY_MS = 24 * 60 * 60 * 1000;
const H = 60;
const UNKNOWN_ID = '01933b8e-0000-7000-8000-00000000ffff';

const day = (offset: number) => calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
};

const TODAY = day(0);
const MON = addDays(mondayOf(TODAY), 14);
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const THU = addDays(MON, 3);
/** Last week's Monday: a window from it holds days before today. */
const PAST_MON = addDays(mondayOf(TODAY), -7);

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

/**
 * A planner, a board viewer, Ann (40 h Mon–Fri from 09:00: a 09:00–18:00 window with the reserve
 * hour, working-day-lunch ADR-0001) and her queue A → B → gap → C on Atlas, each a full 9 h day.
 */
const setup = async () => {
  const s = await withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Planner' }),
      makeUser({ name: 'Test Viewer' }),
    ]);
    const [planners, viewers] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
      makeAccessRole({ name: 'Viewers', permissionKeys: ['scheduling:view-whole-board'] }),
    ]);
    await seedUserAccessRoles(db, [
      { userId: users[0]!.id, accessRoleId: planners!.id },
      { userId: users[1]!.id, accessRoleId: viewers!.id },
    ]);
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [ann] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        employmentStart: day(-400),
        lastChangedBy: users[0]!.id,
      }),
    ]);
    const [atlas] = await seedProjects(db, [makeProject({ name: 'Atlas' })]);
    return {
      planner: sessions[0]!.token,
      viewer: sessions[1]!.token,
      ann: ann!.id,
      atlas: atlas!.id,
    };
  });
  const create = async (startsOn: string) => {
    const res = await send('POST', '/scheduling/allocations', s.planner, {
      byClock: false,
      employeeId: s.ann,
      projectId: s.atlas,
      startsOn,
      startsAtMinute: 9 * H,
      estimateMinutes: 9 * H,
    });
    expect(res.status, await res.clone().text()).toBe(201);
    return (await body(AllocationSaveResult, res)).allocation.id;
  };
  return { ...s, a: await create(MON), b: await create(TUE), c: await create(THU) };
};

const read = (path: string, token: string) => send('GET', path, token);
const tableOf = async (
  id: string,
  token: string,
  query: { kind: string; scale: string; from: string; weeks?: number },
) => {
  const params = new URLSearchParams({
    kind: query.kind,
    scale: query.scale,
    from: query.from,
    ...(query.weeks === undefined ? {} : { weeks: String(query.weeks) }),
  });
  const res = await read(`/scheduling/allocations/${id}/gesture-outcomes?${params}`, token);
  expect(res.status, await res.clone().text()).toBe(200);
  return body(GestureStepTable, res);
};
const at = (table: GestureStepTable, steps: number) => {
  const found = table.positions.find((p) => p.steps === steps);
  if (found === undefined) throw new Error(`no position at ${steps} steps`);
  return found;
};

describe('GET /scheduling/allocations/{id}/gesture-outcomes', () => {
  it('answers 403 to a viewer, 404 for an unknown id, 400 for a bad window, kind or scale', async () => {
    const s = await setup();
    const path = (id: string, q: string) => `/scheduling/allocations/${id}/gesture-outcomes?${q}`;

    const forbidden = await read(path(s.a, `kind=move&scale=week&from=${MON}`), s.viewer);
    expect(forbidden.status).toBe(403);
    expect(await errorOf(forbidden)).toMatchObject({
      _tag: 'Forbidden',
      code: 'scheduling.missing_permission',
    });

    const missing = await read(path(UNKNOWN_ID, `kind=move&scale=week&from=${MON}`), s.planner);
    expect(missing.status).toBe(404);
    expect((await errorOf(missing)).code).toBe('scheduling.allocation_not_found');

    for (const q of [
      `kind=move&scale=week&from=${MON}&weeks=13`,
      `kind=move&scale=day&from=${MON}&weeks=5`,
      `kind=move&scale=quarter&from=${MON}&weeks=2`,
    ]) {
      const res = await read(path(s.a, q), s.planner);
      expect(res.status, q).toBe(400);
      expect((await errorOf(res)).code).toBe('scheduling.window_out_of_range');
    }
    for (const q of ['kind=start-edge&scale=week', 'kind=move&scale=month', 'kind=move']) {
      const res = await read(path(s.a, q), s.planner);
      expect(res.status, q).toBe(400);
      expect((await errorOf(res)).code).toBe('platform.validation_failed');
    }
  });

  it('week scale: working days; B, following A, takes its place; C, anchored after the gap, stays (AC-09)', async () => {
    const s = await setup();
    const table = await tableOf(s.a, s.planner, {
      kind: 'move',
      scale: 'week',
      from: MON,
      weeks: 1,
    });
    expect(table).toMatchObject({ allocationId: s.a, version: 1, kind: 'move', scale: 'week' });
    expect(table.positions.map((p) => p.steps)).toEqual([1, 2, 3, 4]);
    const tue = at(table, 1);
    expect(tue).toMatchObject({
      startsAt: { date: TUE, minute: 9 * H },
      endsAt: { date: TUE, minute: 18 * H },
      estimateMinutes: 9 * H,
      touchesPast: false,
      overflow: { pastEmploymentEnd: false, pastProjectClose: false },
      refusal: null,
    });
    expect(tue.shifted).toEqual([
      expect.objectContaining({
        allocationId: s.b,
        kind: 'shifted',
        project: expect.objectContaining({ id: s.atlas, name: 'Atlas' }),
        before: { startsAt: { date: TUE, minute: 9 * H }, endsAt: { date: TUE, minute: 18 * H } },
        // B was put at A's end, so it follows A and moves up to A's old place (planner-tracker
        // D-05); A lands after it.
        after: { startsAt: { date: MON, minute: 9 * H }, endsAt: { date: MON, minute: 18 * H } },
      }),
    ]);
    // Wednesday: A in the gap; B again takes A's place, C stays.
    expect(at(table, 2).shifted.map((m) => [m.allocationId, m.after?.startsAt])).toEqual([
      [s.b, { date: MON, minute: 9 * H }],
    ]);
  });

  it('day scale: every clock hour; past the window A turns by the clock and keeps its 9 h there (planner-tracker D-12)', async () => {
    const s = await setup();
    const table = await tableOf(s.a, s.planner, {
      kind: 'move',
      scale: 'day',
      from: MON,
      weeks: 1,
    });
    // Tue 10:00 leaves the window at 18:00: by the clock, Tue 10:00–19:00. B, following A, moves
    // up to Monday (planner-tracker D-05).
    const tue10 = table.positions.find(
      (p) => p.startsAt.date === TUE && p.startsAt.minute === 10 * H,
    );
    expect(tue10).toMatchObject({
      endsAt: { date: TUE, minute: 19 * H },
      estimateMinutes: 9 * H,
      byClock: true,
    });
    expect(tue10?.shifted.map((m) => [m.allocationId, m.kind, m.after?.startsAt])).toEqual([
      [s.b, 'shifted', { date: MON, minute: 9 * H }],
    ]);
    // Wed 10:00 ends Wed 19:00 and no longer reaches C on Thursday; B again takes A's place.
    const wed10 = table.positions.find(
      (p) => p.startsAt.date === WED && p.startsAt.minute === 10 * H,
    );
    expect(wed10?.shifted.map((m) => m.allocationId)).toEqual([s.b]);
    // A 09:00 start keeps it inside the window, ordinary.
    const wed9 = table.positions.find(
      (p) => p.startsAt.date === WED && p.startsAt.minute === 9 * H,
    );
    expect(wed9?.byClock).toBeUndefined();
    // Resize by the hour: one hour shorter pulls B, following A, across the night to Mon 17:00
    // (planner-tracker D-05); one hour longer runs past the window by the clock, and B stays.
    const end = await tableOf(s.a, s.planner, { kind: 'end', scale: 'day', from: MON, weeks: 1 });
    const shorter = at(end, -1);
    expect(shorter).toMatchObject({
      estimateMinutes: 8 * H,
      endsAt: { date: MON, minute: 17 * H },
    });
    expect(shorter.byClock).toBeUndefined();
    expect(shorter.shifted.map((m) => [m.allocationId, m.kind, m.after])).toEqual([
      [
        s.b,
        'shifted',
        { startsAt: { date: MON, minute: 17 * H }, endsAt: { date: TUE, minute: 17 * H } },
      ],
    ]);
    expect(at(end, 1)).toMatchObject({
      estimateMinutes: 10 * H,
      endsAt: { date: MON, minute: 19 * H },
      byClock: true,
      shifted: [],
    });
  });

  it('quarter scale: 15-minute steps on the one day, by the clock off the 09:00–18:00 block', async () => {
    const s = await setup();
    const table = await tableOf(s.b, s.planner, { kind: 'move', scale: 'quarter', from: TUE });
    expect(table).toMatchObject({ scale: 'quarter', from: TUE, to: TUE });
    const starts = table.positions.map((p) => p.startsAt);
    expect(starts.every((s) => s.minute % 15 === 0)).toBe(true);
    // B fills the window: any other start leaves it, so every step is by the clock (D-12).
    expect(at(table, 1)).toMatchObject({
      startsAt: { date: TUE, minute: 9 * H + 15 },
      endsAt: { date: TUE, minute: 18 * H + 15 },
      byClock: true,
    });
    expect(at(table, -1)).toMatchObject({
      startsAt: { date: TUE, minute: 9 * H - 15 },
      byClock: true,
    });
    expect(table.positions.every((p) => p.byClock === true)).toBe(true);
    const end = await tableOf(s.b, s.planner, { kind: 'end', scale: 'quarter', from: TUE });
    // B's end steps a quarter at a time over the whole day, up to 24:00.
    expect(end.positions.map((p) => p.estimateMinutes)).toEqual(
      Array.from({ length: 60 }, (_, i) => (i + 1) * 15).filter((m) => m !== 9 * H),
    );
    expect(at(end, -1)).toMatchObject({
      estimateMinutes: 9 * H - 15,
      endsAt: { date: TUE, minute: 18 * H - 15 },
    });
    expect(at(end, -1).byClock).toBeUndefined();
    expect(at(end, 1)).toMatchObject({ endsAt: { date: TUE, minute: 18 * H + 15 }, byClock: true });
  });

  it('sets touchesPast on steps before today (D-09, AC-06)', async () => {
    const s = await setup();
    const table = await tableOf(s.a, s.planner, {
      kind: 'move',
      scale: 'week',
      from: PAST_MON,
      weeks: 4,
    });
    const past = table.positions.filter((p) => p.startsAt.date < TODAY);
    const future = table.positions.filter((p) => p.startsAt.date >= TODAY);
    expect(past.length).toBeGreaterThan(0);
    expect(future.length).toBeGreaterThan(0);
    for (const p of past) expect(p.touchesPast).toBe(true);
    for (const p of future) expect(p.touchesPast).toBe(false);
  });

  it('serves a 4-week table at each scale quickly', async () => {
    const s = await setup();
    const sizes: Record<string, number> = {};
    const timings: Record<string, number> = {};
    for (const [scale, weeks, from] of [
      ['week', 4, MON],
      ['day', 4, MON],
      ['quarter', undefined, TUE],
    ] as const) {
      for (const kind of ['move', 'end']) {
        const started = performance.now();
        const table = await tableOf(s.a, s.planner, {
          kind,
          scale,
          from,
          ...(weeks ? { weeks } : {}),
        });
        const ms = performance.now() - started;
        sizes[`${kind}/${scale}`] = table.positions.length;
        timings[`${kind}/${scale}`] = Math.round(ms);
        // The request, its reads and the table; T10's budget for the table alone is 150 ms
        // (checked on the domain function), this leaves room for the reads under load.
        expect(ms, `${kind}/${scale}`).toBeLessThan(1000);
        // An hour step lists every hour of every open day, for a move and a resize alike
        // (planner-tracker D-07, D-12).
        expect(table.positions.length).toBeLessThanOrEqual(scale === 'day' ? 700 : 200);
      }
    }
    console.info('gesture table positions', sizes, 'request ms', timings);
    expect(sizes['move/day']).toBeGreaterThan(sizes['move/week']!);
  });
});
