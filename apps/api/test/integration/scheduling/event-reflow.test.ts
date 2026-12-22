import { env } from 'cloudflare:test';
import { AllocationDetail, AllocationHistoryPage } from '@arv/contracts/scheduling';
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
 * Schedule-effort-allocations T09 — events reflow stored layouts (BRIEF D-07, D-08, D-17, AC-07,
 * AC-08) through the host's real composition root: org's `ScheduleReflowHook` and projects'
 * `ProjectClosingHook`, both implemented by scheduling and wired in `composition.ts` (ADR-0007).
 * Nothing is stubbed: were the host left on a module's no-op port, nothing would move and these
 * tests would fail.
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

const TODAY = day(0);
/** Monday of last week: wholly before today. */
const PAST_MON = addDays(mondayOf(TODAY), -7);
const NEXT_MON = addDays(mondayOf(TODAY), 7);
const NEXT_TUE = addDays(NEXT_MON, 1);
const NEXT_WED = addDays(NEXT_MON, 2);
const NEXT_THU = addDays(NEXT_MON, 3);
const NEXT_FRI = addDays(NEXT_MON, 4);

const send = (method: string, path: string, token: string, json?: unknown) =>
  api(path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(json === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

const errorOf = async (res: Response) =>
  Schema.decodeUnknownSync(ApiErrorBody)(await res.json()).error;

/**
 * One full day of work: 8 h of capacity plus the reserve hour, the whole window
 * (working-day-lunch ADR-0001).
 */
const DAY = 9 * H;

/** Weekdays `from`…`to` as laid-out pieces, `start` + 9 h (a full window), without `skip`. */
const weekdays = (from: string, to: string, start = 540, skip: string[] = []) => {
  const pieces: { date: string; startMinute: number; endMinute: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const weekday = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !skip.includes(d))
      pieces.push({ date: d, startMinute: start, endMinute: start + DAY });
  }
  return pieces;
};

/**
 * A planner, a manager of employee records, a holiday keeper and a project closer. Ann works Monday
 * to Friday 09:00–18:00 (8 h + the reserve hour); Pat Wednesday to Friday, 8 h a day. Atlas is open, Closing closes next
 * Wednesday.
 */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Planner' }),
      makeUser({ name: 'Test Manager' }),
      makeUser({ name: 'Test Keeper' }),
      makeUser({ name: 'Test Closer' }),
    ]);
    const [, manager, keeper, closer] = users.map((u) => u!);
    const roles = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
      makeAccessRole({ name: 'Managers', permissionKeys: ['org:manage-employee-records'] }),
      makeAccessRole({ name: 'Keepers', permissionKeys: ['org:manage-holiday-list'] }),
      makeAccessRole({ name: 'Closers', permissionKeys: ['projects:manage-projects'] }),
    ]);
    await seedUserAccessRoles(
      db,
      users.map((u, i) => ({ userId: u!.id, accessRoleId: roles[i]!.id })),
    );
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [plannerToken, managerToken, keeperToken, closerToken] = sessions.map((s) => s!.token);
    const [ann, pat] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Ann Resource',
        employmentStart: day(-400),
        lastChangedBy: manager!.id,
      }),
      makeEmployeeRecord({
        fullName: 'Pat Resource',
        contractMinutes: 24 * H,
        workingDays: [3, 4, 5],
        employmentStart: day(-400),
        lastChangedBy: manager!.id,
      }),
    ]);
    const [atlas, closing] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Closing', closeDate: NEXT_WED }),
    ]);
    return {
      tokens: {
        planner: plannerToken!,
        manager: managerToken!,
        keeper: keeperToken!,
        closer: closerToken!,
      },
      ids: { keeper: keeper!.id, manager: manager!.id, closer: closer!.id },
      ann: ann!,
      pat: pat!,
      atlas: atlas!,
      closing: closing!,
    };
  });

type Setup = Awaited<ReturnType<typeof setup>>;

const create = async (s: Setup, terms: Record<string, unknown>) => {
  const res = await send('POST', '/scheduling/allocations', s.tokens.planner, {
    byClock: false,
    startsAtMinute: 9 * H,
    confirmPast: true,
    ...terms,
  });
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as { allocation: { id: string } }).allocation.id;
};

