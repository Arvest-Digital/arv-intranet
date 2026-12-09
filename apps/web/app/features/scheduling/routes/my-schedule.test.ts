import type { MyDayView } from '@arv/contracts/scheduling';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeApi, json } from '../../../test/fake-api';
import {
  dayViewFixture,
  myDayViewAnswer,
  myDayViewByPerson,
  mySchedule,
  myScheduleAnswer,
  myTimelineAnswer,
  myTimelineFixture,
} from '../test-data';
import MyScheduleRoute, { loader } from './my-schedule';

const WEB = 'http://web.test';
const args = (extra: { context: unknown; request: Request }) => ({ params: {}, ...extra }) as never;
const body = (result: unknown) =>
  (result as { data?: unknown }).data ?? (result as Record<string, unknown>);

const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const load = (answer: () => Response, query = '', headers: Record<string, string> = {}) => {
  const fake = fakeApi(() => answer());
  const result = loader(
    args({
      context: fake.context,
      request: new Request(`${WEB}/my-schedule${query}`, { headers }),
    }),
  );
  return { fake, result };
};

const notAResource = () =>
  json(
    {
      error: {
        _tag: 'NotFound',
        code: 'scheduling.not_a_resource',
        message: 'You are not set up as a resource yet',
      },
    },
    404,
  );

/** The own day view: Taras's row of the AC-01 fixture (sick leave with work on Fri 20 Nov). */
const myDayView = (): MyDayView => {
  const view = dayViewFixture();
  const row = view.rows[1];
  if (!row) throw new Error('fixture row missing');
  return { from: view.from, to: view.to, days: view.days, weeks: view.weeks, row };
};

const dayViewAnswer = () => json(myDayViewAnswer(myDayView()));

/** The day-view call the loader made: its path and query. */
const dayCall = (fake: ReturnType<typeof fakeApi>) => {
  const call = new URL(fake.requests[0]?.url ?? '');
  return { path: call.pathname, query: Object.fromEntries(call.searchParams) };
};

describe('my schedule loader', () => {
  it('asks for the URL window and returns the own schedule (AC-17)', async () => {
    const { fake, result } = load(
      () => json(myScheduleAnswer(mySchedule())),
      '?from=2026-11-18&weeks=4',
    );
    expect(body(await result)).toMatchObject({
      kind: 'schedule',
      weeks: 4,
      schedule: {
        employee: { fullName: 'Olena Kovalenko' },
        // The own project rows with titles, decoded as the api sends them (AC-15, AC-16).
        projects: [
          { project: { name: 'Atlas CRM' }, allocations: [{ title: 'CRM discovery' }, {}] },
          { project: { name: 'Cobalt billing' } },
        ],
        leave: [{ project: { name: 'Sick leave' } }],
      },
    });
    const call = new URL(fake.requests[0]?.url ?? '');
    expect(call.pathname).toBe('/scheduling/my-schedule');
    expect(Object.fromEntries(call.searchParams)).toEqual({ from: '2026-11-16', weeks: '4' });
  });

  it('keeps opening on 12 weeks without a zoom, unlike the board (schedule-daily-view T35, S-1)', async () => {
    const { fake, result } = load(() => json(myScheduleAnswer(mySchedule())));
    expect(body(await result)).toMatchObject({ kind: 'schedule', weeks: 12 });
    const call = new URL(fake.requests[0]?.url ?? '');
    expect(call.pathname).toBe('/scheduling/my-schedule');
    expect(Object.fromEntries(call.searchParams)).toEqual({ weeks: '12' });
    // A weeks count outside 1–12 still falls back to 12.
    const wide = load(() => json(myScheduleAnswer(mySchedule())), '?weeks=13');
    await wide.result;
    expect(new URL(wide.fake.requests[0]?.url ?? '').searchParams.get('weeks')).toBe('12');
  });

  it('tells a login with no employee record it is not set up (AC-18)', async () => {
    const { result } = load(notAResource);
    expect(body(await result)).toEqual({ kind: 'not-set-up' });
  });
});

