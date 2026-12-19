import type { GestureStepTable } from '@arv/contracts/scheduling';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub, data } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { STATE_LABEL, type StateKind } from '../board';
import { dayCellView, dayShareOf, USUAL_DAY_SCALE } from '../day-view';
import {
  ATLAS,
  DAYS,
  dayCell,
  dayViewByPerson,
  dayViewFixture,
  WEEK_ATLAS,
  weekDayView,
} from '../test-data';
import { type AllocationEditing, AllocationEditingContext } from './allocation-popover';
import { BoardLegend } from './board-legend';
import { DayCellContent } from './day-cell';
import { PeopleDayGrid, ProjectDayGrid } from './day-grid';
import { at, step, stubLayout } from './gesture-test-kit';
import { NowProvider } from './now';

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
    renderAt(<PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={TODAY} />);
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
    expect(workOnLeave.textContent).toContain('Overtime');
    expect(workOnLeave.textContent).toContain('Away · 4h');
    expect(workOnLeave.textContent).toContain('+4h over');

    const overbooked = day('Iryna Bondar, Wed 18 Nov');
    expect(overbooked.textContent).toContain('16/8');
    // Over its 09:00–18:00 window, not its capacity (working-day-lunch C2).
    expect(overbooked.textContent).toContain('+7h over');
    expect(within(overbooked).getByText('Overtime')).toBeTruthy();
  });

  it('gives every state a text label and a lucide icon', () => {
    renderAt(<PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={TODAY} />);
    const table = screen.getByRole('table');
    const states = [...table.querySelectorAll('[data-state]')];
    expect(new Set(states.map((s) => s.getAttribute('data-state')))).toEqual(
      new Set(['partly-booked', 'fully-booked', 'overbooked', 'away', 'non-working', 'free']),
    );
    for (const state of states) expectLabelAndIcon(state);
  });

  it('draws each allocation as one labelled bar on its project row, leave on the leave row', () => {
    renderAt(<PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={TODAY} />);
    const atlas = screen.getByTitle('Atlas CRM 28h estimate, Mon 16 Nov 09:00 – Wed 25 Nov 13:00');
    expect(atlas.textContent).toContain('Atlas CRM');
    expect(atlas.textContent).toContain('28h');
    expect(atlas.closest('[data-row]')?.getAttribute('data-row')).toBe(
      'Olena Kovalenko · Atlas CRM',
    );

    const leave = screen.getByTitle('Annual leave, Thu 26 Nov');
    expect(leave.getAttribute('data-bar')).toBe('leave');
    expect(leave.querySelector('svg.lucide-plane')).not.toBeNull();
    expect(leave.closest('[data-row]')?.getAttribute('data-row')).toBe('Olena Kovalenko · Leave');

    expect(
      screen.getByTitle('Cobalt billing 20h estimate, Mon 16 Nov 09:00 – Fri 20 Nov 13:00'),
    ).toBeTruthy();
  });

  it('puts two projects on their own rows even where they share days (D-15)', () => {
    renderAt(<PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={TODAY} />);
    const atlas = screen.getByTitle('Atlas CRM 24h estimate, Mon 16 Nov 09:00 – Wed 18 Nov 17:00');
    const cobalt = screen.getByTitle(
      'Cobalt billing 16h estimate, Wed 18 Nov 09:00 – Thu 19 Nov 17:00',
    );
    expect(atlas.closest('[data-row]')?.getAttribute('data-row')).toBe('Iryna Bondar · Atlas CRM');
    expect(cobalt.closest('[data-row]')?.getAttribute('data-row')).toBe(
      'Iryna Bondar · Cobalt billing',
    );
  });

  it('labels leave «Away» for a viewer without see-leave-reasons (AC-05)', () => {
    renderAt(
      <PeopleDayGrid
        data={dayViewByPerson(dayViewFixture({ leaveReasons: false }))}
        today={TODAY}
      />,
    );
    expect(screen.getByTitle('Away, Thu 26 Nov')).toBeTruthy();
    expect(screen.getByTitle('Away, Fri 20 Nov')).toBeTruthy();
    expect(screen.queryByText(/Annual leave|Sick leave/)).toBeNull();
  });

  it('totals each team per day and counts the overbooked', () => {
    renderAt(<PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={TODAY} />);
    const team = screen.getByRole('rowheader', { name: /^Delivery3 people/ }).closest('tr');
    const totals = within(team as HTMLElement).getAllByRole('cell');
    // Wed 18: Olena 4 + Taras 4 + Iryna 16 of 24h, Iryna over.
    expect(totals[2]?.textContent).toBe('24/241 over');
    // Fri 20: Taras's work-on-leave day (12 of 8) is over.
    expect(totals[4]?.textContent).toContain('1 over');
  });
});

