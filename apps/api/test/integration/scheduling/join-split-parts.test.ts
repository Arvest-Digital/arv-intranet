import { env } from 'cloudflare:test';
import {
  AllocationHistoryPage,
  AllocationRemovalResult,
  AllocationSaveResult,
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
import backfill from '../../../../../packages/migrations/drizzle/0011_scheduling_split_root_backfill.sql?raw';
import { api, resetDb, withDb } from '../../helpers';

/**
 * Schedule-effort-allocations T30 — split parts join back (BRIEF D-20, AC-23) through the real
 * Worker and Postgres: the save that makes two parts of one split neighbours joins them in its own
 * unit of work, under the person's lock; parts split before the rule get their lineage from the
 * backfill (migration 0011) and join on the next save in the person's chain.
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

/** Monday two weeks ahead; Ann works 40 h Monday to Friday from 09:00 (09:00–18:00, 9 h a day). */
const MON = addDays(mondayOf(day(0)), 14);
const FRI = addDays(MON, 4);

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

const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Planner A' }),
      makeUser({ name: 'Test Planner B' }),
    ]);
    const [role] = await seedAccessRoles(db, [
      makeAccessRole({
        name: 'Planners',
        permissionKeys: ['scheduling:edit-allocations', 'scheduling:view-whole-board'],
      }),
    ]);
    await seedUserAccessRoles(
      db,
      users.map((u) => ({ userId: u!.id, accessRoleId: role!.id })),
    );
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
    const [atlas, beacon] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Beacon' }),
    ]);
    return {
      tokens: sessions.map((s) => s!.token) as [string, string],
      ann: ann!,
      atlas: atlas!,
      beacon: beacon!,
    };
  });

type Setup = Awaited<ReturnType<typeof setup>>;

const create = (s: Setup, overrides: Record<string, unknown> = {}, token = s.tokens[0]) =>
  send('POST', '/scheduling/allocations', token, {
    byClock: false,
    employeeId: s.ann.id,
    projectId: s.atlas.id,
    startsOn: MON,
    startsAtMinute: 9 * H,
    estimateMinutes: DAY,
    ...overrides,
  });

const saved = async (res: Response) => {
  expect(res.status, await res.clone().text()).toBeLessThan(300);
  return body(AllocationSaveResult, res);
};

/**
 * A (Mon 09:00–15:00, «Feature») split by X at 12:00 for 2 h: A1 09–12 → X 12–14 → A2 14–17. All on
 * Monday: parts join only within one day (schedule-effort-allocations D-22).
 */
const split = async (s: Setup) => {
  const a = (await saved(await create(s, { estimateMinutes: 6 * H, title: 'Feature' }))).allocation;
  const x = await saved(
    await create(s, { projectId: s.beacon.id, startsAtMinute: 12 * H, estimateMinutes: 2 * H }),
  );
  const a2 = x.shifted.find((m) => m.before === null)?.allocationId;
  if (a2 == null) throw new Error('the create did not split A');
  return { a1: a.id, x: x.allocation, a2 };
};

/** Ann's work as stored: id, estimate, lineage. */
const annWork = (s: Setup) =>
  withDb(async (db) => {
    const { rows } = await db.execute<{
      id: string;
      starts_on: string;
      estimate_minutes: number;
      split_root: string | null;
    }>(
      `SELECT id, starts_on::text, estimate_minutes, split_root FROM scheduling.allocations
       WHERE employee_id = '${s.ann.id}' AND estimate_minutes IS NOT NULL
       ORDER BY starts_on, starts_at_minute`,
    );
    return rows;
  });

const historyRows = (id: string) =>
  withDb(async (db) => {
    const { rows } = await db.execute<{ change_kind: string; joined_into: string | null }>(
      `SELECT change_kind, joined_into FROM scheduling.allocation_history
       WHERE allocation_id = '${id}' ORDER BY created_at, id`,
    );
    return rows;
  });

