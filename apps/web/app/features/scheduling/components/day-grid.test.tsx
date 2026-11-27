import { cleanup, render, screen, within } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { STATE_LABEL, type StateKind } from '../board';
import { dayCellView } from '../day-view';
import { DAYS, dayCell, dayViewFixture } from '../test-data';
import { BoardLegend } from './board-legend';
import { DayCellContent } from './day-cell';
import { PeopleDayGrid, ProjectDayGrid } from './day-grid';

afterEach(cleanup);

const TODAY = '2026-11-16';

function renderAt(element: React.ReactNode) {
  const Stub = createRoutesStub([{ path: '/schedule', Component: () => element }]);
  render(<Stub initialEntries={['/schedule']} />);
}

const day = (name: string) => screen.getByRole('cell', { name: new RegExp(`^${name}:`) });

/** Every state element carries its text label and a lucide icon (sad §8). */
function expectLabelAndIcon(element: Element) {
  const kind = element.getAttribute('data-state') as StateKind;
  expect(STATE_LABEL[kind]).toBeTruthy();
  expect(element.textContent).toContain(STATE_LABEL[kind]);
  expect(element.querySelector('svg.lucide')).not.toBeNull();
}

describe('day view by people (AC-01)', () => {
  it('shows each day against daily capacity, away, non-working and the work-on-leave day', () => {
    renderAt(<PeopleDayGrid data={dayViewFixture()} today={TODAY} />);
    screen.getByRole('table', { name: 'Team schedule, one column per day' });
    expect(screen.getAllByRole('columnheader')).toHaveLength(1 + DAYS.length);

    const working = day('Olena Kovalenko, Mon 16 Nov');
    expect(working.textContent).toContain('4/8');
    expect(working.textContent).toContain('Partly booked');

    const leave = day('Olena Kovalenko, Thu 26 Nov');
    expect(leave.querySelector('[data-state]')?.getAttribute('data-state')).toBe('away');
    expect(leave.textContent).toContain('Away');
    expect(leave.textContent).not.toContain('8/8');

    for (const name of ['Olena Kovalenko, Mon 23 Nov', 'Olena Kovalenko, Sat 21 Nov']) {
      const quiet = day(name);
      expect(quiet.textContent).toContain('Non-working');
      expect(quiet.textContent).toContain('—');
    }
    expect(day('Olena Kovalenko, Fri 27 Nov').textContent).toContain('0/8');

    const workOnLeave = day('Taras Melnyk, Fri 20 Nov');
    expect(workOnLeave.querySelector('[data-state]')?.getAttribute('data-state')).toBe(
      'overbooked',
    );
    expect(workOnLeave.textContent).toContain('Overbooked');
    expect(workOnLeave.textContent).toContain('Away · 4h');
    expect(workOnLeave.textContent).toContain('+4h over');

    const overbooked = day('Iryna Bondar, Wed 18 Nov');
    expect(overbooked.textContent).toContain('16/8');
    expect(overbooked.textContent).toContain('+8h over');
    expect(within(overbooked).getByText('Overbooked')).toBeTruthy();
  });

  it('gives every state a text label and a lucide icon', () => {
    renderAt(<PeopleDayGrid data={dayViewFixture()} today={TODAY} />);
    const table = screen.getByRole('table');
    const states = [...table.querySelectorAll('[data-state]')];
    expect(new Set(states.map((s) => s.getAttribute('data-state')))).toEqual(
      new Set(['partly-booked', 'fully-booked', 'overbooked', 'away', 'non-working', 'free']),
    );
    for (const state of states) expectLabelAndIcon(state);
  });

  it('draws each allocation as one labelled bar across its days, leave as its own bar', () => {
    renderAt(<PeopleDayGrid data={dayViewFixture()} today={TODAY} />);
    const atlas = screen.getByTitle('Atlas CRM, 4h/day, Mon 16 Nov – Wed 25 Nov');
    expect(atlas.textContent).toContain('Atlas CRM');
    expect(atlas.textContent).toContain('4h/day');
    expect(atlas.closest('td')?.getAttribute('colspan')).toBe('10');

    const leave = screen.getByTitle('Annual leave, Thu 26 Nov');
    expect(leave.getAttribute('data-bar')).toBe('leave');
    expect(leave.querySelector('svg.lucide-plane')).not.toBeNull();

    expect(screen.getByTitle('Cobalt billing, 4h/day, Mon 16 Nov – Fri 20 Nov')).toBeTruthy();
  });

  it('stacks overlapping allocations in separate lanes', () => {
    renderAt(<PeopleDayGrid data={dayViewFixture()} today={TODAY} />);
    const atlas = screen.getByTitle('Atlas CRM, 8h/day, Mon 16 Nov – Wed 18 Nov');
    const cobalt = screen.getByTitle('Cobalt billing, 8h/day, Wed 18 Nov – Thu 19 Nov');
    expect(atlas.closest('tr')).not.toBe(cobalt.closest('tr'));
    const name = screen.getByRole('rowheader', { name: /Iryna Bondar/ });
    expect(name.getAttribute('rowspan')).toBe('3');
  });

  it('labels leave «Away» for a viewer without see-leave-reasons (AC-05)', () => {
    renderAt(<PeopleDayGrid data={dayViewFixture({ leaveReasons: false })} today={TODAY} />);
    expect(screen.getByTitle('Away, Thu 26 Nov')).toBeTruthy();
    expect(screen.getByTitle('Away, Fri 20 Nov')).toBeTruthy();
    expect(screen.queryByText(/Annual leave|Sick leave/)).toBeNull();
  });

  it('totals each team per day and counts the overbooked', () => {
    renderAt(<PeopleDayGrid data={dayViewFixture()} today={TODAY} />);
    const team = screen.getByRole('rowheader', { name: /^Delivery3 people/ }).closest('tr');
    const totals = within(team as HTMLElement).getAllByRole('cell');
    // Wed 18: Olena 4 + Taras 4 + Iryna 16 of 24h, Iryna over.
    expect(totals[2]?.textContent).toBe('24/241 over');
    // Fri 20: Taras's work-on-leave day (12 of 8) is over.
    expect(totals[4]?.textContent).toContain('1 over');
  });
});

