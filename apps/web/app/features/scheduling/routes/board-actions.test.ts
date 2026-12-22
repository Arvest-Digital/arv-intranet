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
  startsAt: '09:00',
  estimate: '4',
  title: '',
};

/** The span the saved allocation runs (`allocationBody`): Mon 23 Nov 09:00–13:00, 4 h. */
const SAVED_SPAN = {
  startsOn: '2026-11-23',
  startsAtMinute: 540,
  endsOn: '2026-11-23',
  endsAtMinute: 780,
};

/** Cobalt moved a day later by the save (OpenAPI `AllocationMove`). */
const cobaltShifted = {
  allocationId: '01933b8e-0000-7000-8000-000000000702',
  kind: 'shifted',
  project: COBALT,
  title: 'Invoices',
  before: {
    startsAt: { date: '2026-11-23', minute: 540 },
    endsAt: { date: '2026-11-23', minute: 1020 },
  },
  after: {
    startsAt: { date: '2026-11-23', minute: 780 },
    endsAt: { date: '2026-11-24', minute: 780 },
  },
  touchesPast: false,
  overflow: { pastEmploymentEnd: false, pastProjectClose: false },
};
const cobaltShiftedValues = {
  allocationId: '01933b8e-0000-7000-8000-000000000702',
  kind: 'shifted',
  projectId: COBALT.id,
  projectName: COBALT.name,
  title: 'Invoices',
  before: { startsOn: '2026-11-23', startsAtMinute: 540, endsOn: '2026-11-23', endsAtMinute: 1020 },
  after: { startsOn: '2026-11-23', startsAtMinute: 780, endsOn: '2026-11-24', endsAtMinute: 780 },
  touchesPast: false,
};