describe('my schedule loader, day zoom (schedule-daily-view AC-12)', () => {
  it('reads the own day view for the URL window and returns it read only', async () => {
    const { fake, result } = load(dayViewAnswer, '?zoom=day&from=2026-11-18&weeks=2', {
      'user-agent': DESKTOP_UA,
    });
    expect(body(await result)).toMatchObject({
      kind: 'days',
      weeks: 2,
      params: { from: '2026-11-16', weeks: 2 },
      view: { from: '2026-11-16', row: { employee: { fullName: 'Taras Melnyk' } } },
    });
    expect(dayCall(fake)).toEqual({
      path: '/scheduling/my-schedule/day-view',
      query: { from: '2026-11-16', weeks: '2' },
    });
    expect(fake.requests).toHaveLength(1);
  });

  it('opens on two weeks by default on a desktop', async () => {
    const { fake, result } = load(dayViewAnswer, '?zoom=day', { 'user-agent': DESKTOP_UA });
    expect(body(await result)).toMatchObject({ kind: 'days', weeks: 2, params: { weeks: null } });
    expect(dayCall(fake).query).toEqual({ weeks: '2' });
  });

  it('opens on one week by default on a phone (390 px), told by the user agent', async () => {
    const { fake, result } = load(dayViewAnswer, '?zoom=day', { 'user-agent': IPHONE_UA });
    expect(body(await result)).toMatchObject({ kind: 'days', weeks: 1, params: { weeks: null } });
    expect(dayCall(fake).query).toEqual({ weeks: '1' });
  });

  it('trusts the Sec-CH-UA-Mobile client hint over the user agent', async () => {
    const phone = load(dayViewAnswer, '?zoom=day', {
      'sec-ch-ua-mobile': '?1',
      'user-agent': DESKTOP_UA,
    });
    await phone.result;
    expect(dayCall(phone.fake).query.weeks).toBe('1');

    const desktop = load(dayViewAnswer, '?zoom=day', {
      'sec-ch-ua-mobile': '?0',
      'user-agent': IPHONE_UA,
    });
    await desktop.result;
    expect(dayCall(desktop.fake).query.weeks).toBe('2');
  });

  it('keeps a weeks count from the URL on a phone (1 to 4 weeks)', async () => {
    for (const weeks of [1, 2, 3, 4]) {
      const { fake, result } = load(dayViewAnswer, `?zoom=day&weeks=${weeks}`, {
        'user-agent': IPHONE_UA,
      });
      expect(body(await result)).toMatchObject({ kind: 'days', weeks, params: { weeks } });
      expect(dayCall(fake).query.weeks).toBe(String(weeks));
    }
  });

  it('falls back to the default for a weeks value that is not a number', async () => {
    const { fake, result } = load(dayViewAnswer, '?zoom=day&weeks=abc&from=not-a-date', {
      'user-agent': DESKTOP_UA,
    });
    await result;
    expect(dayCall(fake).query).toEqual({ weeks: '2' });
  });

  it('passes a window longer than four weeks to the api and shows its refusal', async () => {
    const { fake, result } = load(
      () =>
        json(
          {
            error: {
              _tag: 'ValidationError',
              code: 'scheduling.window_out_of_range',
              message:
                'The day view shows one to four weeks within 12 months back and 52 weeks ahead',
            },
          },
          400,
        ),
      '?zoom=day&weeks=6',
    );
    expect(body(await result)).toEqual({
      kind: 'out-of-range',
      message: 'The day view shows one to four weeks within 12 months back and 52 weeks ahead',
    });
    expect(dayCall(fake).query).toEqual({ weeks: '6' });
  });

  it('tells a login with no employee record it has no schedule (AC-04)', async () => {
    const { fake, result } = load(notAResource, '?zoom=day');
    expect(body(await result)).toEqual({ kind: 'not-set-up' });
    expect(dayCall(fake).path).toBe('/scheduling/my-schedule/day-view');
  });
});

