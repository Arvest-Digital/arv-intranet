import type { MyDayView, MyDayViewByPerson } from '@arv/contracts/scheduling';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { addDays } from '../board';
import MyScheduleRoute from '../routes/my-schedule';
import {
  dayCell,
  dayViewFixture,
  myDayViewByPerson,
  mySchedule,
  myTimelineByPerson,
  W47,
} from '../test-data';
import { MyAllocations, MyDayCards, MyDayGrid, MyWeekCards, MyWeekStrip } from './my-schedule';

afterEach(cleanup);

const TODAY = '2026-11-18';

/**
 * The own day view over `weeks` weeks from W47: Taras's row of the AC-01 fixture (Cobalt billing
 * 4h/day Mon 16 – Fri 20, sick leave on Fri 20 with that work on it: overbooked), free after W48.
 */
function myDayView(weeks: 1 | 2 | 3 | 4 = 2): MyDayViewByPerson {
  const fixture = dayViewFixture();
  const taras = fixture.rows[1];
  if (!taras) throw new Error('fixture row missing');
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(W47, i));
  const cells = days.map((date, i) => {
    const known = taras.days[i];
    if (known) return known;
    const weekend = i % 7 >= 5;
    return dayCell(date, weekend ? 'non-working' : 'free', 0, weekend ? 0 : 8);
  });
  const view: MyDayView = {
    from: W47,
    to: days[days.length - 1] ?? W47,
    days,
    weeks: Array.from({ length: weeks }, (_, i) => addDays(W47, i * 7)),
    row: { ...taras, days: cells, weeks: taras.weeks.slice(0, weeks) },
  };
  // As the api sends it: a Cobalt billing project row, titled «Billing API» (AC-16), and leave.
  const byPerson = myDayViewByPerson(view);
  return {
    ...byPerson,
    row: {
      ...byPerson.row,
      projects: byPerson.row.projects.map((row) => ({
        ...row,
        allocations: [{ ...row.allocations[0], title: 'Billing API' }, ...row.allocations.slice(1)],
      })),
    },
  };
}

function renderAt(element: React.ReactNode) {
  const Stub = createRoutesStub([{ path: '/schedule/mine', Component: () => element }]);
  render(<Stub initialEntries={['/schedule/mine']} />);
}

const day = (name: string) => screen.getByRole('cell', { name: new RegExp(`^${name}:`) });

/**
 * Nothing to act on: no buttons or form fields (AC-12, read only); the only links open a day of
 * the own timeline (AC-30).
 */
function expectReadOnly(element: HTMLElement) {
  expect(within(element).queryAllByRole('button')).toEqual([]);
  expect(within(element).queryAllByRole('textbox')).toEqual([]);
  for (const link of within(element).queryAllByRole('link')) {
    expect(link.getAttribute('href')).toMatch(/^\/schedule\/mine\?zoom=timeline&date=/);
  }
}

/** The own day view with a time overlap on Tue 17 Nov (AC-25). */
function withOverlap(view: MyDayViewByPerson): MyDayViewByPerson {
  return {
    ...view,
    row: {
      ...view.row,
      days: view.row.days.map((cell) =>
        cell.date === '2026-11-17' ? { ...cell, timeOverlap: true } : cell,
      ),
    },
  };
}

/** Previous, today, next and the date sit in one group that never wraps apart (390 px). */
function expectStepsTogether(date: string) {
  const prev = screen.getByRole('link', { name: 'Previous day' });
  const group = prev.closest('[data-day-steps]') as HTMLElement;
  expect(group.className).not.toContain('flex-wrap');
  expect(within(group).getByRole('link', { name: 'Today' })).toBeTruthy();
  expect(within(group).getByRole('link', { name: 'Next day' })).toBeTruthy();
  expect(within(group).getByText(date)).toBeTruthy();
}

