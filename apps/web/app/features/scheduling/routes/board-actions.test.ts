import { describe, expect, it } from 'vitest';
import { fakeApi, json } from '../../../test/fake-api';
import { ALLOCATION_MESSAGE } from '../allocation';
import { ATLAS, COBALT } from '../test-data';
import { action, loader } from './board-actions';

const WEB = 'http://web.test';
const args = (extra: { context: unknown; request: Request }) => ({ params: {}, ...extra }) as never;

const apiError = (_tag: string, code: string, message: string, status: number, details?: unknown) =>
  json({ error: { _tag, code, message, ...(details ? { details } : {}) } }, status);

const EMPLOYEE = '01933b8e-0000-7000-8000-000000000301';
const ALLOCATION = '01933b8e-0000-7000-8000-000000000701';

/** A work allocation by start + estimate (schedule-effort-allocations `WorkAllocationDetail`). */
const allocationBody = (extra: Record<string, unknown> = {}) => ({
  id: ALLOCATION,
  employee: { id: EMPLOYEE, fullName: 'Olena Kovalenko', team: null },
  project: ATLAS,
  away: false,
  title: null,
  startsAt: { date: '2026-11-23', minute: 540 },
  endsAt: { date: '2026-11-23', minute: 780 },
  estimateMinutes: 240,
  pieces: [{ date: '2026-11-23', startMinute: 540, endMinute: 780 }],
  needsAttention: false,
  version: 1,
  lastChangedBy: { id: '01933b8e-0000-7000-8000-000000000201', name: 'Marko Ivanov' },
  lastChangedAt: '2026-11-18T14:32:00.000Z',
  createdAt: '2026-11-10T09:00:00.000Z',
  ...extra,
});

/** A save's answer (`AllocationSaveResult`): the saved allocation and nothing else moved. */
const saved = (allocation: Record<string, unknown> = allocationBody()) => ({
  allocation,
  shifted: [],
});

/** The result an action returned with `data()` carries its body in `.data`. */
const body = (result: unknown) =>
  (result as { data?: unknown }).data ?? (result as Record<string, unknown>);
const status = (result: unknown) => (result as { init?: { status?: number } }).init?.status;

const submit = (api: ReturnType<typeof fakeApi>, fields: Record<string, string>) =>
  action(
    args({
      context: api.context,
      request: new Request(`${WEB}/schedule/allocations`, {
        method: 'POST',
        headers: { Origin: WEB },
        body: new URLSearchParams(fields),
      }),
    }),
  );

const create = {
  intent: 'create',
  employeeId: EMPLOYEE,
  projectId: ATLAS.id,
  projectName: ATLAS.name,
  startsOn: '2026-11-23',
  endsOn: '2026-12-04',
  startsAt: '09:00',
  endsAt: '13:00',
};

const overbooking = () =>
  apiError(
    'ConfirmationRequired',
    'scheduling.overbooking_confirmation_required',
    'The resource will be overbooked on 1 day and in 1 week',
    409,
    {
      overbookedDays: [
        { date: '2026-11-25', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 },
      ],
      overbookedWeeks: [
        {
          weekStart: '2026-11-23',
          capacityMinutes: 1920,
          allocatedMinutes: 2400,
          overMinutes: 480,
          overbookedDays: ['2026-11-25'],
          existingMinutes: 1440,
          changeMinutes: 960,
        },
      ],
      workOnLeaveDays: [],
    },
  );

