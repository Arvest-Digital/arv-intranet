import { env } from 'cloudflare:test';
import {
  AllocationDetail,
  AllocationHistoryPage,
  AllocationSaveResult,
  AllocationTermsConflictDetails,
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
 * Schedule-effort-allocations T08 — AC-17 and BRIEF §3 «Concurrency» (QS-4 «0 lost updates»): a
 * save writes several allocations of one person, so saves for one person are serialized by a
 * per-employee lock inside the unit of work. Two simultaneous saves for one person never
 * interleave: their work never overlaps and no estimate is lost. Two saves of one allocation from
 * the same version keep exactly one; the other is refused with the winner's values.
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

const ROUNDS = 5;

const send = (method: string, path: string, token: string, json: unknown) =>
  api(path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(json),
  });
const read = (path: string, token: string) =>
  api(path, { headers: { authorization: `Bearer ${token}` } });
const decode = async <S extends Schema.Schema.AnyNoContext>(schema: S, res: Response) =>
  Schema.decodeUnknownSync(schema)(await res.json()) as Schema.Schema.Type<S>;

/** Two planners; Ann works 09:00–17:00 Monday to Friday; Atlas and Beacon are open. */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Planner A' }),
      makeUser({ name: 'Test Planner B' }),
    ]);
    const [role] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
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
    const planners = users.map((u, i) => ({ ...u!, token: sessions[i]!.token }));
    return { planners, ann: ann!, atlas: atlas!, beacon: beacon! };
  });

/** Every laid-out day of Ann's work, as stored. */
const annPieces = (employeeId: string) =>
  withDb(async (db) => {
    const { rows } = await db.execute<{
      allocation_id: string;
      day: string;
      starts_at_minute: number;
      ends_at_minute: number;
    }>(
      `SELECT s.allocation_id, s.starts_on::text AS day, s.starts_at_minute, s.ends_at_minute
       FROM scheduling.allocation_segments s
       JOIN scheduling.allocations a ON a.id = s.allocation_id
       WHERE a.employee_id = '${employeeId}' AND a.estimate_minutes IS NOT NULL
       ORDER BY s.starts_on, s.starts_at_minute`,
    );
    return rows;
  });

describe('saves for one person are serialized (AC-17, BRIEF §3 «Concurrency»)', () => {
  it('two simultaneous creates at the same start never overlap and lose no estimate', async () => {
    const { planners, ann, atlas, beacon } = await setup();
    const [a, b] = planners as [(typeof planners)[0], (typeof planners)[0]];

    for (let round = 0; round < ROUNDS; round++) {
      // Each round on its own week, two weeks ahead and later.
      const monday = addDays(mondayOf(day(0)), 14 + 7 * round);
      const create = (who: { token: string }, projectId: string) =>
        send('POST', '/scheduling/allocations', who.token, {
          byClock: false,
          employeeId: ann.id,
          projectId,
          startsOn: monday,
          startsAtMinute: 9 * H,
          estimateMinutes: 12 * H,
        });
      const [resA, resB] = await Promise.all([create(a, atlas.id), create(b, beacon.id)]);
      expect([resA.status, resB.status]).toEqual([201, 201]);
      // The later save saw the first: it split or pushed it, so it names it in `shifted`.
      const results = [
        await decode(AllocationSaveResult, resA),
        await decode(AllocationSaveResult, resB),
      ];
      expect(results.some((r) => r.shifted.length > 0)).toBe(true);
    }

    const pieces = await annPieces(ann.id);
    // No two pieces of Ann's work share a minute.
    for (let i = 1; i < pieces.length; i++) {
      const before = pieces[i - 1]!;
      const piece = pieces[i]!;
      if (before.day === piece.day) {
        expect(piece.starts_at_minute).toBeGreaterThanOrEqual(before.ends_at_minute);
      }
    }
    // Every estimate is kept: 2 × 12 h per round.
    const total = pieces.reduce((sum, p) => sum + p.ends_at_minute - p.starts_at_minute, 0);
    expect(total).toBe(ROUNDS * 24 * H);
  });

  it('keeps one of two simultaneous changes of one allocation and refuses the other with the current values', async () => {
    const { planners, ann, atlas } = await setup();
    const [a, b] = planners as [(typeof planners)[0], (typeof planners)[0]];
    const monday = addDays(mondayOf(day(0)), 14);
    const createdRes = await send('POST', '/scheduling/allocations', a.token, {
      byClock: false,
      employeeId: ann.id,
      projectId: atlas.id,
      startsOn: monday,
      startsAtMinute: 9 * H,
      estimateMinutes: 8 * H,
    });
    const { allocation } = await decode(AllocationSaveResult, createdRes);
    const path = `/scheduling/allocations/${allocation.id}`;
    const estimate = { [a.id]: 12 * H, [b.id]: 4 * H };

    const [resA, resB] = await Promise.all([
      send('PATCH', path, a.token, { version: 1, estimateMinutes: estimate[a.id] }),
      send('PATCH', path, b.token, { version: 1, estimateMinutes: estimate[b.id] }),
    ]);
    expect([resA.status, resB.status].sort()).toEqual([200, 409]);
    const [winner, refused] = resA.status === 200 ? [a, resB] : ([b, resA] as const);

    const { error } = await decode(ApiErrorBody, refused);
    expect(error).toMatchObject({
      _tag: 'Conflict',
      code: 'scheduling.version_conflict',
      message: `${winner.name} changed this allocation meanwhile`,
    });
    const { current } = Schema.decodeUnknownSync(AllocationTermsConflictDetails)(error.details);
    expect(current).toMatchObject({
      version: 2,
      estimateMinutes: estimate[winner.id],
      lastChangedBy: { id: winner.id },
    });

    // Only the winner's change was stored: its estimate, one `changed` entry.
    const stored = await decode(AllocationDetail, await read(path, a.token));
    expect(stored).toMatchObject({ version: 2, estimateMinutes: estimate[winner.id] });
    const history = await decode(AllocationHistoryPage, await read(`${path}/history`, a.token));
    const changes = history.items.filter((item) => item.changeKind === 'changed');
    expect(changes).toHaveLength(1);
    expect(changes[0]!.changedBy.id).toBe(winner.id);
  });
});
