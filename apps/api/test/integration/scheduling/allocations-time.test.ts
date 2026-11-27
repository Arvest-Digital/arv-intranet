import { env } from 'cloudflare:test';
import {
  Allocation,
  AllocationHistoryPage,
  AllocationImpact,
  AllocationRuleViolations,
} from '@arv/contracts/scheduling';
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
 * T19 — the daily time interval on allocation saves through the real Worker (schedule-daily-view
 * AC-23 – AC-26; openapi.yaml `createAllocation`, `updateAllocation`): the interval rules, an
 * interval change from today on a started allocation, and time overlaps in the confirmation.
 */

beforeEach(resetDb);

const DAY_MS = 24 * 60 * 60 * 1000;
const H = 60;

/** Today and its neighbours in the Worker's company time zone (wrangler `COMPANY_TIME_ZONE`). */
const day = (offset: number) => calendarDateIn(env.COMPANY_TIME_ZONE)(Date.now() + offset * DAY_MS);

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const mondayOf = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
};

/** Next week, wholly in the future: Monday to Friday. */
const MONDAY = addDays(mondayOf(day(0)), 7);
const TUESDAY = addDays(MONDAY, 1);
const FRIDAY = addDays(MONDAY, 4);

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

const detailsOf = <S extends Schema.Schema.AnyNoContext>(
  schema: S,
  error: { readonly details?: unknown },
): Schema.Schema.Type<S> => Schema.decodeUnknownSync(schema)(error.details);

/**
 * A planner (edit-allocations); Ann works Monday to Friday, 40 h a week (08:00 a day, working hours
 * from the default start); Atlas and Beacon are open client projects, Sick leave a leave project.
 */
const setup = () =>
  withDb(async (db) => {
    const [planner] = await seedUsers(db, [makeUser({ name: 'Test Planner' })]);
    const [planners] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
    ]);
    await seedUserAccessRoles(db, [{ userId: planner!.id, accessRoleId: planners!.id }]);
    const [session] = await seedSessions(db, [makeSession({ userId: planner!.id })]);
    const [ann] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        employmentStart: day(-400),
        lastChangedBy: planner!.id,
      }),
    ]);
    const [atlas, beacon, sick] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Beacon' }),
      makeProject({ name: 'Sick leave', type: 'leave' }),
    ]);
    return {
      token: session!.token,
      planner: planner!,
      ann: ann!,
      atlas: atlas!,
      beacon: beacon!,
      sick: sick!,
    };
  });

type Setup = Awaited<ReturnType<typeof setup>>;

const seedAnn = (
  s: Setup,
  projectId: string,
  segment: {
    startsOn: string;
    endsOn: string;
    startsAtMinute: number | null;
    endsAtMinute: number | null;
  },
) =>
  withDb(async (db) => {
    const [allocation] = await seedAllocations(db, [
      makeAllocation({
        employeeId: s.ann.id,
        projectId,
        segments: [segment],
        lastChangedBy: s.planner.id,
      }),
    ]);
    return allocation!;
  });

const annOn = (s: Setup, projectId: string, overrides: Record<string, unknown> = {}) => ({
  employeeId: s.ann.id,
  projectId,
  startsOn: TUESDAY,
  endsOn: TUESDAY,
  startsAtMinute: 9 * H,
  endsAtMinute: 13 * H,
  ...overrides,
});