describe('allocation action: create', () => {
  it('sends the start time and the daily hours over the weekdays as the estimate (until T14)', async () => {
    const api = fakeApi(() => json(saved(), 201));
    const result = await submit(api, create);
    expect(result).toEqual({ ok: true, intent: 'create', allocationId: ALLOCATION });
    const sent = api.requests[0]!;
    expect(sent.method).toBe('POST');
    expect(new URL(sent.url).pathname).toBe('/scheduling/allocations');
    expect(await sent.json()).toEqual({
      employeeId: EMPLOYEE,
      projectId: ATLAS.id,
      startsOn: '2026-11-23',
      startsAtMinute: 540,
      // 4 h on each of the 10 weekdays from 23 Nov to 4 Dec.
      estimateMinutes: 2400,
    });
  });

  it('lists the overbooked days and weeks, then saves only with confirm (AC-10, schedule-daily-view AC-06)', async () => {
    let calls = 0;
    const api = fakeApi(() => {
      calls += 1;
      return calls === 1 ? overbooking() : json(saved(), 201);
    });
    const first = await submit(api, create);
    expect(status(first)).toBe(409);
    expect(body(first)).toEqual({
      ok: false,
      kind: 'confirm',
      days: [{ date: '2026-11-25', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 }],
      weeks: [
        {
          weekStart: '2026-11-23',
          capacityMinutes: 1920,
          allocatedMinutes: 2400,
          overMinutes: 480,
          overbookedDays: ['2026-11-25'],
          existingMinutes: 1440,
          changeMinutes: 960,
        },
      ],
      onLeave: [],
      overlaps: [],
    });
    const second = await submit(api, { ...create, confirm: 'true' });
    expect(second).toMatchObject({ ok: true, intent: 'create' });
    expect(await api.requests[1]!.json()).toMatchObject({ confirmPast: true });
  });

  it('asks to confirm a past change, then resends it with confirmPast (schedule-effort-allocations AC-06)', async () => {
    let calls = 0;
    const api = fakeApi(() => {
      calls += 1;
      return calls === 1
        ? apiError(
            'ConfirmationRequired',
            'scheduling.past_change_needs_confirmation',
            'This change touches days before today; confirm to save it',
            409,
            { affected: [] },
          )
        : json(saved(), 201);
    });
    const first = await submit(api, create);
    expect(status(first)).toBe(409);
    expect(body(first)).toEqual({
      ok: false,
      kind: 'confirm',
      days: [],
      weeks: [],
      onLeave: [],
      overlaps: [],
    });
    await submit(api, { ...create, confirm: 'true' });
    expect(await api.requests[1]!.json()).toMatchObject({ confirmPast: true });
  });

  it('names the time overlaps with both projects to confirm (schedule-daily-view AC-25)', async () => {
    const api = fakeApi(() =>
      apiError(
        'ConfirmationRequired',
        'scheduling.overbooking_confirmation_required',
        'The resource will be booked twice on 1 day',
        409,
        {
          overbookedDays: [],
          overbookedWeeks: [],
          workOnLeaveDays: [],
          timeOverlaps: [
            {
              date: '2026-11-24',
              startMinute: 660,
              endMinute: 720,
              allocations: [
                { allocationId: ALLOCATION, project: ATLAS },
                { allocationId: null, project: COBALT },
              ],
            },
          ],
        },
      ),
    );
    const result = await submit(api, create);
    expect(status(result)).toBe(409);
    expect(body(result)).toEqual({
      ok: false,
      kind: 'confirm',
      days: [],
      weeks: [],
      onLeave: [],
      overlaps: [
        {
          date: '2026-11-24',
          startMinute: 660,
          endMinute: 720,
          projects: [ATLAS.name, COBALT.name],
        },
      ],
    });
  });

  it('refuses plain mistakes without calling the api (AC-09)', async () => {
    const api = fakeApi(() => json({}, 500));
    const result = await submit(api, {
      ...create,
      startsOn: '2027-01-04',
      endsOn: '2026-12-31',
      startsAt: '13:10',
      endsAt: '09:00',
    });
    expect(status(result)).toBe(400);
    expect(body(result)).toEqual({
      ok: false,
      kind: 'invalid',
      fieldErrors: {
        endsOn: ['End date is before start date'],
        time: ['The end must be after the start', 'Times go in 15-minute steps'],
      },
    });
    expect(api.requests).toHaveLength(0);
  });

  it('puts each broken rule under its field (AC-09, AC-09b)', async () => {
    const api = fakeApi(() =>
      apiError(
        'ValidationError',
        'scheduling.invalid_allocation',
        'The end date is before the start date',
        400,
        { rules: ['end_before_start', 'interval_end_not_after_start', 'starts_before_today'] },
      ),
    );
    expect(body(await submit(api, create))).toEqual({
      ok: false,
      kind: 'invalid',
      fieldErrors: {
        endsOn: ['End date is before start date'],
        time: ['The end must be after the start'],
        startsOn: ['Past plans are not rewritten — choose a start date from today.'],
      },
    });
  });

  it('names the last date the resource can be allocated (AC-13)', async () => {
    const api = fakeApi(() =>
      apiError(
        'ValidationError',
        'scheduling.outside_employment_period',
        'The allocation falls outside the resource’s employment period',
        400,
        { rules: ['outside_employment_period'], lastBookableDate: '2026-12-15' },
      ),
    );
    expect(body(await submit(api, create))).toEqual({
      ok: false,
      kind: 'invalid',
      fieldErrors: {
        endsOn: [
          'The range ends after the employment period — the last date to allocate is 15 Dec 2026.',
        ],
      },
    });
  });

  it('says the project is closed (AC-11)', async () => {
    const api = fakeApi(() =>
      apiError('Conflict', 'scheduling.project_closed', 'The project is closed', 409),
    );
    expect(body(await submit(api, create))).toEqual({
      ok: false,
      kind: 'error',
      error: 'Atlas CRM is closed and accepts no new, changed or removed allocations.',
    });
  });

  it('says the permission is missing and keeps the board (AC-12)', async () => {
    const api = fakeApi(() =>
      apiError('Forbidden', 'scheduling.missing_permission', 'Forbidden', 403),
    );
    const result = await submit(api, create);
    expect(status(result)).toBe(403);
    expect(body(result)).toEqual({
      ok: false,
      kind: 'error',
      error: ALLOCATION_MESSAGE.forbidden,
    });
  });
});

