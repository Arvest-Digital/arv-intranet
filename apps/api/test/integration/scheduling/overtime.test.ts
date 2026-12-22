import { env } from 'cloudflare:test';
import {
  AllocationDetail,
  AllocationHistoryPage,
  AllocationSaveResult,
  DayViewByPerson,
  LayoutPreview,
} from '@arv/contracts/scheduling';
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
 * Overtime — booking by the clock over HTTP (docs/features/scheduling/decisions.md D-01–D-07, AC-01–AC-05,
 * AC-12) through the real Worker and Postgres: the `byClock` field on create and change, the
 * `by_clock` column read back into bars, details and history, the create default (D-07), work past
 * 24:00 going on over the next working day (D-07), the queue push and the employee's own schedule. Domain cases are in `modules/scheduling/src/domain/overtime.test.ts`.
 */

beforeEach(resetDb);

const DAY_MS = 24 * 60 * 60 * 1000;
const H = 60;
const DAY = 9 * H;

const day = (offset: number) => calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
};

/** Monday two weeks ahead; everyone works 40 h Monday to Friday from 09:00, window 09:00–18:00. */
const MON = addDays(mondayOf(day(0)), 14);
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const THU = addDays(MON, 3);
const SAT = addDays(MON, 5);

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

const piece = (date: string, startMinute = 540, endMinute = 1080) => ({
  date,
  startMinute,
  endMinute,
});

/** A planner; Olena, an employee linked to her login and a member of Atlas; Sick leave. */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Planner' }),
      makeUser({ name: 'Test Owner' }),
    ]);
    const [planner, owner] = users.map((u) => u!);
    const [planners] = await seedAccessRoles(db, [
      makeAccessRole({
        name: 'Planners',
        permissionKeys: ['scheduling:edit-allocations', 'scheduling:view-whole-board'],
      }),
    ]);
    await seedUserAccessRoles(db, [{ userId: planner!.id, accessRoleId: planners!.id }]);
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [plannerToken = '', ownerToken = ''] = sessions.map((s) => s!.token);
    const [olena] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Olena Owner',
        userId: owner!.id,
        employmentStart: day(-400),
        lastChangedBy: planner!.id,
      }),
    ]);
    const [atlas, sick] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Sick leave', type: 'leave' }),
    ]);
    await db.execute(
      `INSERT INTO projects.project_members (project_id, employee_id, added_by)
       VALUES ('${atlas!.id}', '${olena!.id}', '${planner!.id}')`,
    );
    return { plannerToken, ownerToken, olena: olena!, atlas: atlas!, sick: sick! };
  });

type Setup = Awaited<ReturnType<typeof setup>>;

const terms = (s: Setup, overrides: Record<string, unknown> = {}) => ({
  employeeId: s.olena.id,
  projectId: s.atlas.id,
  startsOn: MON,
  startsAtMinute: 9 * H,
  estimateMinutes: DAY,
  // Ordinary unless a test says otherwise: a create without a mode up to 9 h is by the clock (planner-tracker D-06).
  byClock: false,
  ...overrides,
});

const create = (s: Setup, overrides: Record<string, unknown> = {}, token = s.plannerToken) =>
  send('POST', '/scheduling/allocations', token, terms(s, overrides));

const created = async (
  s: Setup,
  overrides: Record<string, unknown> = {},
  token = s.plannerToken,
) => {
  const res = await create(s, overrides, token);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await body(AllocationSaveResult, res)).allocation;
};

const read = async (s: Setup, id: string) => {
  const res = await send('GET', `/scheduling/allocations/${id}`, s.plannerToken);
  expect(res.status).toBe(200);
  return body(AllocationDetail, res);
};

const dayView = async (s: Setup) => {
  const res = await send('GET', `/scheduling/day-view?from=${MON}&weeks=1`, s.plannerToken);
  expect(res.status, await res.clone().text()).toBe(200);
  const view = await body(DayViewByPerson, res);
  const row = view.rows.find((r) => r.employee.id === s.olena.id);
  if (row === undefined) throw new Error('no row for Olena');
  return row;
};

const byClockColumn = (id: string) =>
  withDb(async (db) => {
    const { rows } = await db.execute<{ by_clock: boolean }>(
      `SELECT by_clock FROM scheduling.allocations WHERE id = '${id}'`,
    );
    return rows[0]?.by_clock;
  });

