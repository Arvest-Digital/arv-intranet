import type { Timeline } from '@arv/contracts/scheduling';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { createRoutesStub, Outlet } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { fakeApi, json } from '../../../test/fake-api';
import {
  ATLAS,
  mySchedule,
  myScheduleAnswer,
  TEAM_DELIVERY,
  TIMELINE_DAY,
  timelineAnswer,
  timelineFixture,
  W48,
} from '../test-data';
import TimelineRoute, { loader } from './timeline';

const WEB = 'http://web.test';
const args = (extra: { context: unknown; request: Request }) => ({ params: {}, ...extra }) as never;

const apiError = (_tag: string, code: string, message: string, status: number) =>
  json({ error: { _tag, code, message } }, status);
const page = (items: unknown[]) =>
  json({ items, hasNext: false, hasPrev: false, nextCursor: null });

const encoded = (timeline: Timeline = timelineFixture()) => json(timelineAnswer(timeline));
/** The api's answer for another day. */
const on = (date: string) => () => encoded({ ...timelineFixture(), date });

/** Answers the timeline, teams, projects and own-schedule calls; overrides replace those answers. */
function api(
  timeline: () => Response = () => encoded(),
  mine: () => Response = () => json({}, 500),
) {
  return fakeApi((request) => {
    const path = new URL(request.url).pathname;
    if (path === '/scheduling/timeline') return timeline();
    if (path === '/scheduling/my-schedule') return mine();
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
  loader(args({ context: fake.context, request: new Request(`${WEB}${PATHS.timeline}${query}`) }));

/** A loader result returned with `data()` carries its body in `.data`. */
const body = (result: unknown) =>
  (result as { data?: unknown }).data ?? (result as Record<string, unknown>);

const pathOf = (r: Request) => new URL(r.url).pathname;
const queryOf = (fake: ReturnType<typeof fakeApi>, path: string) =>
  Object.fromEntries(
    new URL(fake.requests.find((r) => pathOf(r) === path)?.url ?? '').searchParams,
  );

/** Runs the real loader against `fake`, then renders the route with its answer at `query`. */
async function renderRoute(fake: ReturnType<typeof fakeApi>, query: string) {
  const loaded = body(await load(fake, query));
  const Stub = createRoutesStub([
    { path: PATHS.timeline, Component: TimelineRoute as never, loader: () => loaded },
  ]);
  render(createElement(Stub, { initialEntries: [`${PATHS.timeline}${query}`] }));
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

const filters = `team=${TEAM_DELIVERY.id}&project=${ATLAS.id}`;

describe('timeline loader (schedule-daily-view AC-21, flow 10)', () => {
  it('reads the day and the team and project filters in the URL', async () => {
    const fake = api();
    const result = await load(fake, `?date=${TIMELINE_DAY}&${filters}&view=project`);
    expect(queryOf(fake, '/scheduling/timeline')).toEqual({
      date: TIMELINE_DAY,
      teamId: TEAM_DELIVERY.id,
      projectId: ATLAS.id,
    });
    expect(body(result)).toMatchObject({
      kind: 'timeline',
      params: { date: TIMELINE_DAY, team: TEAM_DELIVERY.id, project: ATLAS.id },
      timeline: { date: TIMELINE_DAY },
      teams: [{ id: TEAM_DELIVERY.id, name: 'Delivery' }],
      projects: [{ id: ATLAS.id, name: 'Atlas CRM' }],
    });
  });

  it('opens today without a date', async () => {
    setToday('2026-11-18');
    const fake = api();
    await load(fake);
    expect(queryOf(fake, '/scheduling/timeline')).toEqual({ date: '2026-11-18' });
  });

  it('shows the day view’s explanation instead of a timeline for an out-of-range link', async () => {
    const message = 'The day view shows one to four weeks within 12 months back and 52 weeks ahead';
    const fake = api(() =>
      apiError('ValidationError', 'scheduling.window_out_of_range', message, 400),
    );
    const loaded = await renderRoute(fake, `?date=2030-01-01&team=${TEAM_DELIVERY.id}`);
    expect(loaded).toMatchObject({ kind: 'out-of-range', message });
    expect(await screen.findByText('This view can’t be shown')).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open today’s timeline' }).getAttribute('href')).toBe(
      `${PATHS.timeline}?team=${TEAM_DELIVERY.id}`,
    );
    expect(screen.getByRole('link', { name: 'Back to the day view' }).getAttribute('href')).toBe(
      `/schedule?team=${TEAM_DELIVERY.id}`,
    );
  });

  it('offers the own day view to a viewer without view-whole-board (AC-29 → AC-04)', async () => {
    const fake = api(
      () => apiError('Forbidden', 'platform.permission_denied', 'Missing permission', 403),
      () => json(myScheduleAnswer(mySchedule())),
    );
    const loaded = await renderRoute(fake, `?date=${TIMELINE_DAY}`);
    const own = `${PATHS.mySchedule}?zoom=day&from=${W48}`;
    expect(loaded).toEqual({ kind: 'forbidden', own });
    expect(fake.requests.map(pathOf)).toEqual(['/scheduling/timeline', '/scheduling/my-schedule']);
    expect(
      (await screen.findByRole('link', { name: 'Open my day view' })).getAttribute('href'),
    ).toBe(own);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('tells a viewer who is not a resource they have no schedule to show', async () => {
    const fake = api(
      () => apiError('Forbidden', 'platform.permission_denied', 'Missing permission', 403),
      () => apiError('NotFound', 'scheduling.not_a_resource', 'Not linked to a resource', 404),
    );
    expect(await renderRoute(fake, '')).toEqual({ kind: 'not-a-resource' });
    expect(await screen.findByText('You have no schedule to show')).toBeTruthy();
  });

  it('sends an expired session to sign-in', async () => {
    const fake = api(() => apiError('Unauthenticated', 'identity.unauthenticated', 'Sign in', 401));
    const thrown = await load(fake, `?date=${TIMELINE_DAY}`).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).headers.get('Location')).toBe(
      `/sign-in?${new URLSearchParams({ returnTo: `${PATHS.timeline}?date=${TIMELINE_DAY}` })}`,
    );
  });
});

describe('timeline route (AC-21)', () => {
  it('shows the day by person on its time axis, under the timeline legend', async () => {
    setToday('2026-11-18');
    await renderRoute(api(), `?date=${TIMELINE_DAY}`);
    await screen.findByRole('table', { name: 'Timeline for Tue 24 Nov 2026, one row per person' });
    expect(screen.getByRole('heading', { level: 1, name: 'Schedule' })).toBeTruthy();
    expect(screen.getByText('Tue 24 Nov 2026')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: /^Time of day 00:00–24:00/ })).toBeTruthy();
    expect(screen.getByText('Outside working hours', { selector: 'footer span' })).toBeTruthy();
  });

  it('steps one day earlier or later and back to today, keeping the filters', async () => {
    setToday('2026-11-18');
    await renderRoute(api(), `?date=${TIMELINE_DAY}&${filters}`);
    await screen.findByRole('table');
    expect(screen.getByRole('link', { name: 'Previous day' }).getAttribute('href')).toBe(
      `${PATHS.timeline}?date=2026-11-23&${filters}`,
    );
    expect(screen.getByRole('link', { name: 'Next day' }).getAttribute('href')).toBe(
      `${PATHS.timeline}?date=2026-11-25&${filters}`,
    );
    expect(screen.getByRole('link', { name: 'Today' }).getAttribute('href')).toBe(
      `${PATHS.timeline}?${filters}`,
    );
    // One group that never wraps apart on a phone (390 px).
    const group = screen
      .getByRole('link', { name: 'Previous day' })
      .closest('[data-day-steps]') as HTMLElement;
    expect(group.className).not.toContain('flex-wrap');
    expect(within(group).getByRole('link', { name: 'Next day' })).toBeTruthy();
    expect(within(group).getByText('Tue 24 Nov 2026')).toBeTruthy();
  });

  it('switches to the day view or the weeks of the same week, with the same filters', async () => {
    setToday('2026-11-18');
    await renderRoute(api(), `?date=${TIMELINE_DAY}&team=${TEAM_DELIVERY.id}`);
    const zoom = await screen.findByRole('navigation', { name: 'Zoom level' });
    expect(within(zoom).getByRole('link', { name: 'Day' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(within(zoom).getByRole('link', { name: 'Days' }).getAttribute('href')).toBe(
      `/schedule?from=${W48}&team=${TEAM_DELIVERY.id}`,
    );
    expect(within(zoom).getByRole('link', { name: 'Weeks' }).getAttribute('href')).toBe(
      `/schedule?zoom=week&from=${W48}&team=${TEAM_DELIVERY.id}`,
    );
  });

  it('groups the day by project from the toolbar, keeping it on the way to the days (owner, 2026-12-19)', async () => {
    setToday('2026-11-18');
    await renderRoute(api(), `?date=${TIMELINE_DAY}&team=${TEAM_DELIVERY.id}`);
    const group = await screen.findByRole('navigation', { name: 'Group schedule' });
    expect(
      within(group).getByRole('link', { name: 'By people' }).getAttribute('aria-current'),
    ).toBe('true');
    expect(document.querySelector('[data-rail-switch]')).not.toBeNull();
    expect(within(group).getByRole('link', { name: 'By project' }).getAttribute('href')).toBe(
      `${PATHS.timeline}?date=${TIMELINE_DAY}&team=${TEAM_DELIVERY.id}&view=project`,
    );
    cleanup();
    await renderRoute(api(), `?date=${TIMELINE_DAY}&view=project`);
    await screen.findByRole('table', { name: 'Timeline for Tue 24 Nov 2026 by project' });
    // No day rail by project, so no switch for its colour (owner, 2026-12-19).
    expect(document.querySelector('[data-rail-switch]')).toBeNull();
    const zoom = screen.getByRole('navigation', { name: 'Zoom level' });
    expect(within(zoom).getByRole('link', { name: 'Days' }).getAttribute('href')).toBe(
      `/schedule?from=${W48}&view=project`,
    );
    expect(within(zoom).getByRole('link', { name: 'Day' }).getAttribute('href')).toBe(
      `${PATHS.timeline}?date=${TIMELINE_DAY}&view=project`,
    );
  });

  it('offers no step back at 12 months back (AC-02)', async () => {
    // 12 months before Wed 17 Nov 2027 is Tue 17 Nov 2026, in the week of Mon 16 Nov.
    setToday('2027-11-17');
    await renderRoute(api(on('2026-11-16')), '?date=2026-11-16');
    const prev = await screen.findByRole('button', { name: 'Previous day' });
    expect(prev).toHaveProperty('disabled', true);
    expect(prev.closest('[title]')?.getAttribute('title')).toBe(
      'The timeline goes back up to 12 months',
    );
    expect(screen.getByRole('link', { name: 'Next day' })).toBeTruthy();
  });

  it('offers no step forward at 52 weeks ahead (AC-02)', async () => {
    setToday('2025-11-24');
    await renderRoute(api(on('2026-11-29')), '?date=2026-11-29');
    const next = await screen.findByRole('button', { name: 'Next day' });
    expect(next).toHaveProperty('disabled', true);
    expect(next.closest('[title]')?.getAttribute('title')).toBe(
      'The timeline goes up to 52 weeks ahead',
    );
  });

  it('offers to clear filters that leave nobody', async () => {
    const empty = () => encoded({ date: TIMELINE_DAY, rows: [] });
    await renderRoute(api(empty), `?date=${TIMELINE_DAY}&${filters}`);
    expect(await screen.findByText('No people match these filters.')).toBeTruthy();
    expect(
      screen
        .getAllByRole('link', { name: 'Clear filters' })
        .map((link) => link.getAttribute('href')),
    ).toContain(`${PATHS.timeline}?date=${TIMELINE_DAY}`);
  });

  it('says when nobody is allocated that day', async () => {
    const free = () =>
      encoded({
        date: TIMELINE_DAY,
        rows: timelineFixture().rows.map((row) => ({ ...row, blocks: [], overlaps: [] })),
      });
    await renderRoute(api(free), `?date=${TIMELINE_DAY}`);
    expect(await screen.findByText('No allocations on this day.')).toBeTruthy();
  });
});

// ---------- creating from the timeline (schedule-effort-allocations T18, AC-12) ----------

const EDITOR = ['scheduling:view-whole-board', 'scheduling:edit-allocations'];
const VIEWER = ['scheduling:view-whole-board'];

/** The route under a root that answers `me` with `permissions`, as the app's root loader does. */
async function renderAs(permissions: string[], query: string) {
  const loaded = body(await load(api(), query));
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
        { path: PATHS.timeline.slice(1), Component: TimelineRoute as never, loader: () => loaded },
      ],
    },
  ]);
  render(createElement(Stub, { initialEntries: [`${PATHS.timeline}${query}`] }));
  await screen.findByRole('table');
}