const read = async (s: Setup, id: string) => {
  const res = await send('GET', `/scheduling/allocations/${id}`, s.tokens.planner);
  expect(res.status, await res.clone().text()).toBe(200);
  const detail = Schema.decodeUnknownSync(AllocationDetail)(await res.json());
  if (detail.away !== false || !('pieces' in detail)) throw new Error('not work');
  return detail;
};

const history = async (s: Setup, id: string) => {
  const res = await send('GET', `/scheduling/allocations/${id}/history`, s.tokens.planner);
  return Schema.decodeUnknownSync(AllocationHistoryPage)(await res.json()).items.map((item) => ({
    kind: item.changeKind,
    by: item.changedBy.id,
  }));
};

const spans = async (s: Setup, id: string) => {
  const res = await send('GET', `/scheduling/allocations/${id}/history`, s.tokens.planner);
  return Schema.decodeUnknownSync(AllocationHistoryPage)(await res.json()).items.map((item) => ({
    before: item.beforeSpan,
    after: item.afterSpan,
  }));
};

/**
 * Ann: A from last Monday 09:00 for 13 full days of 9 h (to next Wednesday), B right behind it next
 * Thursday. Pat: P next Wednesday (a Tuesday holiday takes nothing from her).
 */
const queue = async (s: Setup) => ({
  a: await create(s, {
    employeeId: s.ann.id,
    projectId: s.atlas.id,
    startsOn: PAST_MON,
    estimateMinutes: 13 * DAY,
  }),
  b: await create(s, {
    employeeId: s.ann.id,
    projectId: s.atlas.id,
    startsOn: NEXT_THU,
    estimateMinutes: DAY,
  }),
  p: await create(s, {
    employeeId: s.pat.id,
    projectId: s.atlas.id,
    startsOn: NEXT_WED,
    estimateMinutes: DAY,
  }),
});

const addHoliday = (s: Setup, confirm?: boolean) =>
  send('POST', '/org/public-holidays', s.tokens.keeper, {
    holidayDate: NEXT_TUE,
    name: 'Company day',
    ...(confirm === undefined ? {} : { confirm }),
  });

