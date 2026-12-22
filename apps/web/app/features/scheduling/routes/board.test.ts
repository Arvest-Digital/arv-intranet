import { FreeList } from '@arv/contracts/scheduling';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Schema } from 'effect';
import { createElement } from 'react';
import { createRoutesStub, Outlet } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { fakeApi, json } from '../../../test/fake-api';
import {
  ATLAS,
  boardAnswer,
  board as boardOf,
  COBALT,
  cell,
  dayViewAnswer,
  dayViewFixture,
  everyStateBoard,
  mySchedule,
  myScheduleAnswer,
  row,
  TEAM_DELIVERY,
  W47,
  W48,
} from '../test-data';
import BoardRoute, { loader } from './board';

const WEB = 'http://web.test';
const args = (extra: { context: unknown; request: Request }) => ({ params: {}, ...extra }) as never;

const apiError = (_tag: string, code: string, message: string, status: number) =>
  json({ error: { _tag, code, message } }, status);

const encodedBoard = boardAnswer(everyStateBoard());
const page = (items: unknown[]) =>
  json({ items, hasNext: false, hasPrev: false, nextCursor: null });

const encodedFreeList = Schema.encodeSync(FreeList)({
  from: '2026-11-18',
  to: '2026-11-29',
  weeks: [W47, W48],
  items: [],
  incompleteRecords: [],
});

/** Answers the board, teams and projects calls; `board` / `free` override those answers. */
function api(
  board: () => Response = () => json(encodedBoard),
  free: () => Response = () => json(encodedFreeList),
) {
  return fakeApi((request) => {
    const path = new URL(request.url).pathname;
    if (path === '/scheduling/board') return board();
    if (path === '/scheduling/free-list') return free();
    if (path === '/org/teams') {
      return page([{ ...TEAM_DELIVERY, teamLead: null, createdAt: '2026-10-31T09:00:00Z' }]);
    }
    if (path === '/projects') {
      return page([
        { ...ATLAS, closeDate: null, status: 'open', createdAt: '2026-10-31T09:00:00Z' },
      ]);
    }
    return json({}, 404);
  });
}

const load = (fake: ReturnType<typeof fakeApi>, query = '') =>
  loader(args({ context: fake.context, request: new Request(`${WEB}/schedule${query}`) }));

/** A loader result returned with `data()` carries its body in `.data`. */
const body = (result: unknown) =>
  (result as { data?: unknown }).data ?? (result as Record<string, unknown>);