describe('day view by project (AC-01b)', () => {
  const groupRow = (name: RegExp) =>
    screen
      .getAllByRole('rowheader')
      .find((h) => h.getAttribute('scope') === 'rowgroup' && name.test(h.textContent ?? ''))
      ?.closest('tr') as HTMLElement;
  const totalsOf = (name: RegExp) =>
    within(groupRow(name))
      .getAllByRole('cell')
      .map((c) => c.textContent);

  it('totals each project per day, leave excluded, and puts all leave in one «away» group', () => {
    renderAt(<ProjectDayGrid data={dayViewFixture({ leaveReasons: false })} today={TODAY} />);
    screen.getByRole('table', { name: 'Schedule by project, one column per day' });
    const groups = screen
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'rowgroup')
      .map((h) => h.textContent);
    expect(groups).toEqual([
      'Atlas CRMClient2 people',
      'Cobalt billingClient2 people',
      'Away2 people',
    ]);
    // Atlas: Olena 4h/day (20h/week) + Iryna 8h/day Mon–Wed; Olena only Tue–Wed of W48.
    expect(totalsOf(/^Atlas CRM/)).toEqual([
      '12',
      '12',
      '12',
      '4',
      '4',
      '',
      '',
      '',
      '4',
      '4',
      '',
      '',
      '',
      '',
    ]);
    // Cobalt: Taras 4h/day Mon–Fri + Iryna 8h/day Wed–Thu.
    expect(totalsOf(/^Cobalt billing/)).toEqual([
      '4',
      '4',
      '12',
      '12',
      '4',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ]);
    expect(totalsOf(/^Away/)).toEqual([
      '',
      '',
      '',
      '',
      '1 away',
      '',
      '',
      '',
      '',
      '',
      '1 away',
      '',
      '',
      '',
    ]);
    expect(screen.queryByText(/Annual leave|Sick leave/)).toBeNull();
  });

  it('shows a resource’s hours on the project beside the whole-day figure', () => {
    renderAt(<ProjectDayGrid data={dayViewFixture({ leaveReasons: false })} today={TODAY} />);
    const cell = screen.getByRole('cell', {
      name: /^Taras Melnyk, Fri 20 Nov: Cobalt billing 4h, whole day Overbooked/,
    });
    expect(cell.textContent).toContain('4');
    expect(cell.textContent).toContain('Away · 4h');
    expectLabelAndIcon(cell);

    const away = screen.getByRole('cell', { name: /^Olena Kovalenko, Thu 26 Nov: Away away/ });
    expect(away.textContent).toContain('Away');
    expect(away.querySelector('svg.lucide-plane')).not.toBeNull();
  });

  it('names leave types in their own groups for viewers allowed to see them', () => {
    renderAt(<ProjectDayGrid data={dayViewFixture()} today={TODAY} />);
    expect(totalsOf(/^Annual leave/)[10]).toBe('1 away');
    expect(totalsOf(/^Sick leave/)[4]).toBe('1 away');
  });
});