describe('allocation action: create', () => {
  it('sends the start, the estimate in minutes and the title, and answers the end and what moved (AC-01, AC-16)', async () => {
    const api = fakeApi(() =>
      json({ allocation: allocationBody({ title: 'Login' }), shifted: [cobaltShifted] }, 201),
    );
    const result = await submit(api, { ...create, title: ' Login ' });
    expect(result).toEqual({
      ok: true,
      intent: 'create',
      allocationId: ALLOCATION,
      saved: {
        span: SAVED_SPAN,
        estimateMinutes: 240,
        title: 'Login',
        shifted: [cobaltShiftedValues],
      },
    });
    const sent = api.requests[0]!;
    expect(sent.method).toBe('POST');
    expect(new URL(sent.url).pathname).toBe('/scheduling/allocations');
    expect(await sent.json()).toEqual({
      employeeId: EMPLOYEE,
      projectId: ATLAS.id,
      startsOn: '2026-11-23',
      startsAtMinute: 540,
      estimateMinutes: 240,
      title: 'Login',
    });
  });

  it('sends no title when it is left blank', async () => {
    const api = fakeApi(() => json(saved(), 201));
    await submit(api, create);
    expect(await api.requests[0]!.json()).not.toHaveProperty('title');
  });

  it('lists every allocation a past change moves, then resends it with confirmPast (schedule-effort-allocations AC-06)', async () => {
    let calls = 0;
    const api = fakeApi(() => {
      calls += 1;
      return calls === 1
        ? apiError(
            'ConfirmationRequired',
            'scheduling.past_change_needs_confirmation',
            'This change touches days before today; confirm to save it',
            409,
            { affected: [cobaltShifted] },
          )
        : json(saved(), 201);
    });
    const first = await submit(api, create);
    expect(status(first)).toBe(409);
    expect(body(first)).toEqual({
      ok: false,
      kind: 'confirm-past',
      affected: [cobaltShiftedValues],
    });
    await submit(api, { ...create, confirm: 'true' });
    expect(await api.requests[1]!.json()).toMatchObject({ confirmPast: true });
  });

  it('refuses plain mistakes without calling the api (AC-09)', async () => {
    const api = fakeApi(() => json({}, 500));
    const result = await submit(api, {
      ...create,
      startsOn: '2027-02-30',
      startsAt: '13:10',
      estimate: '6.1',
      title: 'x'.repeat(201),
    });
    expect(status(result)).toBe(400);
    expect(body(result)).toEqual({
      ok: false,
      kind: 'invalid',
      fieldErrors: {
        startsOn: [ALLOCATION_MESSAGE.date],
        time: [ALLOCATION_MESSAGE.startStep],
        estimate: [ALLOCATION_MESSAGE.estimateStep],
        title: [ALLOCATION_MESSAGE.titleTooLong],
      },
    });
    expect(api.requests).toHaveLength(0);
  });

  it('puts each broken start + estimate rule under its field (AC-09)', async () => {
    const api = fakeApi(() =>
      apiError('ValidationError', 'scheduling.invalid_allocation', 'Invalid allocation', 400, {
        rules: ['start_off_quarter_hour', 'estimate_off_quarter_hour', 'work_on_leave_project'],
      }),
    );
    expect(body(await submit(api, create))).toEqual({
      ok: false,
      kind: 'invalid',
      fieldErrors: {
        time: [ALLOCATION_MESSAGE.terms.start_off_quarter_hour],
        estimate: [ALLOCATION_MESSAGE.terms.estimate_off_quarter_hour],
        projectId: [ALLOCATION_MESSAGE.terms.work_on_leave_project],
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
        startsOn: [
          'The start is outside the employment period — the last date to allocate is 15 Dec 2026.',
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
    startsOn: '2026-11-02',
    startsAt: '10:00',
    estimate: '20',
    title: '',
  };

  it('sends the version it was opened at with the start, the estimate and a cleared title (AC-17, D-09)', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    expect(await submit(api, change)).toMatchObject({
      ok: true,
      intent: 'change',
      allocationId: ALLOCATION,
      saved: { span: SAVED_SPAN, estimateMinutes: 240, title: null, shifted: [] },
    });
    const sent = api.requests[0]!;
    expect(sent.method).toBe('PATCH');
    expect(new URL(sent.url).pathname).toBe(`/scheduling/allocations/${ALLOCATION}`);
    // A start before today goes too: the api asks to confirm it (D-09).
    expect(await sent.json()).toEqual({
      version: 3,
      startsOn: '2026-11-02',
      startsAtMinute: 600,
      estimateMinutes: 1200,
      title: null,
    });
  });

  it('shows the other user’s current values on a conflict (AC-07b, AC-17)', async () => {
    const api = fakeApi(() =>
      apiError(
        'Conflict',
        'scheduling.version_conflict',
        'Marko Ivanov changed this allocation meanwhile',
        409,
        {
          current: allocationBody({
            version: 4,
            title: 'Login',
            startsAt: { date: '2026-11-02', minute: 600 },
            endsAt: { date: '2027-01-15', minute: 960 },
          }),
        },
      ),
    );
    expect(body(await submit(api, change))).toEqual({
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
        estimateMinutes: 240,
        title: 'Login',
      },
    });
  });

  it('takes no `link` any more: there is no unlinking by hand (planner-tracker D-11)', async () => {
    const api = fakeApi(() => json({}));
    const result = await submit(api, {
      intent: 'link',
      allocationId: ALLOCATION,
      version: '3',
      follows: 'false',
    });
    expect(status(result)).toBe(400);
    expect(api.requests).toHaveLength(0);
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

  it('lists what a leave booking before today moves, then resends it with confirmPast (ADR-0003 «Drop»)', async () => {
    let calls = 0;
    const api = fakeApi(() => {
      calls += 1;
      return calls === 1
        ? apiError(
            'ConfirmationRequired',
            'scheduling.past_change_needs_confirmation',
            'This change touches days before today; confirm to save it',
            409,
            { affected: [cobaltShifted] },
          )
        : json(leaveBody(), 201);
    });
    const first = await submit(api, leave);
    expect(status(first)).toBe(409);
    expect(body(first)).toEqual({
      ok: false,
      kind: 'confirm-past',
      affected: [cobaltShiftedValues],
    });
    expect(await api.requests[0]!.json()).not.toHaveProperty('confirmPast');
    await submit(api, { ...leave, confirm: 'true' });
    expect(await api.requests[1]!.json()).toMatchObject({ confirmPast: true });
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

// schedule-effort-allocations T15: the gesture layer's table read and its drop (ADR-0003).

/** The api's table (schedule-effort-allocations T10): `day` scale, one working hour per step. */
const table = (extra: Record<string, unknown> = {}) => ({
  allocationId: ALLOCATION,
  version: 3,
  kind: 'move',
  scale: 'day',
  from: '2026-11-30',
  to: '2026-12-13',
  positions: [
    {
      steps: 1,
      startsAt: { date: '2026-11-30', minute: 600 },
      endsAt: { date: '2026-12-03', minute: 840 },
      estimateMinutes: 1200,
      shifted: [
        {
          allocationId: '01933b8e-0000-7000-8000-000000000702',
          kind: 'shifted',
          project: COBALT,
          title: null,
          before: {
            startsAt: { date: '2026-12-03', minute: 780 },
            endsAt: { date: '2026-12-04', minute: 780 },
          },
          after: {
            startsAt: { date: '2026-12-03', minute: 840 },
            endsAt: { date: '2026-12-04', minute: 840 },
          },
          touchesPast: false,
          overflow: { pastEmploymentEnd: false, pastProjectClose: false },
        },
      ],
      touchesPast: false,
      overflow: { pastEmploymentEnd: false, pastProjectClose: false },
      refusal: null,
    },
  ],
  ...extra,
});

const readTable = (api: ReturnType<typeof fakeApi>, query: string) =>
  loader(
    args({
      context: api.context,
      request: new Request(`${WEB}/schedule/allocations?${query}`),
    }),
  ) as Promise<Response>;

describe('gesture outcome table (ADR-0003)', () => {
  const query = `gesture=move&scale=day&allocationId=${ALLOCATION}&from=2026-11-30&weeks=2`;

  it('asks the api once for the kind, the view’s scale and window, and answers the table with its ripple as JSON', async () => {
    const api = fakeApi(() => json(table()));
    const res = await readTable(api, query);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, table: table() });
    expect(api.requests).toHaveLength(1);
    const url = new URL(api.requests[0]!.url);
    expect(url.pathname).toBe(`/scheduling/allocations/${ALLOCATION}/gesture-outcomes`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      kind: 'move',
      scale: 'day',
      from: '2026-11-30',
      weeks: '2',
    });
  });

  it('asks for the run of the grabbed day, for a move and an end (planner-tracker D-11)', async () => {
    const api = fakeApi(() => json(table()));
    for (const kind of ['move', 'end']) {
      const res = await readTable(
        api,
        `gesture=${kind}&scale=day&allocationId=${ALLOCATION}&from=2026-11-30&weeks=2&date=2026-12-01`,
      );
      expect(res.status).toBe(200);
    }
    expect(api.requests.map((r) => Object.fromEntries(new URL(r.url).searchParams))).toEqual([
      { kind: 'move', scale: 'day', from: '2026-11-30', weeks: '2', date: '2026-12-01' },
      { kind: 'end', scale: 'day', from: '2026-11-30', weeks: '2', date: '2026-12-01' },
    ]);
  });

  it('refuses a day it cannot read, and the old `detach`, without calling the api', async () => {
    const api = fakeApi(() => json(table()));
    expect((await readTable(api, `${query}&date=tuesday`)).status).toBe(400);
    const detach = `gesture=detach&scale=day&allocationId=${ALLOCATION}&from=2026-11-30&weeks=2`;
    expect((await readTable(api, `${detach}&date=2026-12-01`)).status).toBe(400);
    expect(api.requests).toHaveLength(0);
  });

  it('says the permission is missing when the role lost it', async () => {
    const api = fakeApi(() =>
      apiError('Forbidden', 'platform.forbidden', 'Missing permission', 403),
    );
    const res = await readTable(api, query);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ ok: false, text: ALLOCATION_MESSAGE.forbidden });
  });

  it('refuses a malformed query, an old kind or a missing scale without calling the api', async () => {
    const api = fakeApi(() => json(table()));
    for (const bad of [
      `gesture=resize&scale=day&allocationId=${ALLOCATION}&from=2026-11-30&weeks=2`,
      `gesture=end-edge&scale=day&allocationId=${ALLOCATION}&from=2026-11-30&weeks=2`,
      `gesture=move&allocationId=${ALLOCATION}&from=2026-11-30&weeks=2`,
      `gesture=move&scale=hour&allocationId=${ALLOCATION}&from=2026-11-30&weeks=2`,
    ]) {
      expect((await readTable(api, bad)).status).toBe(400);
    }
    expect(api.requests).toHaveLength(0);
  });

  it('is still not a page without a gesture', async () => {
    const api = fakeApi(() => json(table()));
    await expect(readTable(api, '')).rejects.toMatchObject({ init: { status: 404 } });
  });
});

describe('the form’s end before saving (AC-01; open question 13)', () => {
  const preview = {
    startsAt: { date: '2026-11-23', minute: 600 },
    endsAt: { date: '2026-11-25', minute: 840 },
    estimateMinutes: 1200,
    shifted: [],
    touchesPast: false,
    overflow: { pastEmploymentEnd: false, pastProjectClose: false },
  };
  const terms = 'startsOn=2026-11-23&startsAtMinute=600&estimateMinutes=1200';

  it('answers where it would start: its first piece, later than asked outside working time (D-14)', async () => {
    const api = fakeApi(() =>
      json({
        ...preview,
        startsAt: { date: '2026-11-23', minute: 1200 },
        laidOutFrom: { date: '2026-11-24', minute: 540 },
      }),
    );
    const res = await readTable(
      api,
      `preview=layout&employeeId=${EMPLOYEE}&projectId=${ATLAS.id}&${terms}`,
    );
    expect(await res.json()).toMatchObject({ startsOn: '2026-11-24', startsAtMinute: 540 });
  });

  it('asks the api for a new allocation and answers its computed end', async () => {
    const api = fakeApi(() => json(preview));
    const res = await readTable(
      api,
      `preview=layout&employeeId=${EMPLOYEE}&projectId=${ATLAS.id}&${terms}`,
    );
    expect(await res.json()).toEqual({
      ok: true,
      startsOn: '2026-11-23',
      startsAtMinute: 600,
      endsOn: '2026-11-25',
      endsAtMinute: 840,
      shifted: [],
      touchesPast: false,
      // Over working days: the api chose it by the estimate (planner-tracker D-06).
      byClock: false,
    });
    const url = new URL(api.requests[0]!.url);
    expect(url.pathname).toBe('/scheduling/layout-preview');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      employeeId: EMPLOYEE,
      projectId: ATLAS.id,
      startsOn: '2026-11-23',
      startsAtMinute: '600',
      estimateMinutes: '1200',
    });
  });

  it('asks a change by its allocation alone', async () => {
    const api = fakeApi(() => json(preview));
    await readTable(api, `preview=layout&allocationId=${ALLOCATION}&${terms}`);
    const url = new URL(api.requests[0]!.url);
    expect(url.searchParams.get('allocationId')).toBe(ALLOCATION);
    expect(url.searchParams.has('employeeId')).toBe(false);
  });

  it('answers no end for incomplete terms without calling the api, and for a refusal', async () => {
    const api = fakeApi(() =>
      apiError('ValidationError', 'scheduling.invalid_allocation', 'Broken rules', 400),
    );
    const none = await readTable(api, `preview=layout&employeeId=${EMPLOYEE}&${terms}`);
    expect(await none.json()).toEqual({ ok: false });
    expect(api.requests).toHaveLength(0);
    const refused = await readTable(
      api,
      `preview=layout&employeeId=${EMPLOYEE}&projectId=${ATLAS.id}&${terms}`,
    );
    expect(await refused.json()).toEqual({ ok: false });
  });
});

describe('booking by the clock (overtime D-01, AC-02, AC-04)', () => {
  const preview = {
    startsAt: { date: '2026-11-23', minute: 900 },
    endsAt: { date: '2026-11-23', minute: 1200 },
    estimateMinutes: 300,
    shifted: [],
    touchesPast: false,
    overflow: { pastEmploymentEnd: false, pastProjectClose: false },
  };

  it('sends byClock on a create as the form says, and none from a form that did not say', async () => {
    const api = fakeApi(() => json(saved(), 201));
    await submit(api, { ...create, byClock: 'true' });
    expect(await api.requests[0]!.json()).toMatchObject({ byClock: true });
    // Unticked is sent: the api books by the clock when it is left out (overtime D-07).
    await submit(api, { ...create, byClock: 'false' });
    expect(await api.requests[1]!.json()).toMatchObject({ byClock: false });
    await submit(api, create);
    expect(await api.requests[2]!.json()).not.toHaveProperty('byClock');
  });

  it('sends the mode on a change from the form, and none from a form that did not say', async () => {
    const api = fakeApi(() => json(saved()));
    const change = {
      intent: 'change',
      allocationId: ALLOCATION,
      version: '2',
      startsOn: '2026-11-23',
      startsAt: '15:00',
      estimate: '5',
      title: '',
    };
    await submit(api, { ...change, byClock: 'false' });
    expect(await api.requests[0]!.json()).toMatchObject({ byClock: false });
    await submit(api, change);
    expect(await api.requests[1]!.json()).not.toHaveProperty('byClock');
  });

  it('asks the preview by the clock', async () => {
    const api = fakeApi(() => json(preview));
    const terms = 'startsOn=2026-11-23&startsAtMinute=900&estimateMinutes=300';
    await readTable(
      api,
      `preview=layout&employeeId=${EMPLOYEE}&projectId=${ATLAS.id}&${terms}&byClock=true`,
    );
    expect(new URL(api.requests[0]!.url).searchParams.get('byClock')).toBe('true');
  });
});

describe('split parts and removing them all (schedule-effort-allocations D-21, AC-24)', () => {
  const OTHER = '01933b8e-0000-7000-8000-000000000703';

  it('reads the parts of the split for the Remove dialog, as spans', async () => {
    const api = fakeApi(() =>
      json({
        allocationId: ALLOCATION,
        parts: [
          {
            allocationId: OTHER,
            version: 2,
            startsAt: { date: '2026-11-16', minute: 540 },
            endsAt: { date: '2026-11-16', minute: 780 },
            estimateMinutes: 240,
          },
          {
            allocationId: ALLOCATION,
            version: 1,
            startsAt: { date: '2026-11-23', minute: 540 },
            endsAt: { date: '2026-11-23', minute: 780 },
            estimateMinutes: 240,
          },
        ],
      }),
    );
    const res = await readTable(api, `parts=split&allocationId=${ALLOCATION}`);
    expect(await res.json()).toEqual({
      ok: true,
      parts: [
        {
          allocationId: OTHER,
          version: 2,
          span: {
            startsOn: '2026-11-16',
            startsAtMinute: 540,
            endsOn: '2026-11-16',
            endsAtMinute: 780,
          },
          estimateMinutes: 240,
        },
        { allocationId: ALLOCATION, version: 1, span: SAVED_SPAN, estimateMinutes: 240 },
      ],
    });
    expect(new URL(api.requests[0]!.url).pathname).toBe(
      `/scheduling/allocations/${ALLOCATION}/split-parts`,
    );
  });

  it('answers nothing to offer for a bad id or a refusal', async () => {
    const api = fakeApi(() =>
      apiError('Forbidden', 'scheduling.missing_permission', 'Missing permission', 403),
    );
    expect(await (await readTable(api, 'parts=split&allocationId=42')).json()).toEqual({
      ok: false,
    });
    expect(api.requests).toHaveLength(0);
    expect(await (await readTable(api, `parts=split&allocationId=${ALLOCATION}`)).json()).toEqual({
      ok: false,
    });
  });

  it('sends scope=split with the listed parts for «All N parts», nothing for one allocation', async () => {
    const api = fakeApi(() => json({ allocationId: ALLOCATION, shifted: [] }));
    const parts = `${OTHER}:2,${ALLOCATION}:1`;
    await submit(api, {
      intent: 'remove',
      allocationId: ALLOCATION,
      version: '2',
      scope: 'split',
      parts,
      confirm: 'true',
    });
    await submit(api, { intent: 'remove', allocationId: ALLOCATION, version: '2' });
    const [all, one] = api.requests.map((r) => new URL(r.url).searchParams);
    expect(Object.fromEntries(all!)).toEqual({
      version: '2',
      confirmPast: 'true',
      scope: 'split',
      parts,
    });
    expect(Object.fromEntries(one!)).toEqual({ version: '2' });
  });

  it('refuses «All N parts» without well-formed parts, asking nothing of the api', async () => {
    const api = fakeApi(() => json({ allocationId: ALLOCATION, shifted: [] }));
    const res = await submit(api, {
      intent: 'remove',
      allocationId: ALLOCATION,
      version: '2',
      scope: 'split',
      parts: 'nope',
    });
    expect(api.requests).toHaveLength(0);
    expect(body(res)).toMatchObject({ ok: false, kind: 'error' });
  });

  it('answers changed parts as a conflict (ruling 2026-12-09)', async () => {
    const api = fakeApi(() =>
      apiError('Conflict', 'scheduling.version_conflict', 'Changed meanwhile', 409, {
        current: allocationBody({ version: 4 }),
      }),
    );
    const result = body(
      await submit(api, {
        intent: 'remove',
        allocationId: ALLOCATION,
        version: '2',
        scope: 'split',
        parts: `${OTHER}:2,${ALLOCATION}:1`,
      }),
    );
    expect(result).toMatchObject({ ok: false, kind: 'conflict', version: 4 });
  });
});

describe('allocation action: logged time (planner-tracker D-09)', () => {
  const log = { allocationId: ALLOCATION, loggedMinutes: 90, runningSince: null, entries: [] };

  it('starts a timer, logs until now and logs a span, each answering the time log', async () => {
    const api = fakeApi(() => json(log));
    expect(await submit(api, { intent: 'timer-start', allocationId: ALLOCATION })).toEqual({
      ok: true,
      intent: 'time',
      log,
    });
    expect(new URL(api.requests[0]!.url).pathname).toBe(
      `/scheduling/allocations/${ALLOCATION}/timer/start`,
    );
    await submit(api, { intent: 'log-until-now', allocationId: ALLOCATION, minutes: '30' });
    expect(await api.requests[1]!.json()).toEqual({ minutes: 30 });
    await submit(api, {
      intent: 'log-time',
      allocationId: ALLOCATION,
      startsOn: '2026-11-17',
      startsAt: '23:00',
      endsOn: '2026-11-18',
      endsAt: '01:00',
    });
    expect(await api.requests[2]!.json()).toEqual({
      startsAt: { date: '2026-11-17', minute: 1380 },
      endsAt: { date: '2026-11-18', minute: 60 },
    });
    const ENTRY = '01933b8e-0000-7000-8000-000000000900';
    await submit(api, {
      intent: 'time-change',
      timeEntryId: ENTRY,
      version: '2',
      startsOn: '2026-11-17',
      startsAt: '09:00',
      endsOn: '2026-11-17',
      endsAt: '10:30',
    });
    expect(api.requests[3]!.method).toBe('PATCH');
    expect(new URL(api.requests[3]!.url).pathname).toBe(`/scheduling/time-entries/${ENTRY}`);
    expect(await api.requests[3]!.json()).toEqual({
      version: 2,
      startsAt: { date: '2026-11-17', minute: 540 },
      endsAt: { date: '2026-11-17', minute: 630 },
    });
    await submit(api, {
      intent: 'time-change',
      timeEntryId: ENTRY,
      version: '2',
      startsOn: '2026-11-17',
      startsAt: '08:30',
      endsOn: '',
      endsAt: '',
    });
    expect(await api.requests[4]!.json()).toEqual({
      version: 2,
      startsAt: { date: '2026-11-17', minute: 510 },
      endsAt: null,
    });
  });

  it('refuses a span it cannot read, and says the api’s reason', async () => {
    const api = fakeApi(() =>
      apiError(
        'ValidationError',
        'scheduling.invalid_time_entry',
        'This time is already logged on other work',
        400,
      ),
    );
    expect(
      body(await submit(api, { intent: 'log-time', allocationId: ALLOCATION, startsOn: 'x' })),
    ).toMatchObject({ ok: false, kind: 'error' });
    expect(api.requests).toHaveLength(0);
    expect(
      body(
        await submit(api, {
          intent: 'log-time',
          allocationId: ALLOCATION,
          startsOn: '2026-11-17',
          startsAt: '10:00',
          endsOn: '2026-11-17',
          endsAt: '11:00',
        }),
      ),
    ).toEqual({ ok: false, kind: 'error', error: 'This time is already logged on other work' });
  });
});

describe('allocation action: gesture drop (AC-09, AC-10, AC-06, AC-17)', () => {
  const drop = {
    intent: 'gesture',
    kind: 'move',
    allocationId: ALLOCATION,
    version: '3',
    projectName: ATLAS.name,
    startsOn: '2026-12-02',
    startsAtMinute: '600',
  };

  it('saves a move as a new start and time with the version the bar showed, keeping the estimate (AC-09, AC-17)', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    expect(await submit(api, drop)).toEqual({
      ok: true,
      intent: 'change',
      allocationId: ALLOCATION,
    });
    const sent = api.requests[0]!;
    expect(sent.method).toBe('PATCH');
    expect(new URL(sent.url).pathname).toBe(`/scheduling/allocations/${ALLOCATION}`);
    expect(await sent.json()).toEqual({ version: 3, startsOn: '2026-12-02', startsAtMinute: 600 });
  });

  it('saves a move on a view with hours as the run of its day, its start and the place’s mode (planner-tracker D-11, D-12)', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    await submit(api, {
      ...drop,
      startsAtMinute: '1200',
      detachDay: '2026-12-01',
      byClock: 'true',
    });
    expect(await api.requests[0]!.json()).toEqual({
      version: 3,
      detachDay: '2026-12-01',
      startsOn: '2026-12-02',
      startsAtMinute: 1200,
      byClock: true,
    });
    await submit(api, { ...drop, detachDay: '2026-12-01', byClock: 'false' });
    expect(await api.requests[1]!.json()).toMatchObject({ byClock: false });
  });

  it('saves an end on a view with hours as the run’s day, its start, the estimate and the mode (D-11, D-12)', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    await submit(api, {
      ...drop,
      kind: 'end',
      detachDay: '2026-12-02',
      startsAtMinute: '540',
      estimateMinutes: '660',
      byClock: 'true',
    });
    expect(await api.requests[0]!.json()).toEqual({
      version: 3,
      detachDay: '2026-12-02',
      startsOn: '2026-12-02',
      startsAtMinute: 540,
      estimateMinutes: 660,
      byClock: true,
    });
  });

  it('refuses the old `detach`, a day or a mode it cannot read, without calling the api', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    const refused = { data: { ok: false, kind: 'invalid' }, init: { status: 400 } };
    expect(await submit(api, { ...drop, kind: 'detach', detachDay: '2026-12-01' })).toMatchObject(
      refused,
    );
    expect(await submit(api, { ...drop, detachDay: 'tuesday' })).toMatchObject(refused);
    expect(await submit(api, { ...drop, byClock: 'maybe' })).toMatchObject(refused);
    expect(api.requests).toHaveLength(0);
  });

  it('saves a right-edge drag as the new estimate, keeping the start (AC-10, D-14)', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    await submit(api, {
      intent: 'gesture',
      kind: 'end',
      allocationId: ALLOCATION,
      version: '3',
      estimateMinutes: '1440',
    });
    expect(await api.requests[0]!.json()).toEqual({ version: 3, estimateMinutes: 1440 });
  });

  it('saves a leave drag as whole days: both for a move, the last for an end (D-11)', async () => {
    const api = fakeApi(() => json(saved(allocationBody({ version: 4 }))));
    const leave = { intent: 'gesture', allocationId: ALLOCATION, version: '3', leave: 'true' };
    await submit(api, { ...leave, kind: 'move', startsOn: '2026-12-02', endsOn: '2026-12-04' });
    await submit(api, { ...leave, kind: 'end', endsOn: '2026-12-07' });
    expect(await api.requests[0]!.json()).toEqual({
      version: 3,
      startsOn: '2026-12-02',
      endsOn: '2026-12-04',
    });
    expect(await api.requests[1]!.json()).toEqual({ version: 3, endsOn: '2026-12-07' });
  });

  it('lists what a past drop moves, then resends it with confirmPast (AC-06), leave too', async () => {
    const api = fakeApi(() =>
      apiError(
        'ConfirmationRequired',
        'scheduling.past_change_needs_confirmation',
        'Confirm the past change',
        409,
        { affected: [cobaltShifted] },
      ),
    );
    const result = await submit(api, drop);
    expect(status(result)).toBe(409);
    expect(body(result)).toMatchObject({ ok: false, kind: 'confirm-past' });
    expect((body(result) as { affected: unknown[] }).affected).toHaveLength(1);
    await submit(api, { ...drop, confirm: 'true' });
    expect(await api.requests[1]!.json()).toMatchObject({ version: 3, confirmPast: true });
    const leave = body(
      await submit(api, {
        intent: 'gesture',
        kind: 'end',
        allocationId: ALLOCATION,
        version: '3',
        leave: 'true',
        endsOn: '2026-11-20',
      }),
    );
    expect(leave).toMatchObject({ ok: false, kind: 'confirm-past' });
  });

  it('answers the server’s refusals as the dialog gets them', async () => {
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

  it('checks the kind, the start, the estimate and the dates before calling the api', async () => {
    const api = fakeApi(() => json(saved()));
    const bad = [
      { ...drop, kind: 'end-edge' },
      { ...drop, startsOn: 'soon' },
      { ...drop, startsAtMinute: '1440' },
      { ...drop, kind: 'end', estimateMinutes: '0' },
      { ...drop, leave: 'true', endsOn: 'soon' },
    ];
    for (const fields of bad) {
      expect((body(await submit(api, fields)) as { kind: string }).kind).toBe('invalid');
    }
    expect(api.requests).toHaveLength(0);
  });
});