describe('split parts join back (D-20, AC-23)', () => {
  it('a split stores the part’s lineage; moving X out joins A1 and A2 on the same save', async () => {
    const s = await setup();
    const { a1, x, a2 } = await split(s);
    expect((await annWork(s)).map((r) => [r.id, r.split_root])).toEqual([
      [a1, null],
      [x.id, null],
      [a2, a1],
    ]);

    const moved = await saved(
      await send('PATCH', `/scheduling/allocations/${x.id}`, s.tokens[0], {
        version: x.version,
        startsOn: FRI,
        startsAtMinute: 9 * H,
      }),
    );
    expect(moved.allocation).toMatchObject({ id: x.id, startsAt: { date: FRI, minute: 540 } });
    expect(moved.shifted.map((m) => [m.allocationId, m.kind])).toEqual([
      [a1, 'joined'],
      [a2, 'removed'],
    ]);
    expect(moved.shifted[0]?.after).toMatchObject({ endsAt: { date: MON, minute: 15 * H } });

    expect((await annWork(s)).map((r) => [r.id, r.estimate_minutes])).toEqual([
      [a1, 6 * H],
      [x.id, 2 * H],
    ]);
    expect(await historyRows(a1)).toEqual([
      { change_kind: 'created', joined_into: null },
      { change_kind: 'split', joined_into: null },
      { change_kind: 'joined', joined_into: null },
    ]);
    expect(await historyRows(a2)).toEqual([
      { change_kind: 'created', joined_into: null },
      { change_kind: 'removed', joined_into: a1 },
    ]);
    const page = await body(
      AllocationHistoryPage,
      await send('GET', `/scheduling/allocations/${a2}/history`, s.tokens[0]),
    );
    expect(page.items.at(-1)).toMatchObject({ changeKind: 'removed', joinedInto: a1 });
  });

  it('removing X between the parts joins them; the removal answers the join', async () => {
    const s = await setup();
    const { a1, x, a2 } = await split(s);
    const res = await send(
      'DELETE',
      `/scheduling/allocations/${x.id}?version=${x.version}`,
      s.tokens[0],
    );
    expect(res.status, await res.clone().text()).toBe(200);
    const removed = await body(AllocationRemovalResult, res);
    expect(removed.shifted.map((m) => [m.allocationId, m.kind])).toEqual([
      [a1, 'joined'],
      [a2, 'removed'],
    ]);
    expect((await annWork(s)).map((r) => [r.id, r.estimate_minutes])).toEqual([[a1, 6 * H]]);
  });

  it('a save that joins and a save on the same person at once never interleave: no estimate is lost', async () => {
    const s = await setup();
    const { x } = await split(s);
    const [move, other] = await Promise.all([
      send('PATCH', `/scheduling/allocations/${x.id}`, s.tokens[0], {
        version: x.version,
        startsOn: FRI,
        startsAtMinute: 9 * H,
      }),
      create(s, { projectId: s.beacon.id, startsOn: addDays(MON, 7) }, s.tokens[1]),
    ]);
    expect([move.status, other.status]).toEqual([200, 201]);
    const work = await annWork(s);
    // A whole again, X on Friday, the other save's allocation the week after.
    expect(work.map((r) => r.estimate_minutes)).toEqual([6 * H, 2 * H, DAY]);
    expect(work.reduce((sum, r) => sum + r.estimate_minutes, 0)).toBe(8 * H + DAY);
  });

  it('parts split before the rule get their lineage from the backfill and join on the next save', async () => {
    const s = await setup();
    const { a1, x, a2 } = await split(s);
    // Split again inside A2 so lineage runs through a part of a part: A2 → Y → A3.
    const y = await saved(
      await create(s, { projectId: s.beacon.id, startsAtMinute: 15 * H, estimateMinutes: H }),
    );
    const a3 = y.shifted.find((m) => m.before === null)?.allocationId as string;
    // The data as the code before the rule left it: no lineage on the allocations.
    await withDb((db) =>
      db.execute(
        `UPDATE scheduling.allocations SET split_root = NULL WHERE employee_id = '${s.ann.id}'`,
      ),
    );
    // Without lineage nothing joins: Y, then X, go and the parts stay apart (the old behaviour).
    for (const [id, version] of [
      [y.allocation.id, y.allocation.version],
      [x.id, x.version],
    ] as const) {
      const res = await send(
        'DELETE',
        `/scheduling/allocations/${id}?version=${version}`,
        s.tokens[0],
      );
      expect(res.status, await res.clone().text()).toBe(200);
    }
    expect((await annWork(s)).map((r) => r.id)).toEqual([a1, a2, a3]);

    // Migration 0011: follows history's split_of to the root, through A2 for A3.
    await withDb((db) => db.execute(backfill));
    expect((await annWork(s)).map((r) => [r.id, r.split_root])).toEqual([
      [a1, null],
      [a2, a1],
      [a3, a1],
    ]);

    // The next save in Ann's chain, anywhere, joins the three into A1.
    const next = await saved(
      await create(s, { projectId: s.beacon.id, startsOn: addDays(MON, 14) }),
    );
    expect(next.shifted.map((m) => [m.allocationId, m.kind])).toEqual([
      [a1, 'joined'],
      [a2, 'removed'],
      [a3, 'removed'],
    ]);
    const work = await annWork(s);
    expect(work.map((r) => [r.id, r.estimate_minutes])).toEqual([
      [a1, 6 * H],
      [next.allocation.id, DAY],
    ]);
    expect((await historyRows(a3)).at(-1)).toEqual({ change_kind: 'removed', joined_into: a1 });
  });
});