describe('AC-24: the interval rules refuse a save as Invalid', () => {
  it('refuses an end not after the start on create and on change with interval_end_not_after_start', async () => {
    const s = await setup();
    const created = await send(
      'POST',
      '/scheduling/allocations',
      s.token,
      annOn(s, s.atlas.id, { startsAtMinute: 13 * H, endsAtMinute: 13 * H }),
    );
    expect(created.status).toBe(400);
    const createError = await errorOf(created);
    expect(createError).toMatchObject({
      _tag: 'ValidationError',
      code: 'scheduling.invalid_allocation',
      message: 'The end must be after the start, and times go in 15-minute steps',
    });
    expect(detailsOf(AllocationRuleViolations, createError).rules).toEqual([
      'interval_end_not_after_start',
    ]);

    const seeded = await seedAnn(s, s.atlas.id, {
      startsOn: MONDAY,
      endsOn: FRIDAY,
      startsAtMinute: 9 * H,
      endsAtMinute: 13 * H,
    });
    const changed = await send('PATCH', `/scheduling/allocations/${seeded.id}`, s.token, {
      version: 1,
      startsAtMinute: 14 * H,
      endsAtMinute: 10 * H,
    });
    expect(changed.status).toBe(400);
    const changeError = await errorOf(changed);
    expect(changeError).toMatchObject({
      _tag: 'ValidationError',
      code: 'scheduling.invalid_allocation',
    });
    expect(detailsOf(AllocationRuleViolations, changeError).rules).toEqual([
      'interval_end_not_after_start',
    ]);
  });

  it('refuses a time off the 15-minute step on create and on change; nothing is saved', async () => {
    const s = await setup();
    const created = await send(
      'POST',
      '/scheduling/allocations',
      s.token,
      annOn(s, s.atlas.id, { startsAtMinute: 9 * H + 10 }),
    );
    expect(created.status).toBe(400);
    const createError = await errorOf(created);
    expect(createError).toMatchObject({
      _tag: 'ValidationError',
      code: 'scheduling.invalid_allocation',
    });
    expect(detailsOf(AllocationRuleViolations, createError).rules).toEqual([
      'interval_off_quarter_hour',
    ]);

    const seeded = await seedAnn(s, s.atlas.id, {
      startsOn: MONDAY,
      endsOn: FRIDAY,
      startsAtMinute: 9 * H,
      endsAtMinute: 13 * H,
    });
    const changed = await send('PATCH', `/scheduling/allocations/${seeded.id}`, s.token, {
      version: 1,
      startsAtMinute: 9 * H,
      endsAtMinute: 13 * H + 5,
    });
    expect(changed.status).toBe(400);
    const changeError = await errorOf(changed);
    expect(changeError).toMatchObject({
      _tag: 'ValidationError',
      code: 'scheduling.invalid_allocation',
    });
    expect(detailsOf(AllocationRuleViolations, changeError).rules).toEqual([
      'interval_off_quarter_hour',
    ]);

    const read = await send('GET', `/scheduling/allocations/${seeded.id}`, s.token);
    expect((await body(Allocation, read)).version).toBe(1);
  });

  it('refuses a time on leave (interval_on_leave); leave is booked without one', async () => {
    const s = await setup();
    const onLeaveProject = await send(
      'POST',
      '/scheduling/allocations',
      s.token,
      annOn(s, s.sick.id),
    );
    expect(onLeaveProject.status).toBe(400);
    const createError = await errorOf(onLeaveProject);
    expect(createError).toMatchObject({
      _tag: 'ValidationError',
      code: 'scheduling.invalid_allocation',
      message: 'Leave takes no time of day; book it as leave',
    });
    expect(detailsOf(AllocationRuleViolations, createError).rules).toEqual(['interval_on_leave']);

    const leave = await seedAnn(s, s.sick.id, {
      startsOn: TUESDAY,
      endsOn: TUESDAY,
      startsAtMinute: null,
      endsAtMinute: null,
    });
    const changed = await send('PATCH', `/scheduling/allocations/${leave.id}`, s.token, {
      version: 1,
      startsAtMinute: 9 * H,
      endsAtMinute: 13 * H,
    });
    expect(changed.status).toBe(400);
    expect(detailsOf(AllocationRuleViolations, await errorOf(changed)).rules).toEqual([
      'interval_on_leave',
    ]);

    // The leave form's body carries no time at all (AC-23).
    const booked = await send('POST', '/scheduling/leave', s.token, {
      employeeId: s.ann.id,
      projectId: s.sick.id,
      startsOn: FRIDAY,
      endsOn: FRIDAY,
    });
    expect(booked.status).toBe(201);
    expect((await body(Allocation, booked)).segments).toEqual([
      { startsOn: FRIDAY, endsOn: FRIDAY, startsAtMinute: null, endsAtMinute: null },
    ]);
  });
});

describe('AC-23: an interval change on a started allocation applies from today', () => {
  it('ends the current segment yesterday, opens one from today, and keeps the past days', async () => {
    const s = await setup();
    const seeded = await seedAnn(s, s.atlas.id, {
      startsOn: day(-10),
      endsOn: day(20),
      startsAtMinute: 9 * H,
      endsAtMinute: 13 * H,
    });

    const res = await send('PATCH', `/scheduling/allocations/${seeded.id}`, s.token, {
      version: 1,
      startsAtMinute: 14 * H,
      endsAtMinute: 16 * H,
    });
    expect(res.status).toBe(200);
    const saved = await body(Allocation, res);
    expect(saved.version).toBe(2);
    expect(saved.segments).toEqual([
      { startsOn: day(-10), endsOn: day(-1), startsAtMinute: 9 * H, endsAtMinute: 13 * H },
      { startsOn: day(0), endsOn: day(20), startsAtMinute: 14 * H, endsAtMinute: 16 * H },
    ]);

    const history = await send('GET', `/scheduling/allocations/${seeded.id}/history`, s.token);
    expect(history.status).toBe(200);
    const [latest] = (await body(AllocationHistoryPage, history)).items;
    expect(latest).toMatchObject({
      changeKind: 'changed',
      effectiveFrom: day(0),
      before: [
        { startsOn: day(-10), endsOn: day(20), startsAtMinute: 9 * H, endsAtMinute: 13 * H },
      ],
      after: saved.segments,
    });
  });
});