describe('own day grid, desktop (AC-12)', () => {
  it('shows the own days against daily capacity, the overbooked day and the own leave type', () => {
    renderAt(<MyDayGrid view={myDayView()} today={TODAY} />);
    const table = screen.getByRole('table', { name: 'My schedule, one column per day' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(1 + 14);

    expect(day('Taras Melnyk, Mon 16 Nov').textContent).toContain('4/8');
    const over = day('Taras Melnyk, Fri 20 Nov');
    expect(over.querySelector('[data-state]')?.getAttribute('data-state')).toBe('overbooked');
    expect(over.textContent).toContain('Overbooked');
    expect(over.textContent).toContain('Away · 4h');
    expect(over.textContent).toContain('+4h over');

    // The own leave is named with its type, never «Away» alone.
    const leave = within(table).getByTitle('Sick leave, Fri 20 Nov');
    expect(leave.textContent).toContain('Sick leave');
  });

  it('draws the project rows and the leave row under the day figures (AC-15, D-15)', () => {
    renderAt(<MyDayGrid view={myDayView()} today={TODAY} />);
    const table = screen.getByRole('table', { name: 'My schedule, one column per day' });
    const headers = within(table)
      .getAllByRole('rowheader')
      .map((th) => th.textContent);
    expect(headers).toEqual([expect.stringContaining('Taras Melnyk'), 'Cobalt billing', 'Leave']);

    // The bar carries its title (AC-16), project, start, end and estimate, across Mon–Fri.
    const bar = within(table).getByRole('img', {
      name: 'Billing API, Cobalt billing, Mon 16 Nov 09:00 – Fri 20 Nov 13:00, 20h estimate',
    });
    expect(bar.textContent).toBe('Billing API20h');
    const project = within(table).getByRole('rowheader', { name: 'Cobalt billing' });
    expect(bar.closest('tr')).toBe(project.closest('tr'));
    expect(bar.closest('td')?.getAttribute('colspan')).toBe('5');

    const leaveRow = within(table).getByRole('rowheader', { name: 'Leave' }).closest('tr');
    expect(
      within(leaveRow as HTMLElement).getByRole('img', { name: 'Sick leave, Fri 20 Nov' }),
    ).toBeTruthy();
  });

  it('keeps two projects on two rows, each bar on its own project row (AC-15)', () => {
    const view = myDayView(1);
    const [cobalt] = view.row.projects;
    if (!cobalt) throw new Error('fixture row missing');
    const atlas = {
      project: { id: '01933b8e-0000-7000-8000-000000000501', name: 'Atlas CRM', type: 'client' },
      allocations: [
        {
          ...cobalt.allocations[0],
          id: '01933b8e-0000-7000-8000-000000009999',
          project: {
            id: '01933b8e-0000-7000-8000-000000000501',
            name: 'Atlas CRM',
            type: 'client',
          },
          title: 'Discovery',
        },
      ],
    } as const;
    renderAt(
      <MyDayGrid
        view={{ ...view, row: { ...view.row, projects: [atlas, cobalt] } }}
        today={TODAY}
      />,
    );
    const rowOf = (name: string) =>
      screen.getByRole('rowheader', { name }).closest('tr') as HTMLElement;
    expect(within(rowOf('Atlas CRM')).getByRole('img', { name: /^Discovery, Atlas CRM/ }));
    expect(within(rowOf('Cobalt billing')).getByRole('img', { name: /^Billing API, Cobalt/ }));
    expect(within(rowOf('Atlas CRM')).queryByRole('img', { name: /Cobalt/ })).toBeNull();
  });

  it('offers no edit affordance: bars are plain blocks, not buttons', () => {
    renderAt(<MyDayGrid view={myDayView()} today={TODAY} />);
    expectReadOnly(screen.getByRole('table'));
  });

  it('opens a day of the own timeline from its header (AC-30)', () => {
    renderAt(<MyDayGrid view={myDayView()} today={TODAY} />);
    const header = screen.getByRole('link', { name: 'Tue 17 Nov, open the timeline' });
    expect(header.getAttribute('href')).toBe('/schedule/mine?zoom=timeline&date=2026-11-17');
  });

  it('marks a day with a time overlap «Booked twice» (AC-25)', () => {
    renderAt(<MyDayGrid view={withOverlap(myDayView())} today={TODAY} />);
    const twice = day('Taras Melnyk, Tue 17 Nov');
    expect(twice.getAttribute('aria-label')).toContain('booked twice');
    const mark = twice.querySelector('[data-mark="booked-twice"]');
    expect(mark?.textContent).toBe('Booked twice');
    expect(mark?.querySelector('svg.lucide')).not.toBeNull();
    expect(day('Taras Melnyk, Mon 16 Nov').querySelector('[data-mark="booked-twice"]')).toBeNull();
  });

  it.each([1, 2, 3, 4] as const)('draws a %i-week window day by day', (weeks) => {
    renderAt(<MyDayGrid view={myDayView(weeks)} today={TODAY} />);
    expect(screen.getAllByRole('columnheader')).toHaveLength(1 + weeks * 7);
  });
});

describe('own day cards, phone (AC-12, sad §8)', () => {
  it('lists one week as one card per day, with the overbooked day and the own leave type', () => {
    renderAt(<MyDayCards view={myDayView(1)} today={TODAY} />);
    const list = screen.getByRole('list', { name: 'My days, Monday to Sunday' });
    const cards = within(list).getAllByRole('listitem', { name: /^\w{3} \d+ Nov:/ });
    expect(cards).toHaveLength(7);

    const friday = within(list).getByRole('listitem', { name: /^Fri 20 Nov:/ });
    expect(friday.getAttribute('data-state')).toBe('overbooked');
    expect(friday.textContent).toContain('Overbooked');
    expect(friday.textContent).toContain('+4h over');
    expect(friday.textContent).toContain('Away · Sick leave');
    expect(friday.getAttribute('aria-label')).toContain('Sick leave');

    const monday = within(list).getByRole('listitem', { name: /^Mon 16 Nov:/ });
    expect(monday.textContent).toContain('4/8');
    expect(monday.textContent).toContain('Past');
    const allocations = within(monday).getByRole('list', { name: 'Allocations this day' });
    expect(allocations.textContent).toContain('Cobalt billing');
    expect(allocations.textContent).toContain('4h');
    // Grouped by project (D-15), each piece with its time and title (AC-16).
    const cobalt = within(allocations).getByRole('listitem', { name: 'Cobalt billing' });
    const piece = within(cobalt).getByRole('list', { name: 'Cobalt billing allocations' });
    expect(piece.textContent).toContain('09:00–13:00');
    expect(piece.textContent).toContain('Billing API');

    expect(within(list).getByRole('listitem', { name: /^Wed 18 Nov:/ }).textContent).toContain(
      'Today',
    );
    expect(within(list).getByRole('listitem', { name: /^Sat 21 Nov:/ }).textContent).toContain(
      'Non-working',
    );
  });

  it('marks a day with a time overlap «Booked twice» and opens a day’s timeline (AC-25, AC-30)', () => {
    renderAt(<MyDayCards view={withOverlap(myDayView(1))} today={TODAY} />);
    const tuesday = screen.getByRole('listitem', { name: /^Tue 17 Nov:/ });
    expect(tuesday.getAttribute('aria-label')).toContain('booked twice');
    const mark = tuesday.querySelector('[data-mark="booked-twice"]');
    expect(mark?.textContent).toBe('Booked twice');
    expect(mark?.querySelector('svg.lucide')).not.toBeNull();
    expect(
      within(tuesday)
        .getByRole('link', { name: 'Tue 17 Nov, open the timeline' })
        .getAttribute('href'),
    ).toBe('/schedule/mine?zoom=timeline&date=2026-11-17');
  });

  it('is read only', () => {
    renderAt(<MyDayCards view={myDayView(1)} today={TODAY} />);
    expectReadOnly(screen.getByRole('region', { name: 'My days' }));
    screen.getByText('Your schedule is read-only. Ask a planner to change an allocation.');
  });
});

describe('my schedule page, day zoom', () => {
  type PageProps = React.ComponentProps<typeof MyScheduleRoute>;
  const page = (loaderData: unknown) => {
    const props = { loaderData, params: {}, matches: [] } as unknown as PageProps;
    renderAt(<MyScheduleRoute {...props} />);
  };

  it('shows the zoom, the window steps and the 1–4 week picker, and no edit control', () => {
    page({
      kind: 'days',
      params: { from: null, weeks: null },
      weeks: 2,
      today: TODAY,
      view: myDayView(2),
    });
    const zoom = screen.getByRole('navigation', { name: 'Zoom level' });
    expect(within(zoom).getByRole('link', { name: 'Days' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(within(zoom).getByRole('link', { name: 'Weeks' }).getAttribute('href')).toBe(
      '/schedule/mine',
    );

    const picker = screen.getByRole('navigation', { name: 'Zoom: number of week columns' });
    const sizes = within(picker).getAllByRole('link');
    expect(sizes.map((l) => l.textContent)).toEqual(['1 week', '2 weeks', '3 weeks', '4 weeks']);
    expect(sizes.map((l) => l.getAttribute('aria-current'))).toEqual([null, 'true', null, null]);
    expect(sizes[3]?.getAttribute('href')).toBe('/schedule/mine?zoom=day&weeks=4');

    // The default size stays out of the URL, so a phone keeps its one-week default.
    expect(screen.getByRole('link', { name: 'Next week' }).getAttribute('href')).toBe(
      '/schedule/mine?zoom=day&from=2026-11-23',
    );

    screen.getByRole('table', { name: 'My schedule, one column per day' });
    screen.getByRole('list', { name: 'My days, in date order' });
    for (const name of [/edit/i, /remove/i, /new allocation/i, /book leave/i]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('offers the own timeline from the zoom, on today when the window shows it (AC-30)', () => {
    page({
      kind: 'days',
      params: { from: null, weeks: null },
      weeks: 2,
      today: TODAY,
      view: myDayView(2),
    });
    const zoom = screen.getByRole('navigation', { name: 'Zoom level' });
    expect(within(zoom).getByRole('link', { name: 'Day' }).getAttribute('href')).toBe(
      `/schedule/mine?zoom=timeline&date=${TODAY}`,
    );
  });

  it('tells a user who is not a resource they have no schedule (AC-04)', () => {
    page({ kind: 'not-set-up' });
    screen.getByText(/You’re not set up as a resource yet/);
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('my schedule page, own timeline (AC-30)', () => {
  type PageProps = React.ComponentProps<typeof MyScheduleRoute>;
  const page = (loaderData: unknown) => {
    const props = { loaderData, params: {}, matches: [] } as unknown as PageProps;
    renderAt(<MyScheduleRoute {...props} />);
  };
  const timeline = (who: 'iryna' | 'taras' = 'iryna') =>
    page({ kind: 'timeline', today: '2026-11-20', timeline: myTimelineByPerson(who) });

  it('shows the day on the time axis on a desktop: working hours, timed blocks, overlap', () => {
    timeline();
    const desktop = screen.getByRole('table', { name: 'My timeline for Tue 24 Nov 2026' });
    expect(desktop.closest('.max-sm\\:hidden')).not.toBeNull();
    // The summary row; the project and leave rows follow it (schedule-effort-allocations D-15).
    const row = within(desktop).getByRole('rowheader', { name: /^Iryna Bondar(?! ·)/ });
    expect(row.textContent).toContain('09:00–17:00');
    expect(
      within(desktop).getByRole('button', { name: /^Atlas CRM, 4h, 09:00–13:00, booked twice/ }),
    ).toBeTruthy();
    expect(desktop.querySelector('[data-mark="booked-twice"]')?.textContent).toContain(
      'Booked twice 11:00–12:00',
    );
    // The legend says what each mark means.
    expect(screen.getAllByText('Outside working hours').length).toBeGreaterThan(0);
  });

  it('shows the own leave type and the work on it overbooked', () => {
    timeline('taras');
    const desktop = screen.getByRole('table', { name: 'My timeline for Tue 24 Nov 2026' });
    expect(
      within(desktop).getByRole('button', { name: /^Sick leave, 8h, 09:00–17:00/ }),
    ).toBeTruthy();
    expect(
      within(desktop).getByRole('button', { name: /^Cobalt billing, 2h, 10:00–12:00, overbooked/ }),
    ).toBeTruthy();
  });

  it('lays the day out as a vertical list by project on a phone (390 px)', () => {
    timeline();
    const phone = screen.getByRole('list', { name: 'Tue 24 Nov 2026, by project' });
    // Only the phone layout shows below the `sm` breakpoint; the axis hides there.
    expect(phone.closest('.sm\\:hidden')).not.toBeNull();
    expect(phone.closest('.max-sm\\:hidden')).toBeNull();
    expect(
      within(phone)
        .getByRole('list', { name: 'Atlas CRM, by time of day' })
        .querySelector('li')
        ?.getAttribute('aria-label'),
    ).toBe('09:00–13:00: Atlas CRM, 4h');
  });

  it('steps one day at a time and switches zoom, with no edit control', () => {
    timeline();
    expect(screen.getByRole('link', { name: 'Previous day' }).getAttribute('href')).toBe(
      '/schedule/mine?zoom=timeline&date=2026-11-23',
    );
    expect(screen.getByRole('link', { name: 'Next day' }).getAttribute('href')).toBe(
      '/schedule/mine?zoom=timeline&date=2026-11-25',
    );
    expect(screen.getByRole('link', { name: 'Today' }).getAttribute('href')).toBe(
      '/schedule/mine?zoom=timeline',
    );
    expectStepsTogether('Tue 24 Nov 2026');
    const zoom = screen.getByRole('navigation', { name: 'Zoom level' });
    expect(within(zoom).getByRole('link', { name: 'Day' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(within(zoom).getByRole('link', { name: 'Days' }).getAttribute('href')).toBe(
      '/schedule/mine?zoom=day&from=2026-11-23',
    );
    expect(within(zoom).getByRole('link', { name: 'Weeks' }).getAttribute('href')).toBe(
      '/schedule/mine?from=2026-11-23',
    );
    for (const name of [/edit/i, /remove/i, /new allocation/i, /book leave/i, /move/i]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    screen.getAllByText('Your schedule is read-only. Ask a planner to change an allocation.');
  });

  it('explains a day outside the limits, as the day view does (AC-03)', () => {
    page({ kind: 'timeline-out-of-range', message: 'The schedule shows up to 52 weeks ahead' });
    screen.getByText('The schedule shows up to 52 weeks ahead');
    expect(screen.getByRole('link', { name: 'Open today’s timeline' }).getAttribute('href')).toBe(
      '/schedule/mine?zoom=timeline',
    );
    expect(screen.getByRole('link', { name: 'Back to the day view' }).getAttribute('href')).toBe(
      '/schedule/mine?zoom=day',
    );
  });
});

describe('own weeks, desktop: project rows with titles (AC-15, AC-16)', () => {
  it('draws the load row, a row per project with its titled bars, and the leave row', () => {
    renderAt(<MyWeekStrip schedule={mySchedule()} currentMonday={W47} />);
    const table = screen.getByRole('table', { name: 'My schedule, one column per week' });
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((th) => th.textContent),
    ).toEqual([expect.stringContaining('Olena Kovalenko'), 'Atlas CRM', 'Cobalt billing', 'Leave']);

    const rowOf = (name: string) =>
      within(table).getByRole('rowheader', { name }).closest('tr') as HTMLElement;
    const atlas = rowOf('Atlas CRM');
    const discovery = within(atlas).getByRole('img', {
      name: 'CRM discovery, Atlas CRM, Mon 16 Nov 09:00 – Wed 18 Nov 17:00, 24h estimate',
    });
    expect(discovery.textContent).toBe('CRM discovery24h');
    // An untitled bar shows its project (AC-16: the title is optional).
    expect(
      within(atlas).getByRole('img', {
        name: 'Atlas CRM, Mon 23 Nov 09:00 – Tue 24 Nov 17:00, 16h estimate',
      }),
    ).toBeTruthy();
    expect(
      within(rowOf('Cobalt billing')).getByRole('img', { name: /^Invoice export, Cobalt billing/ }),
    ).toBeTruthy();
    expect(
      within(rowOf('Leave')).getByRole('img', { name: 'Sick leave, Wed 25 Nov – Thu 26 Nov' }),
    ).toBeTruthy();
    expectReadOnly(table);
  });

  it('makes the scrolling region a tab stop, since nothing inside takes the focus (WCAG 2.1.1)', () => {
    renderAt(<MyWeekStrip schedule={mySchedule()} currentMonday={W47} />);
    expect(screen.getByRole('region', { name: 'My weeks' }).getAttribute('tabindex')).toBe('0');
  });
});

describe('own weeks, phone (390 px): grouped by project (AC-15, AC-16)', () => {
  it('lists each week’s work under its project, each bar by title', () => {
    renderAt(<MyWeekCards schedule={mySchedule()} currentMonday={W47} />);
    const [w47, w48] = within(screen.getByRole('list', { name: 'My weeks, current week first' }))
      .getAllByRole('listitem')
      .filter((li) => li.parentElement?.tagName === 'OL');
    if (!w47 || !w48) throw new Error('two week cards expected');

    const w47Groups = within(w47).getByRole('list', { name: 'Allocations this week' });
    const projects = within(w47Groups)
      .getAllByRole('listitem')
      .filter((li) => li.hasAttribute('data-project'))
      .map((li) => li.getAttribute('aria-label'));
    expect(projects).toEqual(['Atlas CRM', 'Cobalt billing']);
    const atlas = within(w47Groups).getByRole('list', { name: 'Atlas CRM allocations' });
    expect(atlas.textContent).toContain('CRM discovery');
    expect(atlas.textContent).toContain('24h');
    expect(
      within(w47Groups).getByRole('list', { name: 'Cobalt billing allocations' }).textContent,
    ).toContain('Invoice export');

    // W48: only Atlas (untitled, named by its dates) and the own leave by its type.
    const w48Atlas = within(w48).getByRole('list', { name: 'Atlas CRM allocations' });
    expect(w48Atlas.textContent).toContain('23 Nov – 24 Nov');
    expect(within(w48).queryByRole('list', { name: 'Cobalt billing allocations' })).toBeNull();
    expect(w48.textContent).toContain('Away · 2d · Sick leave');
    expectReadOnly(screen.getByRole('list', { name: 'My weeks, current week first' }));
  });
});

describe('my allocations table (AC-15, AC-16)', () => {
  it('groups the allocations by project, each with title, start, end and estimate', () => {
    renderAt(<MyAllocations schedule={mySchedule()} />);
    const table = screen.getByRole('table', { name: 'My allocations by project' });
    const groups = within(table)
      .getAllByRole('rowheader')
      .map((th) => th.textContent);
    expect(groups).toEqual([
      expect.stringContaining('Atlas CRM'),
      expect.stringContaining('Cobalt billing'),
      'Leave',
    ]);
    const discovery = within(table).getByRole('row', { name: /CRM discovery/ });
    expect(
      within(discovery)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['CRM discovery', 'Mon 16 Nov 09:00', 'Wed 18 Nov 17:00', '24h', '24h']);
    expect(within(table).getByRole('row', { name: /No title/ }).textContent).toContain('16h');
    const sick = within(table).getByRole('row', { name: /Sick leave/ });
    expect(sick.textContent).toContain('Wed 25 Nov');
    expect(sick.textContent).toContain('Full working days');
    expectReadOnly(table);
  });
});

describe('own schedule without leave (schedule-daily-view T35, S-4)', () => {
  const rowHeaders = (name: string) =>
    within(screen.getByRole('table', { name }))
      .getAllByRole('rowheader')
      .map((th) => th.textContent);

  it('draws no leave row on the own days when there is no leave in the window', () => {
    const view = myDayView();
    renderAt(<MyDayGrid view={{ ...view, row: { ...view.row, leave: [] } }} today={TODAY} />);
    expect(rowHeaders('My schedule, one column per day')).toEqual([
      expect.stringContaining('Taras Melnyk'),
      'Cobalt billing',
    ]);
  });

  it('draws no leave row on the own weeks when there is no leave in the window', () => {
    renderAt(<MyWeekStrip schedule={{ ...mySchedule(), leave: [] }} currentMonday={W47} />);
    expect(rowHeaders('My schedule, one column per week')).toEqual([
      expect.stringContaining('Olena Kovalenko'),
      'Atlas CRM',
      'Cobalt billing',
    ]);
  });
});
