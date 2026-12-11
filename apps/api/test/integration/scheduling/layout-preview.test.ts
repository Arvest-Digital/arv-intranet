import { env } from 'cloudflare:test';
import { AllocationSaveResult, LayoutPreview } from '@arv/contracts/scheduling';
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
 * Schedule-effort-allocations T27 — the allocation form's computed end before saving
 * (`getLayoutPreview`; BRIEF AC-01; owner ruling 2026-12-03 on open question 13) through the real
 * Worker and Postgres. Ann's queue is A (Mon 8 h) → B (Tue 8 h) → gap (Wed) → C (Thu 8 h), two
 * weeks ahead, created through the api so its layouts are the ones a save stores.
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
const previewOf = (token: string, query: Record<string, string>) =>
  read(`/scheduling/layout-preview?${new URLSearchParams(query)}`, token);

describe('GET /scheduling/layout-preview', () => {
  it('answers 403 to a viewer, 400 for a bad query or a broken rule, 404 for an unknown person', async () => {
    const s = await setup();
    const query = {
      employeeId: s.ann,
      projectId: s.atlas,
      startsOn: WED,
      startsAtMinute: String(9 * H),
      estimateMinutes: String(8 * H),
    };
    expect((await previewOf(s.viewer, query)).status).toBe(403);
    expect((await previewOf(s.planner, { ...query, estimateMinutes: 'x' })).status).toBe(400);
    const offStep = await previewOf(s.planner, { ...query, startsAtMinute: String(9 * H + 5) });
    expect(offStep.status).toBe(400);
    expect((await errorOf(offStep)).code).toBe('scheduling.invalid_allocation');
    expect((await previewOf(s.planner, { ...query, employeeId: UNKNOWN_ID })).status).toBe(404);
  });

  it('shows Wed 10:00 + 20 h ending Fri 12:00 and what it would push, saving nothing (AC-01)', async () => {
    const s = await setup();
    const res = await previewOf(s.planner, {
      employeeId: s.ann,
      projectId: s.atlas,
      startsOn: WED,
      startsAtMinute: String(10 * H),
      estimateMinutes: String(20 * H),
      // Ordinary work: a create without a mode previews by the clock (overtime D-07).
      byClock: 'false',
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const preview = await body(LayoutPreview, res);
    // Wed 10–18 fills the gap, Thu 9–18 lands on C (it moves behind), Fri 9–12; Thu and Fri are
    // new day parts (D-22), and C, pushed to Fri 12:00, is cut at its day's end.
    expect(preview).toMatchObject({
      startsAt: { date: WED, minute: 10 * H },
      endsAt: { date: addDays(MON, 4), minute: 12 * H },
      estimateMinutes: 20 * H,
      touchesPast: false,
    });
    expect(preview.shifted.map((m) => [m.allocationId, m.kind, m.after?.startsAt.date])).toEqual([
      [null, 'created', THU],
      [null, 'created', addDays(MON, 4)],
      [s.c, 'split', addDays(MON, 4)],
      [null, 'created', addDays(MON, 7)],
    ]);
    // Nothing was saved: C is where it was.
    const c = await read(`/scheduling/allocations/${s.c}`, s.planner);
    expect(c.status).toBe(200);
    expect(JSON.stringify(await c.json())).toContain(`"version":1`);
  });

  it('previews a change of an allocation by its id alone', async () => {
    const s = await setup();
    // Its person and project are its own: only the allocation and the terms are sent.
    const res = await previewOf(s.planner, {
      allocationId: s.a,
      startsOn: MON,
      startsAtMinute: String(9 * H),
      estimateMinutes: String(12 * H),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const preview = await body(LayoutPreview, res);
    // Its Tuesday hours are a new day part (D-22); B, pushed to 12:00, is cut at its day's end.
    expect(preview.endsAt).toEqual({ date: TUE, minute: 12 * H });
    expect(preview.estimateMinutes).toBe(12 * H);
    expect(preview.shifted.map((m) => [m.allocationId, m.kind, m.after?.startsAt])).toEqual([
      [null, 'created', { date: TUE, minute: 9 * H }],
      [s.b, 'split', { date: TUE, minute: 12 * H }],
      [null, 'created', { date: WED, minute: 9 * H }],
    ]);
  });
});
