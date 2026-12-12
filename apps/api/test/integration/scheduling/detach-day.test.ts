import { env } from 'cloudflare:test';
import {
  AllocationDetail,
  AllocationHistoryPage,
  AllocationSaveResult,
  AllocationTermsRuleViolations,
  GestureStepTable,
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
 * Planner-tracker AC-08 — detach a day of a booking over several days (D-03) through the real
 * Worker and Postgres: `PATCH /scheduling/allocations/:id` with `detachDay`, and
 * `GET .../gesture-outcomes?kind=detach&date=` for its positions. Ann works 40 h Monday to Friday
 * from 09:00 (a 09:00–18:00 window, 9 h a day); A is ordinary work Mon 09:00 + 20 h, so its pieces
 * are Mon 09–18, Tue 09–18 and Wed 09–11, all one allocation (D-01).
 */

beforeEach(resetDb);

const DAY_MS = 24 * 60 * 60 * 1000;
const H = 60;

const day = (offset: number) => calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
};

/** Monday two weeks ahead and its week. */
const MON = addDays(mondayOf(day(0)), 14);
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const THU = addDays(MON, 3);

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

const piece = (date: string, startMinute = 9 * H, endMinute = 18 * H) => ({
  date,
  startMinute,
  endMinute,
});

/** A planner (edit-allocations), Ann and the Atlas project. */
const setup = () =>
  withDb(async (db) => {
    const [planner] = await seedUsers(db, [makeUser({ name: 'Test Planner' })]);
    const [role] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
    ]);
    await seedUserAccessRoles(db, [{ userId: planner!.id, accessRoleId: role!.id }]);
    const [session] = await seedSessions(db, [makeSession({ userId: planner!.id })]);
    const [ann] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        employmentStart: day(-400),
        lastChangedBy: planner!.id,
      }),
    ]);
    const [atlas] = await seedProjects(db, [makeProject({ name: 'Atlas' })]);
    return { token: session!.token, ann: ann!.id, atlas: atlas!.id };
  });

type Setup = Awaited<ReturnType<typeof setup>>;

const created = async (s: Setup, overrides: Record<string, unknown> = {}) => {
  const res = await send('POST', '/scheduling/allocations', s.token, {
    byClock: false,
    employeeId: s.ann,
    projectId: s.atlas,
    startsOn: MON,
    startsAtMinute: 9 * H,
    estimateMinutes: 20 * H,
    title: 'Feature',
    ...overrides,
  });
  expect(res.status, await res.clone().text()).toBe(201);
  return (await body(AllocationSaveResult, res)).allocation;
};

const detach = (s: Setup, id: string, version: number, date: string, to: string, minute = 9 * H) =>
  send('PATCH', `/scheduling/allocations/${id}`, s.token, {
    version,
    detachDay: date,
    startsOn: to,
    startsAtMinute: minute,
  });

const read = async (s: Setup, id: string) => {
  const res = await send('GET', `/scheduling/allocations/${id}`, s.token);
  expect(res.status, await res.clone().text()).toBe(200);
  return body(AllocationDetail, res);
};

const history = async (s: Setup, id: string) =>
  (
    await body(
      AllocationHistoryPage,
      await send('GET', `/scheduling/allocations/${id}/history`, s.token),
    )
  ).items.map((item) => [item.changeKind, item.splitOf]);

/** Ann's work as stored, in time order: id, estimate and split lineage. */
const annWork = (s: Setup) =>
  withDb(async (db) => {
    const { rows } = await db.execute<{
      id: string;
      estimate_minutes: number;
      split_root: string | null;
    }>(
      `SELECT id, estimate_minutes, split_root FROM scheduling.allocations
       WHERE employee_id = '${s.ann}' ORDER BY starts_on, starts_at_minute`,
    );
    return rows;
  });

const detailsOf = <S extends Schema.Schema.AnyNoContext>(
  schema: S,
  error: { readonly details?: unknown },
): Schema.Schema.Type<S> => Schema.decodeUnknownSync(schema)(error.details);

const detachTable = async (s: Setup, id: string, date: string) => {
  const params = new URLSearchParams({
    kind: 'detach',
    date,
    scale: 'week',
    from: MON,
    weeks: '2',
  });
  const res = await send(
    'GET',
    `/scheduling/allocations/${id}/gesture-outcomes?${params}`,
    s.token,
  );
  expect(res.status, await res.clone().text()).toBe(200);
  return body(GestureStepTable, res);
};