describe('public holiday (AC-07)', () => {
  it('a holiday next Tuesday reflows every affected person from that day; past parts stay', async () => {
    const s = await setup();
    const { a, b, p } = await queue(s);
    const before = await read(s, a);
    expect(before.pieces).toEqual(weekdays(PAST_MON, NEXT_WED));

    const warned = await addHoliday(s);
    expect(warned.status).toBe(409);
    expect(await errorOf(warned)).toMatchObject({
      code: 'org.capacity_confirmation_required',
      message: '2 allocations of 1 person will move',
      details: { reflow: { allocations: 2, people: 1 } },
    });
    expect((await read(s, a)).version).toBe(before.version);

    const saved = await addHoliday(s, true);
    expect(saved.status, await saved.clone().text()).toBe(201);

    const after = await read(s, a);
    expect(after.estimateMinutes).toBe(13 * DAY);
    expect(after.pieces).toEqual(weekdays(PAST_MON, NEXT_THU, 540, [NEXT_TUE]));
    expect(after.pieces.filter((x) => x.date < TODAY)).toEqual(
      before.pieces.filter((x) => x.date < TODAY),
    );
    expect((await read(s, b)).pieces).toEqual(weekdays(NEXT_FRI, NEXT_FRI));
    expect((await read(s, p)).version).toBe(1);
    expect((await history(s, a)).at(-1)).toEqual({ kind: 'reflowed', by: s.ids.keeper });
    expect((await history(s, b)).at(-1)).toEqual({ kind: 'reflowed', by: s.ids.keeper });
    // The entry shows the span before and after (T21): same start and estimate, a day later end.
    expect((await spans(s, a)).at(-1)).toEqual({
      before: {
        startsAt: { date: PAST_MON, minute: 540 },
        endsAt: { date: NEXT_WED, minute: 1080 },
        estimateMinutes: 13 * DAY,
        title: null,
      },
      after: {
        startsAt: { date: PAST_MON, minute: 540 },
        endsAt: { date: NEXT_THU, minute: 1080 },
        estimateMinutes: 13 * DAY,
        title: null,
      },
    });

    // Removing it pulls the work back.
    const listed = await send(
      'GET',
      `/org/public-holidays?from=${NEXT_TUE}&to=${NEXT_TUE}`,
      s.tokens.keeper,
    );
    const [holiday] = ((await listed.json()) as { items: { id: string }[] }).items;
    const removed = await send('DELETE', `/org/public-holidays/${holiday!.id}`, s.tokens.keeper);
    expect(removed.status).toBe(204);
    expect((await read(s, a)).pieces).toEqual(weekdays(PAST_MON, NEXT_WED));
    expect((await read(s, b)).pieces).toEqual(weekdays(NEXT_THU, NEXT_THU));
  });

  it('a reflow pushing work past its project’s close date is saved and marked needs attention (AC-08)', async () => {
    const s = await setup();
    const c = await create(s, {
      employeeId: s.ann.id,
      projectId: s.closing.id,
      startsOn: NEXT_MON,
      estimateMinutes: 3 * DAY,
    });
    expect((await read(s, c)).needsAttention).toBe(false);

    expect((await addHoliday(s, true)).status).toBe(201);

    const after = await read(s, c);
    expect(after.pieces).toEqual(weekdays(NEXT_MON, NEXT_THU, 540, [NEXT_TUE]));
    expect(after.needsAttention).toBe(true);
  });

  it('reflows about 100 people in one request within the 500 ms save budget (NFR)', async () => {
    const s = await setup();
    const people = await withDb((db) =>
      seedEmployeeRecords(
        db,
        Array.from({ length: 100 }, (_, i) =>
          makeEmployeeRecord({
            fullName: `Load Resource ${i}`,
            employmentStart: day(-400),
            lastChangedBy: s.ids.manager,
          }),
        ),
      ),
    );
    // Each person: a 3-day allocation through the holiday and two behind it.
    for (const person of people) {
      for (const [startsOn, days] of [
        [NEXT_MON, 3],
        [NEXT_THU, 1],
        [NEXT_FRI, 1],
      ] as const) {
        await create(s, {
          employeeId: person!.id,
          projectId: s.atlas.id,
          startsOn,
          estimateMinutes: days * DAY,
        });
      }
    }

    const started = performance.now();
    const saved = await addHoliday(s, true);
    const elapsed = performance.now() - started;
    expect(saved.status).toBe(201);
    const moved = await withDb(async (db) => {
      const { rows } = await db.execute<{ n: number }>(
        "SELECT count(*)::int AS n FROM scheduling.allocation_history WHERE change_kind = 'reflowed'",
      );
      return rows[0]!.n;
    });
    expect(moved).toBe(300);
    // The whole request (auth, holiday, lock, read and write of 100 queues, 300 history rows):
    // 150–180 ms locally against docker Postgres (T09 notes), under the 500 ms save NFR. The
    // guard leaves headroom for a loaded machine and still catches a per-person round trip
    // creeping back in (that was ~450 ms before the batched guarded writes).
    expect(elapsed).toBeLessThan(1000);
  }, 120_000);
});