describe('board loader', () => {
  it('passes the URL window and filters to getBoard (ADR-0002)', async () => {
    const fake = api();
    const result = await load(
      fake,
      `?zoom=week&from=2026-11-18&weeks=4&team=${TEAM_DELIVERY.id}&project=${ATLAS.id}&view=project`,
    );
    const boardCall = fake.requests.find((r) => new URL(r.url).pathname === '/scheduling/board');
    expect(Object.fromEntries(new URL(boardCall?.url ?? '').searchParams)).toEqual({
      from: '2026-11-16',
      weeks: '4',
      teamId: TEAM_DELIVERY.id,
      projectId: ATLAS.id,
    });
    expect(body(result)).toMatchObject({
      kind: 'board',
      params: { view: 'project', weeks: 4 },
      teams: [{ id: TEAM_DELIVERY.id, name: 'Delivery' }],
      projects: [{ id: ATLAS.id, name: 'Atlas CRM', type: 'client', status: 'open' }],
    });
  });

  it('asks for the default 12 weeks from the current week without params (AC-01)', async () => {
    const fake = api();
    await load(fake, '?zoom=week&zoom=week');
    const boardCall = fake.requests.find((r) => new URL(r.url).pathname === '/scheduling/board');
    expect(Object.fromEntries(new URL(boardCall?.url ?? '').searchParams)).toEqual({ weeks: '12' });
  });

  it('offers the own schedule when the board is refused (AC-03)', async () => {
    const fake = api(() =>
      apiError('Forbidden', 'platform.permission_denied', 'Missing permission', 403),
    );
    const result = await load(fake, '?zoom=week&zoom=week');
    expect(body(result)).toEqual({ kind: 'forbidden' });
    // Nothing else is read for a viewer who may not see the board.
    expect(fake.requests.map((r) => new URL(r.url).pathname)).toEqual(['/scheduling/board']);
  });

  it('shows the api message for a window out of range', async () => {
    const fake = api(() =>
      apiError(
        'ValidationError',
        'scheduling.window_out_of_range',
        'The board shows at most 12 months back and 52 weeks ahead',
        400,
      ),
    );
    expect(body(await load(fake, '?zoom=week&from=2020-01-06'))).toEqual({
      kind: 'out-of-range',
      message: 'The board shows at most 12 months back and 52 weeks ahead',
    });
  });

  it('sends an expired session to sign-in', async () => {
    const fake = api(() => apiError('Unauthenticated', 'identity.unauthenticated', 'Sign in', 401));
    const thrown = await load(fake, '?zoom=week&weeks=4').catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).headers.get('Location')).toBe(
      `/sign-in?${new URLSearchParams({ returnTo: '/schedule?zoom=week&weeks=4' })}`,
    );
  });

  it('asks who is free only when the drawer is open in the URL (AC-04)', async () => {
    const closed = api();
    expect(body(await load(closed, '?zoom=week&weeks=4'))).toMatchObject({ free: null });
    expect(closed.requests.map((r) => new URL(r.url).pathname)).not.toContain(
      '/scheduling/free-list',
    );

    const open = api();
    const result = await load(
      open,
      `?zoom=week&weeks=4&team=${TEAM_DELIVERY.id}&free=1&freeWeeks=3&minFreeHours=8`,
    );
    const freeCall = open.requests.find((r) => new URL(r.url).pathname === '/scheduling/free-list');
    // The board's window and filters do not narrow the free list.
    expect(Object.fromEntries(new URL(freeCall?.url ?? '').searchParams)).toEqual({
      weeks: '3',
      minFreeHours: '8',
    });
    expect(body(result)).toMatchObject({
      params: { free: { weeks: '3', minFreeHours: '8' } },
      free: { kind: 'list', list: { from: '2026-11-18', items: [] } },
    });
  });

  it('opens on 16 hours over 2 weeks without a query (AC-04)', async () => {
    const fake = api();
    await load(fake, '?zoom=week&free=1');
    const freeCall = fake.requests.find((r) => new URL(r.url).pathname === '/scheduling/free-list');
    expect(Object.fromEntries(new URL(freeCall?.url ?? '').searchParams)).toEqual({
      weeks: '2',
      minFreeHours: '16',
    });
  });

  it('passes a bad query through and shows the AC-05 message with no results', async () => {
    const message =
      'The number of weeks must be from 1 to 12 and the free hours must be zero or more';
    const fake = api(undefined, () =>
      json(
        {
          error: {
            _tag: 'ValidationError',
            code: 'platform.validation_failed',
            message,
            details: { issues: [{ path: 'weeks', message: 'Expected a number between 1 and 12' }] },
          },
        },
        400,
      ),
    );
    const result = await load(fake, '?zoom=week&free=1&freeWeeks=14&minFreeHours=16');
    const freeCall = fake.requests.find((r) => new URL(r.url).pathname === '/scheduling/free-list');
    expect(new URL(freeCall?.url ?? '').searchParams.get('weeks')).toBe('14');
    expect(body(result)).toMatchObject({
      kind: 'board',
      free: { kind: 'invalid', message, fields: ['weeks'] },
    });
  });
});

// ---------- the day zoom (schedule-daily-view T09) ----------

const encodedDayView = dayViewAnswer(dayViewFixture());
const encodedMine = myScheduleAnswer(mySchedule());