describe('owner findings of 2026-12-04 (schedule-daily-view T35)', () => {
  it('draws a person’s leave row only when they have leave in the window (S-4)', () => {
    renderAt(<PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={TODAY} />);
    expect(screen.getByRole('rowheader', { name: 'Olena Kovalenko · Leave' })).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: 'Taras Melnyk · Leave' })).toBeTruthy();
    // Iryna has no leave: no empty Leave row under her projects.
    expect(screen.getByRole('rowheader', { name: 'Iryna Bondar · Atlas CRM' })).toBeTruthy();
    expect(screen.queryByRole('rowheader', { name: 'Iryna Bondar · Leave' })).toBeNull();
  });

  it('keeps day columns 160px wide at any window, so weeks scroll sideways (S-2, planner-tracker D-07)', () => {
    const data = dayViewByPerson(dayViewFixture());
    renderAt(<PeopleDayGrid data={data} today={TODAY} />);
    expect(screen.getByRole('table').style.minWidth).toBe('calc(var(--namew) + 2240px)');
    cleanup();
    // Four weeks: 28 columns, still 160px each.
    const days = Array.from({ length: 28 }, (_, i) =>
      new Date(Date.UTC(2026, 10, 16 + i)).toISOString().slice(0, 10),
    );
    renderAt(<PeopleDayGrid data={{ ...data, days, to: days[27] ?? '' }} today={TODAY} />);
    expect(screen.getByRole('table').style.minWidth).toBe('calc(var(--namew) + 4480px)');
  });
});

/** A project or team group's header text without its hours total (checked on its own). */
const groupName = (h: Element) => {
  const copy = h.cloneNode(true) as Element;
  for (const total of copy.querySelectorAll('[data-project-total]')) total.remove();
  return copy.textContent;
};