describe('AC-25, AC-26: time overlaps in the confirmation', () => {
  /** Ann on Atlas 09:00–13:00 every working day next week. */
  const seedMornings = (s: Setup) =>
    seedAnn(s, s.atlas.id, {
      startsOn: MONDAY,
      endsOn: FRIDAY,
      startsAtMinute: 9 * H,
      endsAtMinute: 13 * H,
    });

  it('warns that Tuesday is booked twice 11:00–12:00 naming both projects, then saves on confirm (AC-25)', async () => {
    const s = await setup();
    const mornings = await seedMornings(s);
    const input = annOn(s, s.beacon.id, { startsAtMinute: 11 * H, endsAtMinute: 12 * H });

    const first = await send('POST', '/scheduling/allocations', s.token, input);
    expect(first.status).toBe(409);
    const error = await errorOf(first);
    expect(error).toMatchObject({
      _tag: 'ConfirmationRequired',
      code: 'scheduling.overbooking_confirmation_required',
      message: 'The resource will be booked twice on 1 day',
    });
    // Tuesday stays within its 8 h (4 h + 1 h): only the overlap is named.
    expect(detailsOf(AllocationImpact, error)).toEqual({
      overbookedDays: [],
      overbookedWeeks: [],
      workOnLeaveDays: [],
      timeOverlaps: [
        {
          date: TUESDAY,
          startMinute: 11 * H,
          endMinute: 12 * H,
          allocations: [
            {
              allocationId: mornings.id,
              project: { id: s.atlas.id, name: 'Atlas', type: 'client' },
            },
            { allocationId: null, project: { id: s.beacon.id, name: 'Beacon', type: 'client' } },
          ],
        },
      ],
    });

    const confirmed = await send('POST', '/scheduling/allocations', s.token, {
      ...input,
      confirm: true,
    });
    expect(confirmed.status).toBe(201);
    expect((await body(Allocation, confirmed)).segments).toEqual([
      { startsOn: TUESDAY, endsOn: TUESDAY, startsAtMinute: 11 * H, endsAtMinute: 12 * H },
    ]);
  });

  it('warns when a change extends an overlapping allocation onto new days', async () => {
    const s = await setup();
    await seedMornings(s);
    const overlapping = await seedAnn(s, s.beacon.id, {
      startsOn: TUESDAY,
      endsOn: TUESDAY,
      startsAtMinute: 11 * H,
      endsAtMinute: 12 * H,
    });

    const res = await send('PATCH', `/scheduling/allocations/${overlapping.id}`, s.token, {
      version: 1,
      endsOn: addDays(TUESDAY, 1),
    });
    expect(res.status).toBe(409);
    const impact = detailsOf(AllocationImpact, await errorOf(res));
    // Only Wednesday is new; Tuesday's overlap is unchanged.
    expect(impact.timeOverlaps.map((o) => [o.date, o.allocations[1].allocationId])).toEqual([
      [addDays(TUESDAY, 1), overlapping.id],
    ]);
  });

  it('saves 17:00–19:00, outside the 09:00–17:00 working hours and overlapping nothing, without a warning (AC-26)', async () => {
    const s = await setup();
    await seedMornings(s);
    const res = await send(
      'POST',
      '/scheduling/allocations',
      s.token,
      annOn(s, s.beacon.id, { startsAtMinute: 17 * H, endsAtMinute: 19 * H }),
    );
    expect(res.status).toBe(201);
    expect((await body(Allocation, res)).segments).toEqual([
      { startsOn: TUESDAY, endsOn: TUESDAY, startsAtMinute: 17 * H, endsAtMinute: 19 * H },
    ]);
  });

  it('names no overlap for leave: booking leave over work warns of the work on leave only', async () => {
    const s = await setup();
    await seedMornings(s);
    const res = await send('POST', '/scheduling/leave', s.token, {
      employeeId: s.ann.id,
      projectId: s.sick.id,
      startsOn: TUESDAY,
      endsOn: TUESDAY,
    });
    expect(res.status).toBe(409);
    const impact = detailsOf(AllocationImpact, await errorOf(res));
    expect(impact.timeOverlaps).toEqual([]);
    expect(impact.workOnLeaveDays).toHaveLength(1);
  });
});