/** The board's answers plus the day view and the own schedule; `day` / `mine` override those. */
function dayApi(
  day: () => Response = () => json(encodedDayView),
  mine: () => Response = () => json(encodedMine),
) {
  const board = api();
  return fakeApi((request) => {
    const path = new URL(request.url).pathname;
    if (path === '/scheduling/day-view') return day();
    if (path === '/scheduling/my-schedule') return mine();
    return board.context.cloudflare.env.API.fetch(request);
  });
}

const pathOf = (r: Request) => new URL(r.url).pathname;
const queryOf = (fake: ReturnType<typeof fakeApi>, path: string) =>
  Object.fromEntries(
    new URL(fake.requests.find((r) => pathOf(r) === path)?.url ?? '').searchParams,
  );

/** Runs the real loader against `fake`, then renders the route with its answer at `query`. */
async function renderRoute(fake: ReturnType<typeof fakeApi>, query: string) {
  const loaded = body(await load(fake, query));
  const Stub = createRoutesStub([
    { path: '/schedule', Component: BoardRoute as never, loader: () => loaded },
  ]);
  render(createElement(Stub, { initialEntries: [`/schedule${query}`] }));
  return loaded;
}

/** Freezes the loader's «today» (only `Date`: rendering still runs on real timers). */
function setToday(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${iso}T12:00:00Z`));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('board loader, zoom=day (schedule-daily-view ADR-0001)', () => {
  it('calls getDayView for the window and filters in the URL, not getBoard (AC-01)', async () => {
    const fake = dayApi();
    const result = await load(
      fake,
      `?zoom=day&from=2026-11-18&weeks=3&team=${TEAM_DELIVERY.id}&project=${ATLAS.id}&view=project`,
    );
    expect(queryOf(fake, '/scheduling/day-view')).toEqual({
      from: W47,
      weeks: '3',
      teamId: TEAM_DELIVERY.id,
      projectId: ATLAS.id,
    });
    expect(fake.requests.map(pathOf)).not.toContain('/scheduling/board');
    expect(body(result)).toMatchObject({
      kind: 'day',
      params: { zoom: 'day', view: 'project', weeks: 3 },
      view: { from: W47, weeks: [W47, W48] },
      teams: [{ id: TEAM_DELIVERY.id, name: 'Delivery' }],
      projects: [{ id: ATLAS.id, name: 'Atlas CRM' }],
    });
  });

  it('opens on days for one week from the current week without a zoom or window (AC-02, S-1)', async () => {
    const fake = dayApi();
    expect(body(await load(fake))).toMatchObject({
      kind: 'day',
      params: { zoom: 'day', weeks: 1 },
    });
    expect(queryOf(fake, '/scheduling/day-view')).toEqual({ weeks: '1' });
    expect(fake.requests.map(pathOf)).not.toContain('/scheduling/board');
    // The old day link still opens days, on the same window.
    const old = dayApi();
    await load(old, '?zoom=day');
    expect(queryOf(old, '/scheduling/day-view')).toEqual({ weeks: '1' });
  });

  it('switches back to weeks at the same first week with the same filters (AC-01)', async () => {
    setToday('2026-11-18');
    const filters = `team=${TEAM_DELIVERY.id}&project=${ATLAS.id}&view=project`;
    await renderRoute(dayApi(), `?from=${W47}&weeks=2&${filters}`);
    const zoom = await screen.findByRole('navigation', { name: 'Zoom level' });
    expect(within(zoom).getByRole('link', { name: 'Days' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(within(zoom).getByRole('link', { name: 'Weeks' }).getAttribute('href')).toBe(
      `/schedule?zoom=week&from=${W47}&${filters}`,
    );
    // Grouped by project, one column per day (AC-01b), under the day legend.
    expect(
      screen.getByRole('table', { name: 'Schedule by project, one column per day' }),
    ).toBeTruthy();
    // The day legend: daily figures (the weeks board shows «48/40»).
    expect(within(screen.getByRole('contentinfo')).getByText('16/8')).toBeTruthy();
    expect(screen.getByText('W47–W48 · 16–29 Nov 2026')).toBeTruthy();
  });

  it('opens a day’s timeline from its header or the zoom, with the filters (schedule-daily-view AC-21)', async () => {
    setToday('2026-11-18');
    await renderRoute(dayApi(), `?zoom=day&from=${W47}&team=${TEAM_DELIVERY.id}`);
    const header = await screen.findByRole('link', { name: 'Tue 24 Nov, open the timeline' });
    expect(header.getAttribute('href')).toBe(
      `${PATHS.timeline}?date=2026-11-24&team=${TEAM_DELIVERY.id}`,
    );
    // The zoom's «Day» opens today when the window shows it.
    const zoom = screen.getByRole('navigation', { name: 'Zoom level' });
    expect(within(zoom).getByRole('link', { name: 'Day' }).getAttribute('href')).toBe(
      `${PATHS.timeline}?date=2026-11-18&team=${TEAM_DELIVERY.id}`,
    );
  });

  it('keeps «by project» on the way to a day’s timeline (owner, 2026-12-19)', async () => {
    setToday('2026-11-18');
    await renderRoute(dayApi(), `?zoom=day&from=${W47}&view=project`);
    const header = await screen.findByRole('link', { name: 'Tue 24 Nov, open the timeline' });
    expect(header.getAttribute('href')).toBe(`${PATHS.timeline}?date=2026-11-24&view=project`);
    const zoom = screen.getByRole('navigation', { name: 'Zoom level' });
    expect(within(zoom).getByRole('link', { name: 'Day' }).getAttribute('href')).toBe(
      `${PATHS.timeline}?date=2026-11-18&view=project`,
    );
  });

  it('opens the day view from the weekly board at its first week, with its filters', async () => {
    setToday('2026-11-18');
    await renderRoute(dayApi(), `?zoom=week&from=${W48}&weeks=4&team=${TEAM_DELIVERY.id}`);
    const zoom = await screen.findByRole('navigation', { name: 'Zoom level' });
    expect(within(zoom).getByRole('link', { name: 'Days' }).getAttribute('href')).toBe(
      `/schedule?from=${W48}&team=${TEAM_DELIVERY.id}`,
    );
  });

  it('offers 1 to 4 weeks and steps a week at a time (AC-02)', async () => {
    setToday('2026-11-18');
    await renderRoute(dayApi(), `?zoom=day&from=${W47}`);
    const weeks = await screen.findByRole('navigation', { name: 'Number of weeks' });
    expect(
      within(weeks)
        .getAllByRole('link')
        .map((a) => [a.textContent, a.getAttribute('href')]),
    ).toEqual([
      ['1 week', `/schedule?from=${W47}`],
      ['2 weeks', `/schedule?from=${W47}&weeks=2`],
      ['3 weeks', `/schedule?from=${W47}&weeks=3`],
      ['4 weeks', `/schedule?from=${W47}&weeks=4`],
    ]);
    expect(screen.getByRole('link', { name: 'Previous week' }).getAttribute('href')).toBe(
      '/schedule?from=2026-11-09',
    );
    expect(screen.getByRole('link', { name: 'Next week' }).getAttribute('href')).toBe(
      `/schedule?from=${W48}`,
    );
    expect(screen.getByText(/^Days before today \(Wed 18 Nov\) are in the past\./)).toBeTruthy();
  });

  it('offers no step back at 12 months back (AC-02)', async () => {
    // 12 months before Wed 17 Nov 2027 is Tue 17 Nov 2026, in W47: the earliest window starts there.
    setToday('2027-11-17');
    await renderRoute(dayApi(), `?zoom=day&from=${W47}`);
    const prev = await screen.findByRole('button', { name: 'Previous week' });
    expect(prev).toHaveProperty('disabled', true);
    expect(screen.queryByRole('link', { name: 'Previous week' })).toBeNull();
    expect(prev.closest('[title]')?.getAttribute('title')).toBe(
      'The day view goes back up to 12 months',
    );
    expect(screen.getByRole('link', { name: 'Next week' })).toBeTruthy();
  });

  it('offers no step forward at 52 weeks ahead and keeps longer windows inside it (AC-02)', async () => {
    // From the week of Mon 24 Nov 2025 a two-week window starts at most 51 weeks later, in W47 2026.
    setToday('2025-11-24');
    await renderRoute(dayApi(), `?from=${W47}&weeks=2`);
    const next = await screen.findByRole('button', { name: 'Next week' });
    expect(next).toHaveProperty('disabled', true);
    expect(screen.queryByRole('link', { name: 'Next week' })).toBeNull();
    expect(next.closest('[title]')?.getAttribute('title')).toBe(
      'The day view goes up to 52 weeks ahead',
    );
    // Four weeks from W47 would end past the limit: the window starts two weeks earlier instead.
    const weeks = screen.getByRole('navigation', { name: 'Number of weeks' });
    expect(within(weeks).getByRole('link', { name: '4 weeks' }).getAttribute('href')).toBe(
      '/schedule?from=2026-11-02&weeks=4',
    );
  });

  it('shows the explanation instead of a view for an out-of-range link (AC-03)', async () => {
    const message = 'The day view shows one to four weeks within 12 months back and 52 weeks ahead';
    const fake = dayApi(() =>
      apiError('ValidationError', 'scheduling.window_out_of_range', message, 400),
    );
    const loaded = await renderRoute(fake, `?zoom=day&weeks=6&team=${TEAM_DELIVERY.id}`);
    expect(queryOf(fake, '/scheduling/day-view')).toMatchObject({ weeks: '6' });
    expect(loaded).toMatchObject({ kind: 'day-out-of-range', message });
    expect(await screen.findByText('This view can’t be shown')).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Open the day view from today' }).getAttribute('href'),
    ).toBe(`/schedule?team=${TEAM_DELIVERY.id}`);
    expect(screen.getByRole('link', { name: 'Back to weeks' }).getAttribute('href')).toBe(
      `/schedule?zoom=week&team=${TEAM_DELIVERY.id}`,
    );
  });

  it('offers the own day view to a viewer without view-whole-board (AC-04)', async () => {
    const fake = dayApi(() =>
      apiError('Forbidden', 'platform.permission_denied', 'Missing permission', 403),
    );
    const loaded = await renderRoute(fake, `?zoom=day&from=${W48}&weeks=3`);
    const own = `${PATHS.mySchedule}?zoom=day&from=${W48}&weeks=3`;
    expect(loaded).toEqual({ kind: 'day-forbidden', own });
    // No other resource's days, and nothing read for the board's filters.
    expect(fake.requests.map(pathOf)).toEqual(['/scheduling/day-view', '/scheduling/my-schedule']);
    expect(
      (await screen.findByRole('link', { name: 'Open my day view' })).getAttribute('href'),
    ).toBe(own);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('tells a viewer who is not a resource they have no schedule to show (AC-04)', async () => {
    const fake = dayApi(
      () => apiError('Forbidden', 'platform.permission_denied', 'Missing permission', 403),
      () => apiError('NotFound', 'scheduling.not_a_resource', 'Not linked to a resource', 404),
    );
    const loaded = await renderRoute(fake, '?zoom=day');
    expect(loaded).toEqual({ kind: 'not-a-resource' });
    expect(await screen.findByText('You have no schedule to show')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open my day view' })).toBeNull();
  });

  it('sends an expired session to sign-in', async () => {
    const fake = dayApi(() =>
      apiError('Unauthenticated', 'identity.unauthenticated', 'Sign in', 401),
    );
    const thrown = await load(fake, '?zoom=day').catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).headers.get('Location')).toBe(
      `/sign-in?${new URLSearchParams({ returnTo: '/schedule?zoom=day' })}`,
    );
  });
});

// ---------- starting a change from the day view (schedule-daily-view T10) ----------

const EDITOR = ['scheduling:view-whole-board', 'scheduling:edit-allocations'];
const VIEWER = ['scheduling:view-whole-board'];

/** The route under a root that answers `me` with `permissions`, as the app's root loader does. */
async function renderDayAs(permissions: string[], query: string) {
  const loaded = body(await load(dayApi(), query));
  const me = {
    id: '6f1c1f0e-4d6a-4b8e-9b3a-2f0a3c5d7e91',
    email: 'a@b.c',
    name: 'Ann',
    permissions,
  };
  const Stub = createRoutesStub([
    {
      id: 'root',
      path: '/',
      Component: Outlet,
      loader: () => ({ me }),
      children: [
        { path: 'schedule', Component: BoardRoute as never, loader: () => loaded },
        // The history panel's resource route.
        { path: 'schedule/allocations/:id/history', loader: () => ({ kind: 'list', entries: [] }) },
      ],
    },
  ]);
  render(createElement(Stub, { initialEntries: [`/schedule${query}`] }));
  await screen.findByRole('table');
  return userEvent.setup();
}

const select = (day: string, name = 'Olena Kovalenko') =>
  screen.getAllByRole('button', { name: `Select ${day} for ${name}` })[0] as HTMLElement;

const menuButton = (name: string) =>
  within(screen.getByRole('dialog', { name: 'Selected days' })).getByRole('button', { name });

const inputValue = (form: HTMLElement, label: string) =>
  (within(form).getByLabelText(label) as HTMLInputElement).value;

describe('day view, starting a change (AC-09, AC-10, AC-11)', () => {
  it('opens «New allocation» with the selected resource and days (AC-09)', async () => {
    setToday(W47);
    const user = await renderDayAs(EDITOR, '?zoom=day');
    await user.pointer([
      { keys: '[MouseLeft>]', target: select('Tue 17 Nov') },
      { target: select('Thu 19 Nov') },
      { keys: '[/MouseLeft]', target: select('Thu 19 Nov') },
    ]);
    await user.click(menuButton('New allocation'));
    const form = await screen.findByRole('dialog', { name: 'New allocation' });
    expect(within(form).getByText('Filled from your selection')).toBeTruthy();
    expect(within(form).getByLabelText('Resource').textContent).toContain('Olena Kovalenko');
    // Work has no end date: the estimate is entered, the end is computed (schedule-effort-allocations D-01).
    expect(inputValue(form, 'Start date')).toBe('2026-11-17');
    expect(within(form).queryByLabelText('End')).toBeNull();
    // schedule-effort-allocations AC-13: Tuesday's working-day start, and Tue–Thu's working hours
    // (three 8 h days) as the estimate.
    expect(inputValue(form, 'Start time')).toBe('09:00');
    expect(inputValue(form, 'Estimate (hours)')).toBe('24');
  });

  it('opens «Book leave» with the selected resource and days (AC-09)', async () => {
    setToday(W47);
    const user = await renderDayAs(EDITOR, '?zoom=day');
    await user.click(select('Wed 18 Nov'));
    await user.click(menuButton('Book leave'));
    const form = await screen.findByRole('dialog', { name: 'Book leave' });
    expect(within(form).getByText('Filled from your selection')).toBeTruthy();
    expect(within(form).getByLabelText('Resource').textContent).toContain('Olena Kovalenko');
    expect(inputValue(form, 'Start')).toBe('2026-11-18');
    expect(inputValue(form, 'End')).toBe('2026-11-18');
  });

  it('prefills the project too in a by-project row (AC-09)', async () => {
    setToday(W47);
    const user = await renderDayAs(EDITOR, '?zoom=day&view=project');
    await user.click(select('Tue 17 Nov'));
    await user.click(menuButton('New allocation'));
    const form = await screen.findByRole('dialog', { name: 'New allocation' });
    expect(within(form).getByLabelText('Project').textContent).toContain('Atlas CRM');
    expect(within(form).getByLabelText('Resource').textContent).toContain('Olena Kovalenko');
  });

  it('opens the edit form of a clicked bar from its details, with its current values (AC-10)', async () => {
    setToday(W47);
    const user = await renderDayAs(EDITOR, '?zoom=day');
    // A plain click: the bar is draggable, and the gesture layer answers a real press itself.
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Atlas CRM 28h estimate, Mon 16 Nov 09:00 – Wed 25 Nov 13:00. Open details',
      }),
    );
    const details = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    await user.click(within(details).getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Edit allocation' });
    expect(form.textContent).toContain('Olena Kovalenko · Atlas CRM');
    expect(inputValue(form, 'Start date')).toBe('2026-11-16');
    expect(inputValue(form, 'Start time')).toBe('09:00');
  });

  it("reaches Remove and History from a clicked bar's details (AC-10, open question 12)", async () => {
    setToday(W47);
    const user = await renderDayAs(EDITOR, '?zoom=day');
    const bar = screen.getByRole('button', {
      name: 'Atlas CRM 28h estimate, Mon 16 Nov 09:00 – Wed 25 Nov 13:00. Open details',
    });
    fireEvent.click(bar);
    let details = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    await user.click(within(details).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('dialog', { name: 'Remove allocation?' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Remove allocation?' })).toBeNull(),
    );

    fireEvent.click(bar);
    details = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    await user.click(within(details).getByRole('button', { name: 'History' }));
    expect(await screen.findByRole('dialog', { name: 'History' })).toBeTruthy();
  });

  it('gives a viewer read-only details and no selection (AC-11)', async () => {
    setToday(W47);
    const user = await renderDayAs(VIEWER, '?zoom=day');
    expect(screen.queryByRole('button', { name: /^Select / })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New allocation' })).toBeNull();
    await user.click(
      screen.getByRole('button', {
        name: 'Atlas CRM 28h estimate, Mon 16 Nov 09:00 – Wed 25 Nov 13:00. Open details',
      }),
    );
    const details = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    expect(within(details).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(details).queryByRole('button', { name: 'Remove' })).toBeNull();
  });
});

// ---------- by project lists members (own-schedule-editing T12, AC-15) ----------

/** A project or team group's header text without its hours total (checked on its own). */
const groupName = (h: Element) => {
  const copy = h.cloneNode(true) as Element;
  for (const total of copy.querySelectorAll('[data-project-total]')) total.remove();
  return copy.textContent;
};

describe('by project with nothing allocated (own-schedule-editing T12, AC-15)', () => {
  const OLENA = '01933b8e-0000-7000-8000-000000000301';
  const TARAS = '01933b8e-0000-7000-8000-000000000302';
  const NOT_ON_BOARD = '01933b8e-0000-7000-8000-000000000399';
  const free = [cell(W47, 'free', 0, 40), cell(W48, 'free', 0, 40)];
  const quietBoard = boardAnswer(
    boardOf([row(1, 'Olena Kovalenko', free), row(2, 'Taras Melnyk', free)]),
  );
  const fixture = dayViewFixture();
  const quietDay = dayViewAnswer({
    ...fixture,
    rows: fixture.rows.map((r) => ({ ...r, allocations: [] })),
  });
  const listed = (p: { id: string; name: string; type: string }, memberIds: string[]) => ({
    ...p,
    closeDate: null,
    status: 'open',
    createdAt: '2026-10-31T09:00:00Z',
    memberIds,
  });

  /** A quiet board and day view, with `projects` as the project list. */
  const quietApi = (projects: unknown[]) =>
    fakeApi((request) => {
      const path = new URL(request.url).pathname;
      if (path === '/scheduling/board') return json(quietBoard);
      if (path === '/scheduling/day-view') return json(quietDay);
      if (path === '/org/teams') return page([]);
      if (path === '/projects') return page(projects);
      return json({}, 404);
    });

  const groupHeaders = () =>
    screen
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'rowgroup')
      .map(groupName);
  const rowLabels = () =>
    screen
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'row')
      .map((h) => h.getAttribute('aria-label'));

  it("reads each project's members from the project list", async () => {
    const result = await load(quietApi([listed(ATLAS, [TARAS, OLENA])]), '?zoom=week&view=project');
    expect(body(result)).toMatchObject({
      projects: [{ id: ATLAS.id, closeDate: null, memberIds: [TARAS, OLENA] }],
    });
  });

  it('lists the open projects with their members on empty rows on the weeks board', async () => {
    setToday(W47);
    await renderRoute(
      quietApi([listed(ATLAS, [TARAS, OLENA, NOT_ON_BOARD]), listed(COBALT, [])]),
      '?zoom=week&view=project',
    );
    await screen.findByRole('table', { name: 'Schedule by project, one column per week' });
    // A member without a board row is not drawn; Cobalt has neither members nor work.
    expect(groupHeaders()).toEqual(['Atlas CRMClient2 people']);
    expect(rowLabels()).toEqual(['Atlas CRM · Olena Kovalenko', 'Atlas CRM · Taras Melnyk']);
    expect(document.querySelectorAll('[data-bar]')).toHaveLength(0);
    // As By people: everyone listed, and the «No allocations» line below.
    expect(screen.getByText('No allocations in these 2 weeks.')).toBeTruthy();
  });

  it('lists them on the day view too', async () => {
    setToday(W47);
    const [first] = fixture.rows;
    await renderRoute(
      quietApi([listed(ATLAS, [first?.employee.id ?? ''])]),
      '?zoom=day&view=project',
    );
    await screen.findByRole('table', { name: 'Schedule by project, one column per day' });
    expect(groupHeaders()).toEqual(['Atlas CRMClient1 person']);
    expect(rowLabels()).toEqual([`Atlas CRM · ${first?.employee.fullName}`]);
  });

  it('shows «No allocations» instead of an empty table when no project has members', async () => {
    setToday(W47);
    await renderRoute(quietApi([listed(ATLAS, [])]), '?zoom=week&view=project');
    expect(await screen.findByText('No allocations in these 2 weeks.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows «No projects match these filters» when the filters leave no group', async () => {
    setToday(W47);
    await renderRoute(
      quietApi([listed(ATLAS, [OLENA])]),
      `?zoom=week&view=project&project=${COBALT.id}`,
    );
    expect(await screen.findByText('No projects match these filters.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('applies the team filter to members: only those the filtered board has a row for', async () => {
    setToday(W47);
    // The api answers the team's rows only: Taras is in another team.
    const teamBoard = boardAnswer(boardOf([row(1, 'Olena Kovalenko', free)]));
    const fake = fakeApi((request) => {
      const path = new URL(request.url).pathname;
      if (path === '/scheduling/board') return json(teamBoard);
      if (path === '/org/teams') return page([]);
      if (path === '/projects') return page([listed(ATLAS, [OLENA, TARAS])]);
      return json({}, 404);
    });
    await renderRoute(fake, `?zoom=week&view=project&team=${TEAM_DELIVERY.id}`);
    await screen.findByRole('table');
    expect(rowLabels()).toEqual(['Atlas CRM · Olena Kovalenko']);
  });

  it('keeps only the filtered project’s members under a project filter', async () => {
    setToday(W47);
    await renderRoute(
      quietApi([listed(ATLAS, [OLENA]), listed(COBALT, [TARAS])]),
      `?zoom=week&view=project&project=${ATLAS.id}`,
    );
    await screen.findByRole('table');
    expect(groupHeaders()).toEqual(['Atlas CRMClient1 person']);
  });

  it('leaves By people as it was', async () => {
    setToday(W47);
    await renderRoute(quietApi([listed(ATLAS, [OLENA])]), '?zoom=week');
    await screen.findByRole('table');
    expect(screen.queryByText('Atlas CRM')).toBeNull();
    expect(screen.getByText('No allocations in these 2 weeks.')).toBeTruthy();
  });
});
