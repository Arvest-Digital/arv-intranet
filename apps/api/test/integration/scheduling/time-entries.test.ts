import { env } from 'cloudflare:test';
import { AllocationSaveResult, DayViewByPerson, TimeLog } from '@arv/contracts/scheduling';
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
 * Planner-tracker D-09 (stage 5) — logged time kept apart from the plan, through the real Worker
 * and Postgres (`scheduling.time_entries`): log a span, refuse a shared one, start and stop a
 * timer, show the logged minutes on the bar, and keep work with logged time from being removed.
 * A is 3 h by the clock yesterday from 10:00, so its time is in the past.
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

const YESTERDAY = day(-1);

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
    employeeId: s.ann,
    projectId: s.atlas,
    byClock: true,
    startsOn: YESTERDAY,
    startsAtMinute: 10 * H,
    estimateMinutes: 3 * H,
    title: 'Feature',
    confirmPast: true,
    ...overrides,
  });
  expect(res.status, await res.clone().text()).toBe(201);
  return (await body(AllocationSaveResult, res)).allocation;
};

const at = (minute: number) => ({ date: YESTERDAY, minute });

describe('logged time (planner-tracker D-09)', () => {
  it('logs a span, refuses a shared one, and shows the minutes on the bar', async () => {
    const s = await setup();
    const a = await created(s);
    const logged = await send('POST', `/scheduling/allocations/${a.id}/time-entries`, s.token, {
      startsAt: at(10 * H),
      endsAt: at(11 * H + 30),
    });
    expect(logged.status, await logged.clone().text()).toBe(201);
    expect(await body(TimeLog, logged)).toMatchObject({ loggedMinutes: 90, runningSince: null });

    const shared = await send('POST', `/scheduling/allocations/${a.id}/time-entries`, s.token, {
      startsAt: at(11 * H),
      endsAt: at(12 * H),
    });
    expect(shared.status).toBe(400);
    expect(await errorOf(shared)).toMatchObject({
      code: 'scheduling.invalid_time_entry',
      details: { rules: ['overlaps_logged_time'] },
    });

    const view = await send(
      'GET',
      `/scheduling/day-view?from=${mondayOf(YESTERDAY)}&weeks=1`,
      s.token,
    );
    expect(view.status, await view.clone().text()).toBe(200);
    const bar = (await body(DayViewByPerson, view)).rows
      .flatMap((r) => r.projects.flatMap((p) => p.allocations))
      .find((b) => b.id === a.id);
    expect(bar).toMatchObject({ loggedMinutes: 90, estimateMinutes: 3 * H });
  });

  it('starts and stops a timer; a stop under a minute logs nothing', async () => {
    const s = await setup();
    const a = await created(s);
    const started = await send('POST', `/scheduling/allocations/${a.id}/timer/start`, s.token);
    expect(started.status, await started.clone().text()).toBe(200);
    expect((await body(TimeLog, started)).runningSince).not.toBeNull();
    const stopped = await send('POST', `/scheduling/allocations/${a.id}/timer/stop`, s.token);
    expect(stopped.status, await stopped.clone().text()).toBe(200);
    expect(await body(TimeLog, stopped)).toMatchObject({ runningSince: null, entries: [] });
  });

  it('keeps work with logged time: removing it answers 409 has_logged_time', async () => {
    const s = await setup();
    const a = await created(s);
    const logged = await send('POST', `/scheduling/allocations/${a.id}/time-entries`, s.token, {
      startsAt: at(10 * H),
      endsAt: at(11 * H),
    });
    const [entry] = (await body(TimeLog, logged)).entries;
    const removed = await send(
      'DELETE',
      `/scheduling/allocations/${a.id}?version=${a.version}&confirmPast=true`,
      s.token,
    );
    expect(removed.status).toBe(409);
    expect(await errorOf(removed)).toMatchObject({ code: 'scheduling.has_logged_time' });
    // Its logged time removed first, it goes.
    const gone = await send('DELETE', `/scheduling/time-entries/${entry!.id}?version=1`, s.token);
    expect(gone.status, await gone.clone().text()).toBe(200);
    const again = await send(
      'DELETE',
      `/scheduling/allocations/${a.id}?version=${a.version}&confirmPast=true`,
      s.token,
    );
    expect(again.status, await again.clone().text()).toBe(200);
  });
});