describe('allocation action: change and remove', () => {
  const change = {
    intent: 'change',
    allocationId: ALLOCATION,
    version: '3',
    projectName: ATLAS.name,
    endsOn: '2027-02-05',
    startsAt: '09:00',
    endsAt: '13:00',
  };

  it('sends the version it was opened at with the start and the estimate (AC-17, until T14)', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    expect(await submit(api, { ...change, startsOn: '2027-01-04' })).toEqual({
      ok: true,
      intent: 'change',
      allocationId: ALLOCATION,
    });
    const sent = api.requests[0]!;
    expect(sent.method).toBe('PATCH');
    expect(new URL(sent.url).pathname).toBe(`/scheduling/allocations/${ALLOCATION}`);
    expect(await sent.json()).toEqual({
      version: 3,
      startsOn: '2027-01-04',
      startsAtMinute: 540,
      // 4 h on each of the 25 weekdays from 4 Jan to 5 Feb.
      estimateMinutes: 6000,
    });
  });

  it('does not change a started allocation without its start until the start + estimate form (T14)', async () => {
    const api = fakeApi(() => json(saved()));
    const result = await submit(api, change);
    expect(status(result)).toBe(400);
    expect(body(result)).toEqual({
      ok: false,
      kind: 'invalid',
      fieldErrors: {},
      error: ALLOCATION_MESSAGE.startedNotEditable,
    });
    expect(api.requests).toHaveLength(0);
  });

  it('shows the other user’s current values on a conflict (AC-07b)', async () => {
    const api = fakeApi(() =>
      apiError(
        'Conflict',
        'scheduling.version_conflict',
        'Marko Ivanov changed this allocation meanwhile',
        409,
        {
          current: allocationBody({
            version: 4,
            startsAt: { date: '2026-11-02', minute: 600 },
            endsAt: { date: '2027-01-15', minute: 960 },
          }),
        },
      ),
    );
    expect(body(await submit(api, { ...change, startsOn: '2027-01-04' }))).toEqual({
      ok: false,
      kind: 'conflict',
      message: 'Marko Ivanov changed this allocation meanwhile',
      version: 4,
      changedBy: 'Marko Ivanov',
      changedAt: '2026-11-18T14:32:00.000Z',
      current: {
        projectName: 'Atlas CRM',
        startsOn: '2026-11-02',
        endsOn: '2027-01-15',
        startsAtMinute: 600,
        endsAtMinute: 960,
      },
    });
  });

  it('removes at the opened version; the whole allocation goes (AC-07a, D-09)', async () => {
    const api = fakeApi(() => json({ allocationId: ALLOCATION, shifted: [] }));
    const result = await submit(api, {
      intent: 'remove',
      allocationId: ALLOCATION,
      version: '2',
    });
    expect(result).toEqual({ ok: true, intent: 'remove', outcome: 'deleted', endsOn: null });
    const sent = api.requests[0]!;
    expect(sent.method).toBe('DELETE');
    expect(new URL(sent.url).searchParams.get('version')).toBe('2');
  });

  it('refuses a foreign origin', async () => {
    const api = fakeApi(() => json({}));
    await expect(
      action(
        args({
          context: api.context,
          request: new Request(`${WEB}/schedule/allocations`, {
            method: 'POST',
            headers: { Origin: 'https://evil.test' },
            body: new URLSearchParams(create),
          }),
        }),
      ),
    ).rejects.toBeTruthy();
    expect(api.requests).toHaveLength(0);
  });
});