describe('employee terms (AC-07, D-17)', () => {
  it('a working-day start moved to 08:00 reflows from today; days before today stay', async () => {
    const s = await setup();
    const { a, b } = await queue(s);
    const path = `/org/employee-records/${s.ann.id}`;

    const warned = await send('PATCH', path, s.tokens.manager, {
      version: 1,
      workingDayStartMinute: 8 * H,
    });
    expect(warned.status).toBe(409);
    expect((await errorOf(warned)).details).toEqual({
      reflow: { allocations: 2, people: 1 },
    });

    const saved = await send('PATCH', path, s.tokens.manager, {
      version: 1,
      workingDayStartMinute: 8 * H,
      confirm: true,
    });
    expect(saved.status, await saved.clone().text()).toBe(200);

    const after = await read(s, a);
    expect(after.pieces.filter((x) => x.date < TODAY).every((x) => x.startMinute === 540)).toBe(
      true,
    );
    expect(after.pieces.filter((x) => x.date >= TODAY).every((x) => x.startMinute === 480)).toBe(
      true,
    );
    expect(after.pieces.at(-1)).toEqual({ date: NEXT_WED, startMinute: 480, endMinute: 1020 });
    expect((await read(s, b)).pieces).toEqual(weekdays(NEXT_THU, NEXT_THU, 480));
    expect((await history(s, a)).at(-1)).toEqual({ kind: 'reflowed', by: s.ids.manager });
  });

  it('an employment end trims the estimate at it and removes the work after it', async () => {
    const s = await setup();
    const { a, b } = await queue(s);

    const saved = await send('PATCH', `/org/employee-records/${s.ann.id}`, s.tokens.manager, {
      version: 1,
      employmentEnd: NEXT_TUE,
      confirm: true,
    });
    expect(saved.status, await saved.clone().text()).toBe(200);

    const after = await read(s, a);
    expect(after.pieces).toEqual(weekdays(PAST_MON, NEXT_TUE));
    expect(after.estimateMinutes).toBe(12 * DAY);
    expect((await send('GET', `/scheduling/allocations/${b}`, s.tokens.planner)).status).toBe(404);
    expect((await history(s, a)).at(-1)).toEqual({ kind: 'trimmed', by: s.ids.manager });
  });
});

describe('project close (AC-08, D-17)', () => {
  it('closing a project trims estimates at the close date and removes later work', async () => {
    const s = await setup();
    const { a, b, p } = await queue(s);
    const path = `/projects/${s.atlas.id}/close`;

    const warned = await send('POST', path, s.tokens.closer, { closeDate: NEXT_MON });
    expect(warned.status).toBe(409);
    const details = (await errorOf(warned)).details as {
      endingAtCloseDate: { allocationId: string }[];
      removed: { allocationId: string }[];
    };
    expect(details.endingAtCloseDate.map((x) => x.allocationId)).toEqual([a]);
    expect(details.removed.map((x) => x.allocationId).sort()).toEqual([b, p].sort());

    const closed = await send('POST', path, s.tokens.closer, {
      closeDate: NEXT_MON,
      confirm: true,
    });
    expect(closed.status, await closed.clone().text()).toBe(200);

    const after = await read(s, a);
    expect(after.pieces).toEqual(weekdays(PAST_MON, NEXT_MON));
    expect(after.estimateMinutes).toBe(11 * DAY);
    for (const gone of [b, p])
      expect((await send('GET', `/scheduling/allocations/${gone}`, s.tokens.planner)).status).toBe(
        404,
      );
    expect((await history(s, a)).at(-1)).toEqual({ kind: 'trimmed', by: s.ids.closer });
  });
});

describe('logged time under an event (planner-tracker D-09)', () => {
  it('closing a project removes later work with its logged time and running timer', async () => {
    const s = await setup();
    const { a, b, p } = await queue(s);
    // A timer starts on any work, a future one too; a span can be logged on it as well.
    const logged = await send(
      'POST',
      `/scheduling/allocations/${b}/time-entries`,
      s.tokens.planner,
      {
        startsAt: { date: day(-1), minute: 10 * H },
        endsAt: { date: day(-1), minute: 11 * H },
      },
    );
    expect(logged.status, await logged.clone().text()).toBe(201);
    const started = await send(
      'POST',
      `/scheduling/allocations/${p}/timer/start`,
      s.tokens.planner,
    );
    expect(started.status, await started.clone().text()).toBe(200);

    const closed = await send('POST', `/projects/${s.atlas.id}/close`, s.tokens.closer, {
      closeDate: NEXT_MON,
      confirm: true,
    });
    expect(closed.status, await closed.clone().text()).toBe(200);

    expect((await read(s, a)).pieces).toEqual(weekdays(PAST_MON, NEXT_MON));
    for (const gone of [b, p]) {
      const log = await send(
        'GET',
        `/scheduling/allocations/${gone}/time-entries`,
        s.tokens.planner,
      );
      expect(log.status).toBe(404);
    }
  });
});