describe('POST /scheduling/allocations by the clock (overtime AC-01–AC-04)', () => {
  it('books Mon 18:00 + 3 h after a full day; nothing moves and Monday reads over (AC-01)', async () => {
    const s = await setup();
    const a = await created(s);
    const res = await create(s, { startsAtMinute: 18 * H, estimateMinutes: 3 * H, byClock: true });
    expect(res.status, await res.clone().text()).toBe(201);
    const saved = await body(AllocationSaveResult, res);
    expect(saved.shifted).toEqual([]);
    expect(saved.allocation).toMatchObject({
      byClock: true,
      startsAt: { date: MON, minute: 18 * H },
      endsAt: { date: MON, minute: 21 * H },
      pieces: [piece(MON, 18 * H, 21 * H)],
    });
    expect(await byClockColumn(saved.allocation.id)).toBe(true);
    expect(await read(s, a.id)).toMatchObject({ byClock: false, version: 1 });

    const row = await dayView(s);
    expect(row.days.find((d) => d.date === MON)).toMatchObject({
      state: 'overbooked',
      allocatedMinutes: 12 * H,
    });
    expect(row.weeks[0]).toMatchObject({ state: 'overbooked', overbookedDays: [MON] });
    const bars = row.projects.flatMap((p) => p.allocations);
    expect(bars.find((b) => b.id === saved.allocation.id)?.byClock).toBe(true);
    expect(bars.find((b) => b.id === a.id)?.byClock).toBe(false);

    const history = await body(
      AllocationHistoryPage,
      await send('GET', `/scheduling/allocations/${saved.allocation.id}/history`, s.plannerToken),
    );
    expect(history.items[0]).toMatchObject({ changeKind: 'created', afterSpan: { byClock: true } });
  });

  it('books a shifted day Mon 15:00 + 5 h within the day, not over (AC-02)', async () => {
    const s = await setup();
    const o = await created(s, { startsAtMinute: 15 * H, estimateMinutes: 5 * H, byClock: true });
    expect(o).toMatchObject({ pieces: [piece(MON, 15 * H, 20 * H)] });
    const row = await dayView(s);
    expect(row.days.find((d) => d.date === MON)).toMatchObject({
      state: 'partly-booked',
      allocatedMinutes: 5 * H,
    });
  });

  it('books Saturday by the clock and reads it over; on leave it lays out like ordinary work (AC-03)', async () => {
    const s = await setup();
    const sat = await created(s, {
      startsOn: SAT,
      startsAtMinute: 10 * H,
      estimateMinutes: 4 * H,
      byClock: true,
    });
    expect(sat).toMatchObject({ pieces: [piece(SAT, 10 * H, 14 * H)] });
    const row = await dayView(s);
    expect(row.days.find((d) => d.date === SAT)).toMatchObject({
      state: 'overbooked',
      allocatedMinutes: 4 * H,
    });

    const leave = await send('POST', '/scheduling/leave', s.plannerToken, {
      employeeId: s.olena.id,
      projectId: s.sick.id,
      startsOn: WED,
      endsOn: WED,
    });
    expect(leave.status, await leave.clone().text()).toBe(201);
    const onLeave = await created(s, {
      startsOn: WED,
      startsAtMinute: 10 * H,
      estimateMinutes: 4 * H,
      byClock: true,
    });
    expect(onLeave).toMatchObject({ pieces: [piece(THU, 9 * H, 13 * H)] });
  });

  it('runs a by-clock booking past 24:00 on from 00:00, the preview too (AC-04, D-09)', async () => {
    const s = await setup();
    const query = new URLSearchParams({
      employeeId: s.olena.id,
      projectId: s.atlas.id,
      startsOn: MON,
      startsAtMinute: String(22 * H),
      estimateMinutes: String(3 * H),
      byClock: 'true',
    });
    const preview = await send('GET', `/scheduling/layout-preview?${query}`, s.plannerToken);
    expect(preview.status, await preview.clone().text()).toBe(200);
    expect(await body(LayoutPreview, preview)).toMatchObject({
      endsAt: { date: TUE, minute: 1 * H },
    });

    const late = await create(s, { startsAtMinute: 22 * H, estimateMinutes: 3 * H, byClock: true });
    expect(late.status, await late.clone().text()).toBe(201);
    const saved = await body(AllocationSaveResult, late);
    // One allocation with Tuesday's hour as its second piece (planner-tracker D-01, AC-01).
    expect(saved.allocation).toMatchObject({
      byClock: true,
      estimateMinutes: 3 * H,
      endsAt: { date: TUE, minute: 1 * H },
      pieces: [piece(MON, 22 * H, 24 * H), piece(TUE, 0, 1 * H)],
    });
    expect(saved.shifted).toEqual([]);
  });

  it('books Mon 09:00 + 20 h by the clock to 24:00 and on from Tuesday 00:00, one allocation (D-09, planner-tracker D-01)', async () => {
    const s = await setup();
    const res = await create(s, { estimateMinutes: 20 * H, byClock: true });
    expect(res.status, await res.clone().text()).toBe(201);
    const saved = await body(AllocationSaveResult, res);
    expect(saved.allocation).toMatchObject({
      endsAt: { date: TUE, minute: 5 * H },
      estimateMinutes: 20 * H,
      pieces: [piece(MON, 9 * H, 24 * H), piece(TUE, 0, 5 * H)],
    });
    expect(saved.shifted).toEqual([]);
  });

  it('books and previews a create without byClock over the working windows, however short (planner-tracker D-10, AC-25)', async () => {
    const s = await setup();
    const query = new URLSearchParams({
      employeeId: s.olena.id,
      projectId: s.atlas.id,
      startsOn: MON,
      startsAtMinute: String(15 * H),
      estimateMinutes: String(5 * H),
    });
    const preview = await send('GET', `/scheduling/layout-preview?${query}`, s.plannerToken);
    expect(preview.status, await preview.clone().text()).toBe(200);
    const previewed = await body(LayoutPreview, preview);
    expect(previewed).toMatchObject({ endsAt: { date: TUE, minute: 11 * H } });
    expect(previewed.byClock).toBeUndefined();
    const o = await created(s, {
      startsAtMinute: 15 * H,
      estimateMinutes: 5 * H,
      byClock: undefined,
    });
    expect(o).toMatchObject({
      byClock: false,
      pieces: [piece(MON, 15 * H, 18 * H), piece(TUE, 9 * H, 11 * H)],
    });
    expect(await byClockColumn(o.id)).toBe(false);
  });

  it('previews where work asked for outside working time starts: laid out from the next working time, or as asked by the clock (planner-tracker D-14)', async () => {
    const s = await setup();
    const query = new URLSearchParams({
      employeeId: s.olena.id,
      projectId: s.atlas.id,
      startsOn: MON,
      startsAtMinute: String(20 * H),
      estimateMinutes: String(3 * H),
    });
    const ordinary = await send('GET', `/scheduling/layout-preview?${query}`, s.plannerToken);
    expect(ordinary.status, await ordinary.clone().text()).toBe(200);
    expect(await body(LayoutPreview, ordinary)).toMatchObject({
      startsAt: { date: MON, minute: 20 * H },
      laidOutFrom: { date: TUE, minute: 9 * H },
    });
    query.set('byClock', 'true');
    const clock = await send('GET', `/scheduling/layout-preview?${query}`, s.plannerToken);
    expect(await body(LayoutPreview, clock)).toMatchObject({
      laidOutFrom: { date: MON, minute: 20 * H },
    });
  });

  it('books a create without byClock longer than the window over working days (planner-tracker D-10, AC-25)', async () => {
    const s = await setup();
    const query = new URLSearchParams({
      employeeId: s.olena.id,
      projectId: s.atlas.id,
      startsOn: MON,
      startsAtMinute: String(9 * H),
      estimateMinutes: String(20 * H),
    });
    const preview = await send('GET', `/scheduling/layout-preview?${query}`, s.plannerToken);
    expect(preview.status, await preview.clone().text()).toBe(200);
    expect((await body(LayoutPreview, preview)).byClock).toBeUndefined();
    const o = await created(s, {
      startsAtMinute: 9 * H,
      estimateMinutes: 20 * H,
      byClock: undefined,
    });
    expect(o).not.toMatchObject({ byClock: true });
    expect(await byClockColumn(o.id)).toBe(false);
  });
});