describe('allocation action: leave (AC-15)', () => {
  const SICK_LEAVE = '01933b8e-0000-7000-8000-000000000509';
  const leave = {
    intent: 'leave',
    employeeId: EMPLOYEE,
    projectId: SICK_LEAVE,
    projectName: 'Sick leave',
    startsOn: '2026-11-30',
    endsOn: '2026-12-02',
  };
  const leaveBody = () => {
    const {
      title: _t,
      startsAt: _s,
      endsAt: _e,
      estimateMinutes: _m,
      pieces: _p,
      ...common
    } = allocationBody();
    return saved({
      ...common,
      project: { id: SICK_LEAVE, name: 'Sick leave', type: 'leave' },
      away: true,
      startsOn: '2026-11-30',
      endsOn: '2026-12-02',
    });
  };

  it('books whole days on the leave project, with no hours', async () => {
    const api = fakeApi(() => json(leaveBody(), 201));
    expect(await submit(api, leave)).toEqual({
      ok: true,
      intent: 'leave',
      allocationId: ALLOCATION,
    });
    const sent = api.requests[0]!;
    expect(sent.method).toBe('POST');
    expect(new URL(sent.url).pathname).toBe('/scheduling/leave');
    expect(await sent.json()).toEqual({
      employeeId: EMPLOYEE,
      projectId: SICK_LEAVE,
      startsOn: '2026-11-30',
      endsOn: '2026-12-02',
    });
  });

  it('answers the work on the leave days to confirm, then resends with confirm', async () => {
    const api = fakeApi(() =>
      apiError(
        'ConfirmationRequired',
        'scheduling.overbooking_confirmation_required',
        '1 work allocation falls on the leave days',
        409,
        {
          overbookedDays: [],
          overbookedWeeks: [],
          workOnLeaveDays: [
            { allocationId: ALLOCATION, project: ATLAS, days: ['2026-11-30', '2026-12-01'] },
          ],
        },
      ),
    );
    const result = await submit(api, leave);
    expect(status(result)).toBe(409);
    expect(body(result)).toEqual({
      ok: false,
      kind: 'confirm',
      days: [],
      weeks: [],
      onLeave: [
        { projectId: ATLAS.id, projectName: ATLAS.name, days: ['2026-11-30', '2026-12-01'] },
      ],
      overlaps: [],
    });
    // Work flows around leave now (D-11): the resend carries no confirmation.
    await submit(api, { ...leave, confirm: 'true' });
    expect(await api.requests[1]!.json()).not.toHaveProperty('confirm');
  });

  it('checks the person, leave type and dates before calling the api', async () => {
    const api = fakeApi(() => json(leaveBody(), 201));
    const result = await submit(api, { intent: 'leave', employeeId: '', projectId: '' });
    expect(status(result)).toBe(400);
    expect(body(result)).toEqual({
      ok: false,
      kind: 'invalid',
      fieldErrors: {
        employeeId: [ALLOCATION_MESSAGE.employee],
        projectId: [ALLOCATION_MESSAGE.leaveType],
        startsOn: [ALLOCATION_MESSAGE.date],
        endsOn: [ALLOCATION_MESSAGE.date],
      },
    });
    expect(api.requests).toHaveLength(0);
  });

  it('puts a work project under the leave type field', async () => {
    const api = fakeApi(() =>
      apiError(
        'ValidationError',
        'scheduling.not_a_leave_project',
        'Leave can only be booked on a leave-type project',
        400,
        { rules: ['not_a_leave_project'] },
      ),
    );
    expect(body(await submit(api, { ...leave, projectId: ATLAS.id }))).toEqual({
      ok: false,
      kind: 'invalid',
      fieldErrors: { projectId: [ALLOCATION_MESSAGE.rules.not_a_leave_project] },
    });
  });
});

// schedule-daily-view T31: the gesture island's table read and its drop (critical flow 3, flow 9).

/** The api's table (schedule-effort-allocations T10): `week` scale, one working day per step. */
const table = (extra: Record<string, unknown> = {}) => ({
  allocationId: ALLOCATION,
  version: 3,
  kind: 'move',
  scale: 'week',
  from: '2026-11-30',
  to: '2026-12-13',
  positions: [
    {
      steps: 1,
      startsAt: { date: '2026-12-01', minute: 540 },
      endsAt: { date: '2026-12-03', minute: 780 },
      estimateMinutes: 1200,
      shifted: [],
      touchesPast: false,
      overflow: { pastEmploymentEnd: false, pastProjectClose: false },
      refusal: null,
    },
  ],
  ...extra,
});