/** jsdom has no layout: every track spans the 00:00–24:00 axis at 100 px an hour from x = 0. */
function stubTracks() {
  const real = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('[data-track], th[data-axis]')) {
      return { left: 0, right: 2400, width: 2400, top: 0, bottom: 28, height: 28 } as DOMRect;
    }
    return real.call(this);
  });
  Element.prototype.setPointerCapture = vi.fn();
}
const xAt = (hour: number, minute = 0) => (hour * 60 + minute) * (100 / 60);

/** The track of a person's summary row. */
/** A row's track under a person, by its label «Sofia Lys · Atlas CRM». */
const rowTrack = (label: string) =>
  screen
    .getByRole('rowheader', { name: label })
    .closest('tr')
    ?.querySelector('[data-track]') as HTMLElement;

function selectOn(track: HTMLElement, from: number, to: number) {
  fireEvent.pointerDown(track, { clientX: from, pointerId: 1, button: 0 });
  fireEvent.pointerMove(track, { clientX: to, pointerId: 1 });
  fireEvent.pointerUp(track, { clientX: to, pointerId: 1 });
}

describe('creating an allocation from a selected time range (AC-12)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('opens «New allocation» with the person, the day, start 13:00 and estimate 3.5 h', async () => {
    setToday('2026-11-18');
    stubTracks();
    await renderAs(EDITOR, `?date=${TIMELINE_DAY}`);
    // On a project row: the summary row is the day's status only (owner, 2026-12-18).
    selectOn(rowTrack('Sofia Lys · Atlas CRM'), xAt(13), xAt(16, 30));
    const form = await screen.findByRole('dialog', { name: 'New allocation' });
    expect(within(form).getByText('Filled from your selection')).toBeTruthy();
    expect(within(form).getByLabelText('Resource').textContent).toContain('Sofia Lys');
    const value = (label: string) => (within(form).getByLabelText(label) as HTMLInputElement).value;
    expect(value('Start date')).toBe(TIMELINE_DAY);
    expect(value('Start time')).toBe('13:00');
    expect(value('Estimate (hours)')).toBe('3.5');
  });

  it('gives a viewer no selection and no «New allocation»', async () => {
    setToday('2026-11-18');
    stubTracks();
    await renderAs(VIEWER, `?date=${TIMELINE_DAY}`);
    expect(screen.queryByRole('button', { name: 'New allocation' })).toBeNull();
    selectOn(rowTrack('Sofia Lys · Atlas CRM'), xAt(13), xAt(16, 30));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-selection]')).toBeNull();
  });
});