describe('day cell states', () => {
  const cases: ReadonlyArray<readonly [StateKind, ReturnType<typeof dayCell>, string]> = [
    ['free', dayCell(TODAY, 'free', 0, 8), '0/8'],
    ['partly-booked', dayCell(TODAY, 'partly-booked', 4.25, 8), '4.5/8'],
    ['fully-booked', dayCell(TODAY, 'partly-booked', 8, 8), '8/8'],
    ['overbooked', dayCell(TODAY, 'overbooked', 16, 8), '16/8'],
    ['away', dayCell(TODAY, 'partly-booked', 8, 8, true), 'Away'],
    ['non-working', dayCell(TODAY, 'non-working', 0, 0), '—'],
    ['incomplete-record', dayCell(TODAY, 'incomplete-record', 0, null), '?'],
    ['needs-attention', dayCell(TODAY, 'needs-attention', 4, 0), '4/0'],
  ];

  it.each(cases)('renders %s with its label, icon and figure', (kind, cell, figure) => {
    render(<DayCellContent view={dayCellView(cell)} />);
    const element = document.querySelector('[data-state]');
    expect(element?.getAttribute('data-state')).toBe(kind);
    expectLabelAndIcon(element as Element);
    expect(element?.textContent).toContain(figure);
  });
});

describe('legend', () => {
  it('lists the day states with icons in the day zoom', () => {
    renderAt(<BoardLegend showAttention={false} zoom="day" />);
    const legend = screen.getByRole('contentinfo');
    for (const label of [
      'Free',
      'Partly booked',
      'Fully booked',
      'Overbooked',
      'Away',
      'Non-working',
    ]) {
      const [item] = within(legend).getAllByText(label, { selector: 'span' });
      expect(item?.querySelector('svg.lucide')).not.toBeNull();
    }
    expect(within(legend).getByText('16/8')).toBeTruthy();
    expect(within(legend).queryByText('Past, view only')).toBeNull();
  });

  it('explains the time-overlap mark in the day zoom only (schedule-daily-view AC-25)', () => {
    renderAt(<BoardLegend showAttention={false} zoom="day" />);
    const [item] = within(screen.getByRole('contentinfo')).getAllByText('Booked twice', {
      selector: 'span',
    });
    expect(item?.querySelector('svg.lucide')).not.toBeNull();
    cleanup();
    renderAt(<BoardLegend showAttention={false} />);
    expect(screen.queryByText('Booked twice')).toBeNull();
  });
});

describe('time overlaps on the day view (schedule-daily-view AC-25)', () => {
  /** Iryna's Wed 18 Nov: Atlas and Cobalt at the same time, booked twice. */
  function withOverlap() {
    const fixture = dayViewFixture();
    return {
      ...fixture,
      rows: fixture.rows.map((row) => ({
        ...row,
        days: row.days.map((cell) =>
          row.employee.fullName === 'Iryna Bondar' && cell.date === '2026-11-18'
            ? { ...cell, timeOverlap: true }
            : cell,
        ),
      })),
    };
  }

  it('marks a day with a time overlap «Booked twice», with text and icon', () => {
    renderAt(<PeopleDayGrid data={withOverlap()} today={TODAY} />);
    const twice = day('Iryna Bondar, Wed 18 Nov');
    expect(twice.getAttribute('aria-label')).toContain('booked twice');
    const mark = twice.querySelector('[data-mark="booked-twice"]');
    expect(mark?.textContent).toBe('Booked twice');
    expect(mark?.querySelector('svg.lucide')).not.toBeNull();
    expect(day('Iryna Bondar, Tue 17 Nov').querySelector('[data-mark="booked-twice"]')).toBeNull();
  });

  it('marks it on the day view by project too', () => {
    renderAt(<ProjectDayGrid data={withOverlap()} today={TODAY} />);
    const marks = document.querySelectorAll('[data-mark="booked-twice"]');
    expect(marks.length).toBeGreaterThan(0);
  });
});