describe('day view by project (AC-01b; schedule-effort-allocations T19)', () => {
  const groupRow = (name: RegExp) =>
    screen
      .getAllByRole('rowheader')
      .find((h) => h.getAttribute('scope') === 'rowgroup' && name.test(h.textContent ?? ''))
      ?.closest('tr') as HTMLElement;
  const totalsOf = (name: RegExp) =>
    within(groupRow(name))
      .getAllByRole('cell')
      .map((c) => c.textContent);
  const groups = () =>
    screen
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'rowgroup')
      .map(groupName);
  /** The week view with its leave redacted, as a viewer without see-leave-reasons gets it. */
  const redacted = () => {
    const view = weekDayView();
    return {
      ...view,
      rows: view.rows.map((r) => ({
        ...r,
        leave: r.leave.map((l) => ({ ...l, project: null })),
      })),
    };
  };

  it('draws project → person rows with each person’s bars at hour precision, and daily totals', () => {
    renderAt(<ProjectDayGrid data={weekDayView()} today={TODAY} />);
    screen.getByRole('table', { name: 'Schedule by project, one column per day' });
    expect(groups()).toEqual([
      'Atlas CRMClient1 person',
      'Cobalt billingClient1 person',
      'Annual leaveLeave1 person',
    ]);
    expect(totalsOf(/^Atlas CRM/)).toEqual(['8', '5', '', '', '', '', '']);
    expect(totalsOf(/^Annual leave/)).toEqual(['', '', '', '', '1 away', '', '']);
    const atlasRow = document.querySelector('[data-row="Atlas CRM · Olena Kovalenko"]');
    expect(atlasRow?.querySelectorAll('[data-bar]')).toHaveLength(1);
    // Placed as on the day view by people, on the grid's one day scale (planner-tracker D-07).
    const bar = screen.getByTitle(
      'CRM discovery 13h estimate, Atlas CRM, Mon 16 Nov 09:00 – Tue 17 Nov 14:00',
    );
    expect(bar.closest<HTMLElement>('[data-place]')?.dataset.place).toBe('0.240+1.333');
    expect(bar.closest('[data-row]')?.getAttribute('data-row')).toBe('Atlas CRM · Olena Kovalenko');
  });

  it('lists members without work on the project on empty rows (own-schedule-editing T12)', () => {
    const view = weekDayView();
    const quiet = { ...view, rows: view.rows.map((r) => ({ ...r, projects: [], leave: [] })) };
    const [first] = quiet.rows;
    renderAt(
      <ProjectDayGrid
        data={quiet}
        today={TODAY}
        membership={{
          projects: [{ ...ATLAS, closeDate: null, memberIds: [first?.employee.id ?? ''] }],
        }}
      />,
    );
    expect(groups()).toEqual(['Atlas CRMClient1 person']);
    expect(totalsOf(/^Atlas CRM/)).toEqual(['', '', '', '', '', '', '']);
    const memberRow = document.querySelector(
      `[data-row="Atlas CRM · ${first?.employee.fullName}"]`,
    );
    expect(memberRow?.querySelectorAll('[data-bar]')).toHaveLength(0);
  });

  it('shows what it is given instead of a bare table when there is no group (own-schedule-editing T12)', () => {
    const view = weekDayView();
    const quiet = { ...view, rows: view.rows.map((r) => ({ ...r, projects: [], leave: [] })) };
    renderAt(<ProjectDayGrid data={quiet} today={TODAY} empty={<p>nothing here</p>} />);
    expect(screen.getByText('nothing here')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('puts leave under one redacted «Away» group for a viewer who may not see its type (AC-05, AC-21)', () => {
    renderAt(<ProjectDayGrid data={redacted()} today={TODAY} />);
    expect(groups()).toEqual([
      'Atlas CRMClient1 person',
      'Cobalt billingClient1 person',
      'Away1 person',
    ]);
    const leave = document.querySelector('[data-row="Away · Olena Kovalenko"] [data-bar="leave"]');
    expect(leave?.textContent).toBe('Away');
    expect(screen.queryByText(/Annual leave/)).toBeNull();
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
      'Overtime',
      'Away',
      'Non-working',
    ]) {
      const [item] = within(legend).getAllByText(label, { selector: 'span' });
      expect(item?.querySelector('svg.lucide')).not.toBeNull();
    }
    expect(within(legend).getByText('16/8')).toBeTruthy();
    expect(within(legend).queryByText('Past, view only')).toBeNull();
  });

  it('lists no «Booked twice» or «Work on a leave day»: saves no longer produce them (owner ruling 2026-12-04)', () => {
    renderAt(<BoardLegend showAttention={false} zoom="day" />);
    const legend = screen.getByRole('contentinfo');
    expect(within(legend).queryByText('Booked twice')).toBeNull();
    expect(within(legend).queryByText('Work on a leave day')).toBeNull();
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
    renderAt(<PeopleDayGrid data={dayViewByPerson(withOverlap())} today={TODAY} />);
    const twice = day('Iryna Bondar, Wed 18 Nov');
    expect(twice.getAttribute('aria-label')).toContain('booked twice');
    const mark = twice.querySelector('[data-mark="booked-twice"]');
    expect(mark?.textContent).toBe('Booked twice');
    expect(mark?.querySelector('svg.lucide')).not.toBeNull();
    expect(day('Iryna Bondar, Tue 17 Nov').querySelector('[data-mark="booked-twice"]')).toBeNull();
  });
});

// ---------- schedule-effort-allocations T17: project rows and hour gestures on the week view ----------

describe('week view project rows (D-15, AC-14)', () => {
  const rowHeaders = () =>
    screen
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'row')
      .map((h) => h.getAttribute('aria-label') ?? h.textContent);

  it('draws two projects on different days on two rows, then the leave row (AC-14)', () => {
    renderAt(<PeopleDayGrid data={weekDayView()} today={TODAY} />);
    expect(rowHeaders()).toEqual([
      expect.stringContaining('Olena Kovalenko'),
      'Olena Kovalenko · Atlas CRM',
      'Olena Kovalenko · Cobalt billing',
      'Olena Kovalenko · Leave',
    ]);
    const rowOf = (label: string) => document.querySelector(`[data-row="${label}"]`);
    expect(rowOf('Olena Kovalenko · Atlas CRM')?.querySelectorAll('[data-bar]')).toHaveLength(1);
    expect(rowOf('Olena Kovalenko · Cobalt billing')?.querySelectorAll('[data-bar]')).toHaveLength(
      1,
    );
    expect(rowOf('Olena Kovalenko · Leave')?.querySelector('[data-bar="leave"]')).toBeTruthy();
  });

  it('draws a bar ending at 14:00 to that hour of its day on the one day scale (planner-tracker D-07)', () => {
    renderAt(<PeopleDayGrid data={weekDayView()} today={TODAY} />);
    const bar = screen.getByTitle(
      'CRM discovery 13h estimate, Atlas CRM, Mon 16 Nov 09:00 – Tue 17 Nov 14:00',
    );
    const place = bar.closest<HTMLElement>('[data-place]');
    // Every day is 00:00–24:00; the grid's window, 09:00–18:00, takes 60 % of a column and the
    // other 15 hours 40 %: Mon 09:00 lies at 0.24 of day 0, Tue 14:00 at 0.24 + 0.6 · 5/9 of day 1.
    expect(place?.dataset.place).toBe('0.240+1.333');
    expect(place?.style.left).toBe(`${(0.24 / 7) * 100}%`);
    // An 8 h piece laid out before the reserve hour: Thu 19 09:00–17:00 is 0.6 · 8/9 of day 3.
    const cobalt = screen.getByTitle(
      'Cobalt billing 8h estimate, Thu 19 Nov 09:00 – Thu 19 Nov 17:00',
    );
    expect(cobalt.closest<HTMLElement>('[data-place]')?.dataset.place).toBe('3.240+0.533');
  });
});