describe('my schedule loader, own timeline (schedule-daily-view AC-30, flow 10)', () => {
  const timelineAnswer = () => json(myTimelineAnswer(myTimelineFixture('taras')));

  it('reads the own timeline for the day in the URL and returns it read only', async () => {
    const { fake, result } = load(timelineAnswer, '?zoom=timeline&date=2026-11-24');
    expect(body(await result)).toMatchObject({
      kind: 'timeline',
      timeline: {
        date: '2026-11-24',
        row: {
          employee: { fullName: 'Taras Melnyk' },
          // Person rows as the api sends them (T20); the own leave keeps its type (AC-30).
          projects: [{ project: { name: 'Cobalt billing' } }],
          leave: [{ project: { name: 'Sick leave' } }],
        },
      },
    });
    expect(dayCall(fake)).toEqual({
      path: '/scheduling/my-schedule/timeline',
      query: { date: '2026-11-24' },
    });
    expect(fake.requests).toHaveLength(1);
  });

  it('opens on today without a date, or with one that cannot be right', async () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const query of ['?zoom=timeline', '?zoom=timeline&date=2026-02-30']) {
      const { fake, result } = load(timelineAnswer, query);
      await result;
      expect(dayCall(fake).query).toEqual({ date: today });
    }
  });

  it('explains a day outside the limits with the api’s message (AC-03)', async () => {
    const message = 'The timeline shows a day within 12 months back and 52 weeks ahead';
    const { result } = load(
      () =>
        json(
          { error: { _tag: 'ValidationError', code: 'scheduling.window_out_of_range', message } },
          400,
        ),
      '?zoom=timeline&date=2028-11-24',
    );
    expect(body(await result)).toEqual({ kind: 'timeline-out-of-range', message });
  });

  it('tells a login with no employee record it has no schedule (AC-04)', async () => {
    const { fake, result } = load(notAResource, '?zoom=timeline&date=2026-11-24');
    expect(body(await result)).toEqual({ kind: 'not-set-up' });
    expect(dayCall(fake).path).toBe('/scheduling/my-schedule/timeline');
  });
});

describe('my schedule links near the 52-weeks-ahead limit (AC-03)', () => {
  afterEach(cleanup);

  // Today is Wednesday 18 Nov 2026: the last window of n weeks starts 52 − n + 1 weeks after 16 Nov.
  const today = '2026-11-18';
  const render_ = (loaderData: unknown, query: string) => {
    const Stub = createRoutesStub([
      { path: '/my-schedule', Component: MyScheduleRoute as never, loader: () => loaderData },
    ]);
    render(createElement(Stub, { initialEntries: [`/my-schedule${query}`] }));
  };
  const hrefs = async (name: string) =>
    within(await screen.findByRole('navigation', { name }))
      .getAllByRole('link')
      .map((a) => [a.textContent, a.getAttribute('href')]);

  it('moves the first week back so every zoom and size link stays inside the limit', async () => {
    // A two-week day window starting 8 Nov 2027, the last one that fits.
    const view = { ...myDayViewByPerson(myDayView()), from: '2027-11-08', to: '2027-11-21' };
    render_(
      { kind: 'days', params: { from: '2027-11-08', weeks: 2 }, weeks: 2, today, view },
      '?zoom=day&from=2027-11-08&weeks=2',
    );

    expect(await hrefs('Zoom level')).toEqual([
      // Twelve weeks must start by 30 Aug 2027.
      ['Weeks', '/my-schedule?from=2027-08-30'],
      ['Days', '/my-schedule?zoom=day&from=2027-11-08'],
      // The own timeline opens on the window's first day when today is not in it (AC-30).
      ['Day', '/schedule/mine?zoom=timeline&date=2027-11-08'],
    ]);
    expect(await hrefs('Zoom: number of week columns')).toEqual([
      ['1 week', '/my-schedule?zoom=day&from=2027-11-08&weeks=1'],
      ['2 weeks', '/my-schedule?zoom=day&from=2027-11-08&weeks=2'],
      ['3 weeks', '/my-schedule?zoom=day&from=2027-11-01&weeks=3'],
      ['4 weeks', '/my-schedule?zoom=day&from=2027-10-25&weeks=4'],
    ]);
  });

  it('opens the day zoom from a late one-week window at the last two-week window', async () => {
    const schedule = { ...mySchedule(), from: '2027-11-15', to: '2027-11-21' };
    render_({ kind: 'schedule', weeks: 1, today, schedule }, '?from=2027-11-15&weeks=1');

    expect(await hrefs('Zoom level')).toEqual([
      ['Weeks', '/my-schedule?from=2027-08-30'],
      ['Days', '/my-schedule?zoom=day&from=2027-11-08'],
      ['Day', '/schedule/mine?zoom=timeline&date=2027-11-15'],
    ]);
  });
});
