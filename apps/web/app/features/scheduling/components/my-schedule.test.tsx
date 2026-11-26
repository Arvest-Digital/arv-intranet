import type { MyDayView } from '@arv/contracts/scheduling';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { addDays } from '../board';
import MyScheduleRoute from '../routes/my-schedule';
import { dayCell, dayViewFixture, W47 } from '../test-data';
import { MyDayCards, MyDayGrid } from './my-schedule';

afterEach(cleanup);

const TODAY = '2026-11-18';

/**
 * The own day view over `weeks` weeks from W47: Taras's row of the AC-01 fixture (Cobalt billing
 * 4h/day Mon 16 – Fri 20, sick leave on Fri 20 with that work on it: overbooked), free after W48.
 */
function myDayView(weeks: 1 | 2 | 3 | 4 = 2): MyDayView {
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
  return {
    from: W47,
    to: days[days.length - 1] ?? W47,
    days,
    weeks: Array.from({ length: weeks }, (_, i) => addDays(W47, i * 7)),
    row: { ...taras, days: cells, weeks: taras.weeks.slice(0, weeks) },
  };
}

function renderAt(element: React.ReactNode) {
  const Stub = createRoutesStub([{ path: '/schedule/mine', Component: () => element }]);
  render(<Stub initialEntries={['/schedule/mine']} />);
}

const day = (name: string) => screen.getByRole('cell', { name: new RegExp(`^${name}:`) });

/** Nothing to act on: no buttons, links or form fields (AC-12, read only). */
function expectReadOnly(element: HTMLElement) {
  expect(within(element).queryAllByRole('button')).toEqual([]);
  expect(within(element).queryAllByRole('link')).toEqual([]);
  expect(within(element).queryAllByRole('textbox')).toEqual([]);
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
    expect(
      within(table).getByTitle('Cobalt billing, 4h/day, Mon 16 Nov – Fri 20 Nov'),
    ).toBeTruthy();
  });

  it('offers no edit affordance: bars are plain blocks, not buttons', () => {
    renderAt(<MyDayGrid view={myDayView()} today={TODAY} />);
    expectReadOnly(screen.getByRole('table'));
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

    expect(within(list).getByRole('listitem', { name: /^Wed 18 Nov:/ }).textContent).toContain(
      'Today',
    );
    expect(within(list).getByRole('listitem', { name: /^Sat 21 Nov:/ }).textContent).toContain(
      'Non-working',
    );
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

  it('tells a user who is not a resource they have no schedule (AC-04)', () => {
    page({ kind: 'not-set-up' });
    screen.getByText(/You’re not set up as a resource yet/);
    expect(screen.queryByRole('table')).toBeNull();
  });
});
