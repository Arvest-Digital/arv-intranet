import { env } from 'cloudflare:test';
import {
  AllocationRemovalResult,
  AllocationSaveResult,
  AllocationSplitParts,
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
 * Schedule-effort-allocations T31 — removing a split allocation as a whole (BRIEF D-21, AC-24)
 * through the real Worker and Postgres: `listSplitParts` names the parts; `removeAllocation` with
 * `scope=split` removes them all in one unit of work under the person's lock, each part `removed`
 * in its history, the chain closing up; a part before today asks the past confirmation first and
 * nothing changes until it is given. The removal carries the parts listed with their versions and
 * is refused as a conflict, nothing removed, when they changed meanwhile (ruling 2026-12-09).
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
/** Monday two weeks back: wholly before today. */
const PAST_MON = addDays(mondayOf(day(0)), -14);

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

const newPart = (result: Schema.Schema.Type<typeof AllocationSaveResult>) => {
  const part = result.shifted.find((m) => m.before === null)?.allocationId;
  if (part == null) throw new Error('the create split nothing');
  return part;
};

/**
 * AC-24's chain on one day, so no day cut comes in (D-22): A (7 h from `monday` 09:00) split by X
 * at 11:00 and by Y at 14:00, an hour each: A1 09–11 → X → A2 12–14 → Y → A3 15–18.
 */
const splitTwice = async (s: Setup, monday = MON) => {
  const past = monday < day(0) ? { confirmPast: true } : {};
  const a = await saved(
    await create(s, { startsOn: monday, estimateMinutes: 7 * H, title: 'Feature', ...past }),
  );
  const hourAt = (hour: number) =>
    create(s, {
      projectId: s.beacon.id,
      startsOn: monday,
      startsAtMinute: hour * H,
      estimateMinutes: H,
      ...past,
    });
  const x = await saved(await hourAt(11));
  const y = await saved(await hourAt(14));
  return {
    a1: a.allocation.id,
    x: x.allocation.id,
    a2: newPart(x),
    y: y.allocation.id,
    a3: newPart(y),
  };
};

/** Ann's work as stored: id, start, estimate, version. */
const annWork = (s: Setup) =>
  withDb(async (db) => {
    const { rows } = await db.execute<{
      id: string;
      starts_on: string;
      estimate_minutes: number;
      version: number;
    }>(
      `SELECT id, starts_on::text, estimate_minutes, version FROM scheduling.allocations
       WHERE employee_id = '${s.ann.id}' AND estimate_minutes IS NOT NULL
       ORDER BY starts_on, starts_at_minute`,
    );
    return rows;
  });

const lastHistory = (id: string) =>
  withDb(async (db) => {
    const { rows } = await db.execute<{ change_kind: string; joined_into: string | null }>(
      `SELECT change_kind, joined_into FROM scheduling.allocation_history
       WHERE allocation_id = '${id}' ORDER BY created_at DESC, id DESC LIMIT 1`,
    );
    return rows[0];
  });

const versionOf = async (s: Setup, id: string) =>
  (await annWork(s)).find((r) => r.id === id)?.version as number;

/** The parts `listSplitParts` names for `id`, as the removal's `parts` carries them. */
const listedParts = async (s: Setup, id: string, token = s.tokens[0]) => {
  const res = await send('GET', `/scheduling/allocations/${id}/split-parts`, token);
  expect(res.status, await res.clone().text()).toBe(200);
  const { parts } = await body(AllocationSplitParts, res);
  return parts.map((p) => `${p.allocationId}:${p.version}`).join(',');
};

/** «All N parts»: the parts listed now, unless `parts` (listed earlier) is given. */
const removeAll = async (
  s: Setup,
  id: string,
  version: number,
  extra = '',
  parts?: string,
  token = s.tokens[0],
) =>
  send(
    'DELETE',
    `/scheduling/allocations/${id}?version=${version}&scope=split&parts=${
      parts ?? (await listedParts(s, id, token))
    }${extra}`,
    token,
  );

describe('remove a split allocation as a whole (D-21, AC-24)', () => {
  it('lists the parts, then removes A1, A2 and A3 in one save; X and Y close up; each part `removed`', async () => {
    const s = await setup();
    const { a1, x, a2, y, a3 } = await splitTwice(s);

    const listed = await send('GET', `/scheduling/allocations/${a2}/split-parts`, s.tokens[0]);
    expect(listed.status, await listed.clone().text()).toBe(200);
    const { parts } = await body(AllocationSplitParts, listed);
    expect(parts.map((p) => p.allocationId)).toEqual([a1, a2, a3]);
    expect(parts.reduce((sum, p) => sum + p.estimateMinutes, 0)).toBe(7 * H);

    const res = await removeAll(s, a2, await versionOf(s, a2));
    expect(res.status, await res.clone().text()).toBe(200);
    const removed = await body(AllocationRemovalResult, res);
    expect(removed.allocationId).toBe(a2);
    expect(removed.shifted.map((m) => [m.allocationId, m.kind, m.after === null])).toEqual([
      [a1, 'removed', true],
      [a3, 'removed', true],
      [x, 'shifted', false],
      [y, 'shifted', false],
    ]);

    expect((await annWork(s)).map((r) => [r.id, r.starts_on])).toEqual([
      [x, MON],
      [y, MON],
    ]);
    for (const part of [a1, a2, a3]) {
      expect(await lastHistory(part)).toEqual({ change_kind: 'removed', joined_into: null });
    }
    // The answer for a part that is gone.
    const gone = await send('GET', `/scheduling/allocations/${a2}/split-parts`, s.tokens[0]);
    expect(gone.status).toBe(404);
  });

  it('a stale version removes nothing: the parts stand or fall together', async () => {
    const s = await setup();
    const { a2 } = await splitTwice(s);
    const before = await annWork(s);
    const res = await removeAll(s, a2, (await versionOf(s, a2)) + 3);
    expect(res.status).toBe(409);
    expect((await body(ApiErrorBody, res)).error.code).toBe('scheduling.version_conflict');
    expect(await annWork(s)).toEqual(before);
  });

  it('a part split again between the list and the removal: 409, nothing removed (ruling 2026-12-09)', async () => {
    const s = await setup();
    const { a2, a3 } = await splitTwice(s);
    const parts = await listedParts(s, a2);
    // A3 (15–18) split again at 16:00: a new part joins the split.
    const again = await saved(
      await create(s, { projectId: s.beacon.id, startsAtMinute: 16 * H, estimateMinutes: H }),
    );
    expect(again.shifted.map((m) => m.allocationId)).toContain(a3);
    const before = await annWork(s);
    const historyBefore = await lastHistory(a2);

    const res = await removeAll(s, a2, await versionOf(s, a2), '', parts);
    expect(res.status, await res.clone().text()).toBe(409);
    const { error } = await body(ApiErrorBody, res);
    expect(error.code).toBe('scheduling.version_conflict');
    // The asked part's current values, as for one allocation (AC-07b).
    expect((error.details as { current: { id: string } }).current.id).toBe(a2);
    expect(await annWork(s)).toEqual(before);
    expect(await lastHistory(a2)).toEqual(historyBefore);

    // Read again, confirmed again: all five parts go (A3's rest after Z runs on into Tuesday,
    // a day part of its own, D-22).
    const current = await listedParts(s, a2);
    expect(current.split(',')).toHaveLength(5);
    const done = await removeAll(s, a2, await versionOf(s, a2), '', current);
    expect(done.status, await done.clone().text()).toBe(200);
    expect((await annWork(s)).map((r) => r.estimate_minutes)).toEqual([H, H, H]);
  });

  it('a part changed meanwhile (another version) is refused; nothing removed', async () => {
    const s = await setup();
    const { a1, a2 } = await splitTwice(s);
    const parts = await listedParts(s, a2);
    const renamed = await send('PATCH', `/scheduling/allocations/${a1}`, s.tokens[1], {
      version: await versionOf(s, a1),
      title: 'Renamed',
    });
    expect(renamed.status, await renamed.clone().text()).toBe(200);
    const before = await annWork(s);
    const res = await removeAll(s, a2, await versionOf(s, a2), '', parts);
    expect(res.status).toBe(409);
    expect((await body(ApiErrorBody, res)).error.code).toBe('scheduling.version_conflict');
    expect(await annWork(s)).toEqual(before);
  });

  it('scope=split without the listed parts is refused as invalid', async () => {
    const s = await setup();
    const { a2 } = await splitTwice(s);
    const res = await send(
      'DELETE',
      `/scheduling/allocations/${a2}?version=${await versionOf(s, a2)}&scope=split`,
      s.tokens[0],
    );
    expect(res.status).toBe(400);
    expect((await body(ApiErrorBody, res)).error.code).toBe('platform.validation_failed');
  });

  it('with a part before today asks to confirm everything that moves; nothing changes until confirmed', async () => {
    const s = await setup();
    const { a1, x, a2, y, a3 } = await splitTwice(s, PAST_MON);
    const before = await annWork(s);

    const asked = await removeAll(s, a3, await versionOf(s, a3));
    expect(asked.status, await asked.clone().text()).toBe(409);
    const { error } = await body(ApiErrorBody, asked);
    expect(error.code).toBe('scheduling.past_change_needs_confirmation');
    const affected = (error.details as { affected: Array<{ allocationId: string; kind: string }> })
      .affected;
    expect(affected.map((m) => [m.allocationId, m.kind])).toEqual([
      [a3, 'removed'],
      [a1, 'removed'],
      [a2, 'removed'],
      [x, 'shifted'],
      [y, 'shifted'],
    ]);
    expect(await annWork(s)).toEqual(before);

    const confirmed = await removeAll(s, a3, await versionOf(s, a3), '&confirmPast=true');
    expect(confirmed.status, await confirmed.clone().text()).toBe(200);
    expect((await annWork(s)).map((r) => [r.id, r.starts_on])).toEqual([
      [x, PAST_MON],
      [y, PAST_MON],
    ]);
  });

  it('runs under the person’s lock: a save of the same person at once never interleaves', async () => {
    const s = await setup();
    const { a2 } = await splitTwice(s);
    const [removal, other] = await Promise.all([
      removeAll(s, a2, await versionOf(s, a2)),
      create(s, { projectId: s.beacon.id, startsOn: addDays(MON, 14) }, s.tokens[1]),
    ]);
    expect([removal.status, other.status]).toEqual([200, 201]);
    const work = await annWork(s);
    // X, Y and the other save's allocation; nothing of A left.
    expect(work.map((r) => r.estimate_minutes)).toEqual([H, H, DAY]);
    expect(work[0]?.starts_on).toBe(MON);
  });

  it('only this part (no scope) removes the one part, as before', async () => {
    const s = await setup();
    const { a1, x, a2, y, a3 } = await splitTwice(s);
    const res = await send(
      'DELETE',
      `/scheduling/allocations/${a2}?version=${await versionOf(s, a2)}`,
      s.tokens[0],
    );
    expect(res.status).toBe(200);
    expect((await annWork(s)).map((r) => r.id)).toEqual([a1, x, y, a3]);
    expect((await annWork(s)).map((r) => r.estimate_minutes)).toEqual([2 * H, H, H, 3 * H]);
  });
});