/** What the island still reads until T15: the stage 2 shape the gateway adapts the table to. */
const stage2Table = {
  allocationId: ALLOCATION,
  version: 3,
  kind: 'move',
  from: '2026-11-30',
  to: '2026-12-13',
  positions: [
    {
      steps: 1,
      startsOn: '2026-12-01',
      endsOn: '2026-12-03',
      weeks: [],
      minutesPerWeek: [],
      impact: { overbookedDays: [], overbookedWeeks: [], workOnLeaveDays: [], timeOverlaps: [] },
      refusal: null,
    },
  ],
};

const readTable = (api: ReturnType<typeof fakeApi>, query: string) =>
  loader(
    args({
      context: api.context,
      request: new Request(`${WEB}/schedule/allocations?${query}`),
    }),
  ) as Promise<Response>;

describe('gesture outcome table (ADR-0004)', () => {
  const query = `gesture=move&allocationId=${ALLOCATION}&from=2026-11-30&weeks=2`;

  it('asks the api once for the kind, the week scale and the day window, and answers the table as JSON', async () => {
    const api = fakeApi(() => json(table()));
    const res = await readTable(api, query);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, table: stage2Table });
    expect(api.requests).toHaveLength(1);
    const url = new URL(api.requests[0]!.url);
    expect(url.pathname).toBe(`/scheduling/allocations/${ALLOCATION}/gesture-outcomes`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      kind: 'move',
      scale: 'week',
      from: '2026-11-30',
      weeks: '2',
    });
  });

  it('says the permission is missing when the role lost it (AC-18)', async () => {
    const api = fakeApi(() =>
      apiError('Forbidden', 'platform.forbidden', 'Missing permission', 403),
    );
    const res = await readTable(api, query);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ ok: false, text: ALLOCATION_MESSAGE.forbidden });
  });

  it('refuses a malformed query without calling the api', async () => {
    const api = fakeApi(() => json(table()));
    const res = await readTable(api, `gesture=resize&allocationId=${ALLOCATION}`);
    expect(res.status).toBe(400);
    expect(api.requests).toHaveLength(0);
  });

  it('is still not a page without a gesture', async () => {
    const api = fakeApi(() => json(table()));
    await expect(readTable(api, '')).rejects.toMatchObject({ init: { status: 404 } });
  });
});

describe('allocation action: gesture drop (AC-13–AC-19)', () => {
  const drop = {
    intent: 'gesture',
    kind: 'move',
    allocationId: ALLOCATION,
    version: '3',
    projectName: ATLAS.name,
    startsOn: '2026-12-02',
    endsOn: '2026-12-04',
  };

  it('saves a move as a new start with the table’s version, keeping the estimate', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    expect(await submit(api, drop)).toEqual({
      ok: true,
      intent: 'change',
      allocationId: ALLOCATION,
    });
    const sent = api.requests[0]!;
    expect(sent.method).toBe('PATCH');
    expect(new URL(sent.url).pathname).toBe(`/scheduling/allocations/${ALLOCATION}`);
    expect(await sent.json()).toEqual({ version: 3, startsOn: '2026-12-02' });
  });

  it('sends only the end for an end edge, which the api refuses for work until T10 / T15', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    await submit(api, { ...drop, kind: 'end-edge' });
    expect(await api.requests[0]!.json()).toEqual({ version: 3, endsOn: '2026-12-04' });
  });

  it('resends with confirm after the warning (AC-15)', async () => {
    const api = fakeApi(() => overbooking());
    const first = body(await submit(api, drop)) as { kind: string };
    expect(first.kind).toBe('confirm');
    await submit(api, { ...drop, confirm: 'true' });
    expect(await api.requests[1]!.json()).toMatchObject({ version: 3, confirmPast: true });
  });

  it('answers the server’s refusals as the dialog gets them (AC-16, AC-18)', async () => {
    const closed = fakeApi(() =>
      apiError('Conflict', 'scheduling.project_closed', 'Project closed', 409),
    );
    expect(body(await submit(closed, drop))).toEqual({
      ok: false,
      kind: 'error',
      error: ALLOCATION_MESSAGE.closed(ATLAS.name),
    });
    const forbidden = fakeApi(() =>
      apiError('Forbidden', 'platform.forbidden', 'Missing permission', 403),
    );
    expect(body(await submit(forbidden, drop))).toEqual({
      ok: false,
      kind: 'error',
      error: ALLOCATION_MESSAGE.forbidden,
    });
  });

  it('checks the kind and dates before calling the api', async () => {
    const api = fakeApi(() => json(saved()));
    const result = body(await submit(api, { ...drop, kind: 'resize', endsOn: 'soon' })) as {
      kind: string;
    };
    expect(result.kind).toBe('invalid');
    expect(api.requests).toHaveLength(0);
  });
});