/** The bars with `loggedPieces` (planner-tracker D-09), keeping the row's non-empty list. */
const withLogged = <B extends object>(
  [first, ...rest]: readonly [B, ...B[]],
  loggedPieces: ReadonlyArray<{ date: string; startMinute: number; endMinute: number }>,
): readonly [B, ...B[]] => [
  { ...first, loggedPieces },
  ...rest.map((bar) => ({ ...bar, loggedPieces })),
];

describe('the load plaque in a person’s day cells (2026-12-17, after Float)', () => {
  it('gives a booked day its share and hours on a plaque: neutral within capacity, red over it', () => {
    renderAt(<PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={TODAY} />);
    const cells = [...document.querySelectorAll<HTMLElement>('[data-state]')];
    const over = cells.find((c) => c.dataset.state === 'overbooked');
    expect(over?.querySelector('[data-plaque]')?.className).toContain('bg-overload');
    expect(over?.textContent).toMatch(/\d+%/);
    const booked = cells.find(
      (c) => c.dataset.state === 'partly-booked' || c.dataset.state === 'fully-booked',
    );
    expect(booked?.querySelector('[data-plaque]')?.className).toMatch(/bg-primary/);
    // A free day is a quiet plaque, «0%» over its hours (owner, 2026-12-19), as on the weeks.
    const free = cells.find((c) => c.dataset.state === 'free');
    expect(free?.querySelector('[data-plaque]')?.className).toContain('bg-muted/50');
    expect(free?.textContent).toMatch(/0%0\/\d+/);
    // No plaque where there is no capacity.
    for (const quiet of cells.filter((c) =>
      ['non-working', 'incomplete-record'].includes(c.dataset.state ?? ''),
    )) {
      expect(quiet.querySelector('[data-plaque]')).toBeNull();
    }
  });
});

describe('folding a person’s rows (2026-12-17, after Float)', () => {
  it('hides and shows the project and leave rows under the name; the summary stays', async () => {
    renderAt(<PeopleDayGrid data={weekDayView()} today={TODAY} />);
    const user = userEvent.setup();
    const rowsOf = () =>
      [...document.querySelectorAll('[data-row^="Olena Kovalenko · "]')].map((r) =>
        r.getAttribute('data-row'),
      );
    expect(rowsOf()).toContain('Olena Kovalenko · Atlas CRM');
    // The whole name block is the button.
    const fold = screen.getByRole('button', { name: /^Olena Kovalenko/, expanded: true });
    await user.click(fold);
    expect(rowsOf()).toEqual([]);
    expect(screen.getByRole('cell', { name: /^Olena Kovalenko, Mon 16 Nov:/ })).toBeTruthy();
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    await user.click(fold);
    expect(rowsOf()).toContain('Olena Kovalenko · Atlas CRM');
  });
});

describe('the team under a person’s name', () => {
  const personHeader = () =>
    screen.getAllByRole('rowheader').find((h) => h.textContent?.startsWith('OK'));

  it('is left out by people: the rows are grouped by team already', () => {
    renderAt(<PeopleDayGrid data={weekDayView()} today={TODAY} />);
    expect(personHeader()?.textContent).not.toContain('Delivery');
  });

  it('stays by project, where people of several teams share a project', () => {
    renderAt(<ProjectDayGrid data={weekDayView()} today={TODAY} />);
    expect(personHeader()?.textContent).toContain('Delivery');
  });
});