describe('PATCH /scheduling/allocations/:id by the clock (overtime AC-05, D-01)', () => {
  it('pushes a by-clock allocation by the clock from its new start, B after it (AC-05)', async () => {
    const s = await setup();
    const a = await created(s);
    const o = await created(s, { startsAtMinute: 18 * H, estimateMinutes: 3 * H, byClock: true });
    const b = await created(s, { startsOn: TUE, startsAtMinute: 9 * H, estimateMinutes: 2 * H });

    const res = await send('PATCH', `/scheduling/allocations/${a.id}`, s.plannerToken, {
      version: 1,
      estimateMinutes: DAY + H,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const { allocation, shifted } = await body(AllocationSaveResult, res);
    // A's tenth hour is its Tuesday piece (planner-tracker D-01).
    expect(allocation).toMatchObject({ endsAt: { date: TUE, minute: 10 * H } });
    expect(shifted.map((m) => [m.allocationId, m.kind, m.byClock, m.after?.startsAt])).toEqual([
      [o.id, 'shifted', true, { date: TUE, minute: 10 * H }],
      [b.id, 'shifted', undefined, { date: TUE, minute: 13 * H }],
    ]);
    expect(shifted.some((m) => m.dayPart !== undefined)).toBe(false);
    expect(await read(s, o.id)).toMatchObject({
      byClock: true,
      pieces: [piece(TUE, 10 * H, 13 * H)],
    });
    expect(await read(s, b.id)).toMatchObject({ startsAt: { date: TUE, minute: 13 * H } });
  });

  it('switches the mode on a change; history records it in before / after', async () => {
    const s = await setup();
    const o = await created(s, { startsAtMinute: 15 * H, estimateMinutes: 3 * H });
    expect(o).toMatchObject({ byClock: false, pieces: [piece(MON, 15 * H)] });
    // By the window 5 h would run on into Tuesday; by the clock they fit in the evening.
    const res = await send('PATCH', `/scheduling/allocations/${o.id}`, s.plannerToken, {
      version: 1,
      estimateMinutes: 5 * H,
      byClock: true,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await body(AllocationSaveResult, res)).allocation).toMatchObject({
      byClock: true,
      version: 2,
      pieces: [piece(MON, 15 * H, 20 * H)],
    });
    const history = await body(
      AllocationHistoryPage,
      await send('GET', `/scheduling/allocations/${o.id}/history`, s.plannerToken),
    );
    const changed = history.items.find((i) => i.changeKind === 'changed');
    expect(changed?.beforeSpan?.byClock).toBeUndefined();
    expect(changed?.afterSpan?.byClock).toBe(true);
  });
});

describe('own schedule by the clock (overtime AC-12)', () => {
  it('lets an employee book, move and remove their own by-clock work', async () => {
    const s = await setup();
    const o = await created(
      s,
      { startsAtMinute: 18 * H, estimateMinutes: 3 * H, byClock: true },
      s.ownerToken,
    );
    expect(o).toMatchObject({ byClock: true, pieces: [piece(MON, 18 * H, 21 * H)] });

    const moved = await send('PATCH', `/scheduling/allocations/${o.id}`, s.ownerToken, {
      version: 1,
      startsOn: TUE,
      startsAtMinute: 19 * H,
    });
    expect(moved.status, await moved.clone().text()).toBe(200);
    expect((await body(AllocationSaveResult, moved)).allocation).toMatchObject({
      byClock: true,
      pieces: [piece(TUE, 19 * H, 22 * H)],
    });

    // Past 24:00 the rest goes on from Wednesday 00:00 (D-09).
    const late = await send('PATCH', `/scheduling/allocations/${o.id}`, s.ownerToken, {
      version: 2,
      startsAtMinute: 23 * H,
    });
    expect(late.status, await late.clone().text()).toBe(200);
    // Wednesday's hours are a piece of the same allocation (planner-tracker D-01).
    const lateSaved = await body(AllocationSaveResult, late);
    expect(lateSaved.allocation).toMatchObject({
      byClock: true,
      pieces: [piece(TUE, 23 * H, 24 * H), piece(WED, 0, 2 * H)],
    });
    expect(lateSaved.shifted).toEqual([]);

    const removed = await send('DELETE', `/scheduling/allocations/${o.id}?version=3`, s.ownerToken);
    expect(removed.status, await removed.clone().text()).toBe(200);
  });
});