describe('PATCH /scheduling/allocations/:id with detachDay (planner-tracker D-03, AC-08)', () => {
  it('detaches Tuesday to Thu 09:00: A keeps Monday, Wednesday and Thursday become parts of its split', async () => {
    const s = await setup();
    const a = await created(s);
    expect(a).toMatchObject({ pieces: [piece(MON), piece(TUE), piece(WED, 9 * H, 11 * H)] });

    const res = await detach(s, a.id, 1, TUE, THU);
    expect(res.status, await res.clone().text()).toBe(200);
    const saved = await body(AllocationSaveResult, res);
    // The days before the detached one stay with A.
    expect(saved.allocation).toMatchObject({
      id: a.id,
      version: 2,
      estimateMinutes: 9 * H,
      pieces: [piece(MON)],
    });
    // A″ (Wednesday, kept in place) and A′ (the old Tuesday, now Thursday) are new parts.
    expect(saved.shifted.map((m) => [m.kind, m.before, m.after])).toEqual([
      [
        'created',
        null,
        { startsAt: { date: WED, minute: 9 * H }, endsAt: { date: WED, minute: 11 * H } },
      ],
      [
        'created',
        null,
        { startsAt: { date: THU, minute: 9 * H }, endsAt: { date: THU, minute: 18 * H } },
      ],
    ]);
    const [wed, thu] = saved.shifted.map((m) => m.allocationId as string);

    expect(await read(s, wed!)).toMatchObject({
      title: 'Feature',
      estimateMinutes: 2 * H,
      pieces: [piece(WED, 9 * H, 11 * H)],
    });
    expect(await read(s, thu!)).toMatchObject({
      title: 'Feature',
      estimateMinutes: 9 * H,
      pieces: [piece(THU)],
    });
    // Three allocations, all of A's split, no time lost.
    const work = await annWork(s);
    expect(work.map((w) => [w.id, w.estimate_minutes, w.split_root])).toEqual([
      [a.id, 9 * H, null],
      [wed, 2 * H, a.id],
      [thu, 9 * H, a.id],
    ]);
    expect(await history(s, a.id)).toEqual([
      ['created', null],
      ['split', null],
    ]);
    expect(await history(s, wed!)).toEqual([['created', a.id]]);
    expect(await history(s, thu!)).toEqual([['created', a.id]]);
  });

  it('detaching the first day keeps the id on the detached piece; the later days become a new part in place', async () => {
    const s = await setup();
    const a = await created(s);

    const res = await detach(s, a.id, 1, MON, THU);
    expect(res.status, await res.clone().text()).toBe(200);
    const saved = await body(AllocationSaveResult, res);
    expect(saved.allocation).toMatchObject({
      id: a.id,
      version: 2,
      estimateMinutes: 9 * H,
      pieces: [piece(THU)],
    });
    expect(saved.shifted.map((m) => [m.kind, m.before, m.after])).toEqual([
      [
        'created',
        null,
        { startsAt: { date: TUE, minute: 9 * H }, endsAt: { date: WED, minute: 11 * H } },
      ],
    ]);
    const rest = saved.shifted[0]!.allocationId as string;
    expect(await read(s, rest)).toMatchObject({
      estimateMinutes: 11 * H,
      pieces: [piece(TUE), piece(WED, 9 * H, 11 * H)],
    });
    expect((await annWork(s)).map((w) => [w.id, w.split_root])).toEqual([
      [rest, a.id],
      [a.id, null],
    ]);
    expect(await history(s, rest)).toEqual([['created', a.id]]);
  });

  it('refuses a one-day allocation and a day without a piece: 400 detach_day_not_in_booking, nothing saved', async () => {
    const s = await setup();
    const one = await created(s, { startsOn: addDays(MON, 7), estimateMinutes: 4 * H });
    const several = await created(s);

    for (const [id, date] of [
      [one.id, addDays(MON, 7)],
      [several.id, THU],
    ] as const) {
      const res = await detach(s, id, 1, date, addDays(MON, 8));
      expect(res.status).toBe(400);
      const error = await errorOf(res);
      expect(error.code).toBe('scheduling.invalid_allocation');
      expect(detailsOf(AllocationTermsRuleViolations, error).rules).toEqual([
        'detach_day_not_in_booking',
      ]);
      expect(await read(s, id)).toMatchObject({ version: 1 });
    }
    expect(await annWork(s)).toHaveLength(2);
  });
});

describe('GET /scheduling/allocations/{id}/gesture-outcomes?kind=detach (planner-tracker D-03, AC-08)', () => {
  it('lists positions for the detached day; each starts where the piece would go, saving nothing', async () => {
    const s = await setup();
    const a = await created(s);

    const table = await detachTable(s, a.id, TUE);
    expect(table).toMatchObject({ allocationId: a.id, version: 1, kind: 'detach', scale: 'week' });
    expect(table.positions.length).toBeGreaterThan(0);
    // Thursday 09:00: the detached 9 h land there; Wednesday's piece stays a part in place.
    const thu = table.positions.find((p) => p.startsAt.date === THU);
    expect(thu).toMatchObject({
      startsAt: { date: THU, minute: 9 * H },
      endsAt: { date: THU, minute: 18 * H },
      estimateMinutes: 9 * H,
      refusal: null,
    });
    // The position is what the drop saves.
    const res = await detach(s, a.id, 1, TUE, thu!.startsAt.date, thu!.startsAt.minute);
    expect(res.status, await res.clone().text()).toBe(200);
    const saved = await body(AllocationSaveResult, res);
    const detached = saved.shifted.find((m) => m.after?.startsAt.date === THU);
    expect(detached?.after).toEqual({ startsAt: thu!.startsAt, endsAt: thu!.endsAt });
  });

  it('answers no positions for a day without a piece or a one-day allocation', async () => {
    const s = await setup();
    const a = await created(s);
    const one = await created(s, { startsOn: addDays(MON, 7), estimateMinutes: 4 * H });
    expect((await detachTable(s, a.id, THU)).positions).toEqual([]);
    expect((await detachTable(s, one.id, addDays(MON, 7))).positions).toEqual([]);
  });
});