describe('logged time next to the plan (planner-tracker D-09)', () => {
  it('draws a bar’s logged time as a strip under it, at the hours it was logged', () => {
    const view = weekDayView();
    const withFact = {
      ...view,
      rows: view.rows.map((row, r) =>
        r > 0
          ? row
          : {
              ...row,
              projects: row.projects.map((p, i) =>
                i > 0
                  ? p
                  : {
                      ...p,
                      allocations: withLogged(p.allocations, [
                        { date: '2026-11-16', startMinute: 540, endMinute: 600 },
                      ]),
                    },
              ),
            },
      ),
    };
    renderAt(<PeopleDayGrid data={withFact} today={TODAY} />);
    const rowOf = (label: string) => document.querySelector(`[data-row="${label}"]`);
    const facts = rowOf('Olena Kovalenko · Atlas CRM')?.querySelectorAll<HTMLElement>(
      '[data-fact]',
    );
    expect(facts).toHaveLength(1);
    // Mon 09:00 lies at 0.24 of day 0 on the one day scale, as the bar's start.
    expect(facts?.[0]?.style.left).toBe(`${(0.24 / 7) * 100}%`);
    expect(facts?.[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(rowOf('Olena Kovalenko · Cobalt billing')?.querySelector('[data-fact]')).toBeNull();
  });
});

// The same bars and gestures on both groupings: by people (T17) and by project (T19, D-12).
describe.each([
  ['by people', PeopleDayGrid],
  ['by project', ProjectDayGrid],
] as const)(
  'week view gestures %s at the hour step (AC-09, AC-10; ADR-0003)',
  (_grouping, Grid) => {
    // jsdom has no layout: the first day header is 100 px wide from x = 0, so a day is 100 px and
    // each 09:00–18:00 cell (the api's window, working-day-lunch D1) is 100/9 px an hour; bar
    // roots are 100 px wide.
    const realRect = HTMLElement.prototype.getBoundingClientRect;
    beforeEach(() => {
      stubLayout();
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        return this.matches('th[scope="col"]')
          ? ({ left: 0, width: 100, top: 0, height: 56, right: 100, bottom: 56 } as DOMRect)
          : realRect.call(this);
      };
    });
    afterEach(() => {
      HTMLElement.prototype.getBoundingClientRect = realRect;
      vi.unstubAllGlobals();
    });

    /** The pointer at `minute` of day `day` (counted from Mon 16 Nov) of an 09:00–18:00 cell. */
    // The grid's one day scale (planner-tracker D-07): 09:00–18:00 takes 60 % of a column.
    const xAt = (day: number, minute: number) =>
      day * 100 + dayShareOf(USUAL_DAY_SCALE, minute) * 100;
    const pointer = { pointerId: 1, button: 0, isPrimary: true };

    const table = (
      allocationId: string,
      kind: 'move' | 'end',
      positions: GestureStepTable['positions'],
    ): GestureStepTable => ({
      allocationId,
      version: 3,
      kind,
      scale: 'day',
      from: '2026-11-16' as never,
      to: '2026-11-22' as never,
      positions,
    });
    const TABLES: Record<string, GestureStepTable> = {
      // Atlas runs Mon 09–17 and Tue 09–14: two runs (planner-tracker D-11). The tables are of the
      // grabbed day's run: Monday for the move, Tuesday for the end.
      [`${WEEK_ATLAS}:move`]: table(WEEK_ATLAS, 'move', [
        step(1, at('2026-11-16', 600), at('2026-11-16', 1080), { estimateMinutes: 480 }),
        step(2, at('2026-11-16', 660), at('2026-11-16', 1140), {
          estimateMinutes: 480,
          byClock: true,
        }),
      ]),
      [`${WEEK_ATLAS}:end`]: table(WEEK_ATLAS, 'end', [
        step(-1, at('2026-11-17', 540), at('2026-11-17', 780), { estimateMinutes: 240 }),
        step(1, at('2026-11-17', 540), at('2026-11-17', 900), { estimateMinutes: 360 }),
      ]),
    };

    type Answer = { body: unknown; status?: number };

    function setup({
      today = TODAY,
      answers = [{ body: { ok: true, intent: 'change', allocationId: WEEK_ATLAS } }] as Answer[],
    } = {}) {
      const fetchTable = vi.fn(async (href: string) => {
        const query = new URL(href, 'http://web.test').searchParams;
        return Response.json({
          ok: true,
          table: TABLES[`${query.get('allocationId')}:${query.get('gesture')}`],
        });
      });
      vi.stubGlobal('fetch', fetchTable);
      const sent: Array<Record<string, FormDataEntryValue>> = [];
      const report = vi.fn();
      const value: AllocationEditing = {
        canEdit: true,
        today,
        open: vi.fn(),
        openHistory: vi.fn(),
        gestures: { report },
      };
      const Stub = createRoutesStub([
        {
          path: '/schedule',
          Component: () => (
            <AllocationEditingContext.Provider value={value}>
              <Grid data={weekDayView()} today={today} />
            </AllocationEditingContext.Provider>
          ),
        },
        {
          path: PATHS.allocations,
          action: async ({ request }) => {
            sent.push(Object.fromEntries(await request.formData()));
            const answer = answers.shift() ?? answers[answers.length - 1];
            return data(answer?.body ?? null, { status: answer?.status ?? 200 });
          },
        },
      ]);
      render(<Stub initialEntries={['/schedule']} />);
      const bar = document.querySelector<HTMLElement>(
        `[data-gesture-bar][data-allocation-id="${WEEK_ATLAS}"]`,
      );
      if (!bar) throw new Error('no gesture layer on Atlas');
      return { bar, fetchTable, sent, report };
    }

    it('drags the day pressed by the hour: the table is read for its run and the drop sends its day, start and mode (AC-09, planner-tracker D-11)', async () => {
      const { bar, fetchTable, sent, report } = setup();
      // Grab it at Mon 12:00 and let go at Mon 13:00: one working hour later.
      fireEvent.pointerDown(bar, { ...pointer, clientX: xAt(0, 720) });
      fireEvent.pointerMove(bar, { ...pointer, clientX: xAt(0, 780) });
      await waitFor(() =>
        expect(screen.getByRole('region', { name: 'Change preview' })).toBeTruthy(),
      );
      await waitFor(() =>
        expect(screen.getByRole('region', { name: 'Change preview' }).textContent).toContain(
          'Mon 16 Nov 10:00 – Mon 16 Nov 18:00',
        ),
      );
      // Its other day stays: the bar does not move, the grid outlines where Monday goes.
      expect(bar.querySelector('[style*="translateX"]')).toBeNull();
      const href = String(fetchTable.mock.calls[0]?.[0]);
      expect(Object.fromEntries(new URL(href, 'http://web.test').searchParams)).toEqual({
        gesture: 'move',
        scale: 'day',
        allocationId: WEEK_ATLAS,
        from: '2026-11-16',
        weeks: '1',
        date: '2026-11-16',
      });
      fireEvent.pointerUp(bar, { ...pointer, clientX: xAt(0, 780) });
      await waitFor(() =>
        expect(report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
      );
      expect(sent).toEqual([
        {
          intent: 'gesture',
          kind: 'move',
          allocationId: WEEK_ATLAS,
          version: '3',
          projectName: 'Atlas CRM',
          detachDay: '2026-11-16',
          startsOn: '2026-11-16',
          startsAtMinute: '600',
          byClock: 'false',
        },
      ]);
    });

    it('drags the right edge of a day an hour to change its estimate: each run has a handle (AC-10, planner-tracker D-11)', async () => {
      const { bar, fetchTable, sent, report } = setup();
      // One right-edge handle per run, at its end; no left-edge handle (D-14).
      const handles = bar.querySelectorAll<HTMLElement>('[data-gesture-handle]');
      expect([...handles].map((h) => h.dataset.run)).toEqual(['2026-11-16', '2026-11-17']);
      const handle = bar.querySelector('[data-gesture-handle="end"][data-run="2026-11-17"]');
      if (!handle) throw new Error('no right-edge handle on Tuesday');
      // From Tue 14:00 to Tue 15:00.
      fireEvent.pointerDown(handle, { ...pointer, clientX: xAt(1, 840) });
      fireEvent.pointerMove(bar, { ...pointer, clientX: xAt(1, 900) });
      await waitFor(() =>
        expect(screen.getByRole('region', { name: 'Change preview' }).textContent).toContain(
          'Estimate 5h → 6h',
        ),
      );
      const href = String(fetchTable.mock.calls[0]?.[0]);
      expect(new URL(href, 'http://web.test').searchParams.get('date')).toBe('2026-11-17');
      fireEvent.pointerUp(bar, { ...pointer, clientX: xAt(1, 900) });
      await waitFor(() =>
        expect(report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
      );
      expect(sent).toEqual([
        expect.objectContaining({
          kind: 'end',
          allocationId: WEEK_ATLAS,
          detachDay: '2026-11-17',
          startsOn: '2026-11-17',
          startsAtMinute: '540',
          estimateMinutes: '360',
          byClock: 'false',
        }),
      ]);
    });

    it('drags an ended bar too, and a drop into the past asks to confirm (owner ruling 2026-11-29, AC-06)', async () => {
      const affected = [
        {
          allocationId: WEEK_ATLAS,
          kind: 'changed',
          projectId: ATLAS.id,
          projectName: ATLAS.name,
          title: 'CRM discovery',
          before: {
            startsOn: '2026-11-16',
            startsAtMinute: 540,
            endsOn: '2026-11-17',
            endsAtMinute: 840,
          },
          after: {
            startsOn: '2026-11-16',
            startsAtMinute: 600,
            endsOn: '2026-11-17',
            endsAtMinute: 900,
          },
          touchesPast: true,
        },
      ];
      // Today is after the bar's end: it has ended, and still drags.
      const { bar, sent } = setup({
        today: '2026-11-19',
        answers: [
          { body: { ok: false, kind: 'confirm-past', affected }, status: 409 },
          { body: { ok: true, intent: 'change', allocationId: WEEK_ATLAS } },
        ],
      });
      expect(bar.querySelector('[data-gesture-handle="end"]')).toBeTruthy();
      // An hour later: still before today, so the save asks to confirm.
      fireEvent.pointerDown(bar, { ...pointer, clientX: xAt(0, 720) });
      fireEvent.pointerMove(bar, { ...pointer, clientX: xAt(0, 780) });
      await waitFor(() =>
        expect(screen.getByRole('region', { name: 'Change preview' }).textContent).toContain(
          'Mon 16 Nov 10:00 – Mon 16 Nov 18:00',
        ),
      );
      fireEvent.pointerUp(bar, { ...pointer, clientX: xAt(0, 780) });
      const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
      await userEvent.click(within(confirm).getByRole('button', { name: 'Save change' }));
      await waitFor(() => expect(sent).toHaveLength(2));
      expect(sent[1]).toMatchObject({
        startsOn: '2026-11-16',
        startsAtMinute: '600',
        confirm: 'true',
      });
    });
  },
);

// ---------- what the day timeline had first (owner, 2026-12-19) ----------

describe('folding everyone from the header (owner, 2026-12-19)', () => {
  const rows = () => document.querySelectorAll('[data-row]').length;

  it('folds every person and unfolds them again, the count beside the label', async () => {
    renderAt(<PeopleDayGrid data={weekDayView()} today={TODAY} />);
    const user = userEvent.setup();
    const header = screen.getByRole('columnheader', { name: /^People/ });
    expect(header.textContent).toMatch(/^People\d+$/);
    const open = rows();
    expect(open).toBeGreaterThan(0);
    await user.click(within(header).getByRole('button', { name: 'Collapse all' }));
    expect(rows()).toBe(0);
    // One person unfolded: the button still folds everyone.
    await user.click(screen.getByRole('button', { name: /^Olena Kovalenko/, expanded: false }));
    expect(rows()).toBeGreaterThan(0);
    await user.click(within(header).getByRole('button', { name: 'Collapse all' }));
    expect(rows()).toBe(0);
    await user.click(within(header).getByRole('button', { name: 'Expand all' }));
    expect(rows()).toBe(open);
  });

  it('folds every project by project', async () => {
    renderAt(<ProjectDayGrid data={weekDayView()} today={TODAY} />);
    const user = userEvent.setup();
    const header = screen.getByRole('columnheader', { name: /^Projects/ });
    expect(rows()).toBeGreaterThan(0);
    await user.click(within(header).getByRole('button', { name: 'Collapse all' }));
    expect(rows()).toBe(0);
    expect(screen.getAllByRole('button', { expanded: false }).length).toBeGreaterThan(1);
  });
});

describe('the «now» line down the days (owner, 2026-12-19)', () => {
  it('runs through every row on today: summaries, team totals and bar rows, over their borders', () => {
    renderAt(
      <NowProvider serverNow={{ date: '2026-11-17', minute: 12 * 60 }}>
        <PeopleDayGrid data={weekDayView()} today="2026-11-17" />
      </NowProvider>,
    );
    const lines = [...document.querySelectorAll<HTMLElement>('[data-now-line]')];
    const summary = screen.getByRole('cell', { name: /^Olena Kovalenko, Tue 17 Nov:/ });
    expect(summary.querySelector('[data-now-line]')).not.toBeNull();
    const team = screen
      .getAllByRole('rowheader')
      .find((h) => h.getAttribute('scope') === 'rowgroup')
      ?.closest('tr') as HTMLElement;
    expect(team.querySelectorAll('[data-now-line]')).toHaveLength(1);
    expect(
      document.querySelector('[data-row="Olena Kovalenko · Atlas CRM"] [data-now-line]'),
    ).not.toBeNull();
    for (const line of lines) expect(line.className).toContain('-bottom-px');
    // Each in today's own box, a day cell or a day's strip in a bar row, never placed across the
    // row: there the cells' 1px borders added up, a few px off by the week's end.
    const todayIndex = weekDayView().days.indexOf('2026-11-17');
    for (const line of lines) {
      const box = line.parentElement as HTMLElement;
      const index =
        box instanceof HTMLTableCellElement
          ? box.cellIndex - 1
          : [...(box.parentElement?.children ?? [])].indexOf(box);
      expect(index).toBe(todayIndex);
    }
    // Only on today: no other day's cell has one.
    const monday = screen.getByRole('cell', { name: /^Olena Kovalenko, Mon 16 Nov:/ });
    expect(monday.querySelector('[data-now-line]')).toBeNull();
  });
});

describe('bars as tall as on the day timeline (owner, 2026-12-19)', () => {
  it('draws a 36px face in a 48px lane, the row label level with it', () => {
    renderAt(<PeopleDayGrid data={weekDayView()} today={TODAY} />);
    const row = document.querySelector('[data-row="Olena Kovalenko · Atlas CRM"]') as HTMLElement;
    const face = row.querySelector('[data-bar="work"]') as HTMLElement;
    expect(face.className.split(' ')).toContain('h-9');
    expect((face.closest('[data-place]') as HTMLElement).className.split(' ')).toContain('h-12');
    const label = within(row).getByRole('rowheader').firstElementChild as HTMLElement;
    expect(label.className.split(' ')).toEqual(expect.arrayContaining(['min-h-12', 'py-1.5']));
  });
});

describe('a team’s and a project’s whole block folds it, as a person’s does (owner, 2026-12-19)', () => {
  const groupHeader = () =>
    screen
      .getAllByRole('rowheader')
      .find((h) => h.getAttribute('scope') === 'rowgroup') as HTMLElement;
  const rows = () => document.querySelectorAll('[data-row]').length;

  it('folds a team from a click on its name', async () => {
    renderAt(<PeopleDayGrid data={weekDayView()} today={TODAY} />);
    const user = userEvent.setup();
    const header = groupHeader();
    const block = within(header).getByRole('button', { expanded: true });
    expect(block.textContent).toMatch(/people|person/);
    expect(block.getAttribute('title')).toMatch(/^Hide team /);
    expect(rows()).toBeGreaterThan(0);
    await user.click(within(block).getByText(/people|person/));
    expect(block.getAttribute('aria-expanded')).toBe('false');
    expect(block.getAttribute('title')).toMatch(/^Show team /);
    expect(screen.queryByRole('cell', { name: /^Olena Kovalenko, Mon 16 Nov:/ })).toBeNull();
  });

  it('folds a project from a click on its name', async () => {
    renderAt(<ProjectDayGrid data={weekDayView()} today={TODAY} />);
    const user = userEvent.setup();
    const block = within(groupHeader()).getByRole('button', { expanded: true });
    const before = rows();
    await user.click(within(block).getByText('Atlas CRM'));
    expect(block.getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toBeLessThan(before);
  });
});

describe('today in the days’ header (owner, 2026-12-19)', () => {
  it('highlights today’s date instead of a «Today» label', () => {
    renderAt(<PeopleDayGrid data={weekDayView()} today={TODAY} />);
    const head = screen
      .getAllByRole('columnheader')
      .find((h) => h.title.includes('Today')) as HTMLElement;
    expect(head.textContent).not.toContain('Today');
    const date = head.querySelector('[aria-current="date"]') as HTMLElement;
    expect(date.className).toContain('bg-primary');
  });
});

describe('a project’s hours over the days shown (owner, 2026-12-19, after the first design)', () => {
  it('sums its days into the project block', () => {
    renderAt(<ProjectDayGrid data={weekDayView()} today={TODAY} />);
    const head = screen
      .getAllByRole('rowheader')
      .find((h) => h.getAttribute('scope') === 'rowgroup' && h.textContent?.startsWith('Atlas CRM'))
      ?.closest('tr') as HTMLElement;
    const daily = [...head.querySelectorAll('td')]
      .map((c) => Number(c.getAttribute('data-total') || 0))
      .reduce((a, b) => a + b, 0);
    expect(head.querySelector('[data-project-total]')?.textContent).toBe(`${daily}h`);
  });
});
