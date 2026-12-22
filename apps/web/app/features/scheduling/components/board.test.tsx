import type { GestureStepTable } from '@arv/contracts/scheduling';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub, data } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { parseBoardParams } from '../board';
import {
  ATLAS,
  allocation,
  board,
  boardByPerson,
  COBALT,
  cell,
  everyStateBoard,
  row,
  W47,
  W48,
  WEEKS_ATLAS,
  WEEKS_COBALT,
  WEEKS_LEAVE,
  weeksBoard,
} from '../test-data';
import type { AllocationDialogState } from './allocation-dialog';
import { type AllocationEditing, AllocationEditingContext } from './allocation-popover';
import { ProjectGrid } from './board-by-project';
import { PeopleGrid } from './board-grid';
import { BoardLegend } from './board-legend';
import { BoardForbidden } from './board-states';
import { BoardToolbar } from './board-toolbar';
import { at, moveTo, press, release, step, stubLayout, TODAY } from './gesture-test-kit';

afterEach(cleanup);

function renderAt(element: React.ReactNode, url = '/schedule') {
  const Stub = createRoutesStub([{ path: '/schedule', Component: () => element }]);
  render(<Stub initialEntries={[url]} />);
}

describe('board by people', () => {
  it('gives every cell state its text label and figure (AC-01, AC-06, QS-7)', () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const table = screen.getByRole('table', { name: 'Team schedule, one column per week' });
    const cells = [...table.querySelectorAll('[data-state]')];
    // People by name within a team: Andrii, Olena, Taras; then «No team»: Iryna.
    expect(cells.map((c) => c.getAttribute('data-state'))).toEqual([
      'needs-attention',
      'partly-booked',
      'free',
      'partly-booked',
      'overbooked',
      'fully-booked',
      'non-working',
      'incomplete-record',
    ]);
    const labels: Record<string, string> = {
      free: 'Free',
      'partly-booked': 'Partly booked',
      'fully-booked': 'Fully booked',
      overbooked: 'Overtime',
      'non-working': 'Non-working',
      'incomplete-record': 'Incomplete record',
      'needs-attention': 'Needs attention',
    };
    for (const c of cells) {
      expect(c.textContent).toContain(labels[c.getAttribute('data-state') ?? '']);
    }
    expect(cells[4]?.textContent).toContain('48/40');
    expect(cells[4]?.textContent).toContain('Wed +4h');
    expect(cells[1]?.textContent).toContain('Away · 2d');
    expect(cells[7]?.textContent).toContain('Capacity unknown');
  });

  it('shows a week overbooked only by its days as «40/40», naming the day and its hours over «Wed +8h» (schedule-daily-view AC-07, design V3)', () => {
    const b = board(
      [
        row(1, 'Olena Kovalenko', [
          // Wednesday 18 Nov booked 16h of 8h; the week totals 40 of 40.
          {
            ...cell(W47, 'overbooked', 40, 40),
            overbookedDays: ['2026-11-18'],
            daysOver: [
              { date: '2026-11-18', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 },
            ],
          },
          cell(W48, 'free', 0, 40),
        ]),
      ],
      [W47, W48],
    );
    renderAt(<PeopleGrid board={boardByPerson(b)} currentMonday={W47} />);
    const over = screen
      .getByRole('table', { name: 'Team schedule, one column per week' })
      .querySelector('[data-state="overbooked"]');
    expect(over?.textContent).toContain('Overtime');
    expect(over?.textContent).toContain('40/40');
    expect(over?.textContent).toContain('Wed +8h');
    expect(over?.textContent).not.toContain('+0h');
  });

  it('groups by team with weekly totals, «No team» last', () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const groupHeaders = screen
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'rowgroup');
    expect(groupHeaders.map((h) => h.textContent)).toEqual(['Delivery3 people', 'No team1 person']);
    expect(screen.getByText('64/80')).toBeTruthy();
    expect(screen.getByText('1 over')).toBeTruthy();
  });

  it('always shows each person’s project rows, no expand toggle (D-15), and a leave row only with leave (S-4)', () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    expect(screen.queryByRole('button', { name: /^Show allocations for/ })).toBeNull();
    expect(screen.getByRole('rowheader', { name: 'Taras Melnyk · Cobalt billing' })).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: 'Andrii Shevchenko · Leave' })).toBeTruthy();
    expect(screen.queryByRole('rowheader', { name: 'Taras Melnyk · Leave' })).toBeNull();
  });

  it('keeps only the load and state in the 1-week summary cell', () => {
    const one = board(
      [
        row(
          1,
          'Taras Melnyk',
          [cell(W47, 'overbooked', 48, 40)],
          [allocation(COBALT, [[W47, 24]]), allocation(null, [[W47, 24]], true)],
        ),
      ],
      [W47],
    );
    renderAt(<PeopleGrid board={boardByPerson(one)} currentMonday={W47} />);
    // The allocations are on the project rows; the summary keeps the load and state only.
    expect(
      screen.queryByRole('list', { name: 'Allocations for Taras Melnyk this week' }),
    ).toBeNull();
    expect(screen.getByText('Overtime')).toBeTruthy();
  });
});

/** A project or team group's header text without its hours total (checked on its own). */
const groupName = (h: Element) => {
  const copy = h.cloneNode(true) as Element;
  for (const total of copy.querySelectorAll('[data-project-total]')) total.remove();
  return copy.textContent;
};

describe('board by project (AC-02b; schedule-effort-allocations T19)', () => {
  const asViewer = (grid: React.ReactNode) => (
    <AllocationEditingContext.Provider
      value={{ canEdit: false, today: '2026-11-18', open: vi.fn(), openHistory: vi.fn() }}
    >
      {grid}
    </AllocationEditingContext.Provider>
  );
  const groupHeaders = () =>
    screen
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'rowgroup')
      .map(groupName);
  const rowHeaders = () =>
    screen
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'row')
      .map((h) => h.getAttribute('aria-label'));

  it('totals projects per week and puts redacted leave in one «Away» group', () => {
    const b = board([
      row(
        1,
        'Olena Kovalenko',
        [cell(W47, 'partly-booked', 8, 40, 1), cell(W48, 'free', 0, 40)],
        [allocation(null, [[W47, 8]], true)],
      ),
      row(
        2,
        'Taras Melnyk',
        [cell(W47, 'partly-booked', 40, 40, 3), cell(W48, 'free', 0, 40)],
        [allocation(COBALT, [[W47, 16]]), allocation(null, [[W47, 24]], true)],
      ),
    ]);
    renderAt(asViewer(<ProjectGrid board={boardByPerson(b)} currentMonday={W47} />));
    expect(groupHeaders()).toEqual(['Cobalt billingClient1 person', 'Away2 people']);
    expect(screen.getByTitle('Cobalt billing, W47 2026: 16h booked')).toBeTruthy();
    expect(screen.getByText('4d away')).toBeTruthy();
  });

  it('draws project → person rows with each person’s bars on that project, placed by day as on the board by people', () => {
    renderAt(asViewer(<ProjectGrid board={weeksBoard()} currentMonday={W47} />));
    screen.getByRole('table', { name: 'Schedule by project, one column per week' });
    expect(groupHeaders()).toEqual([
      'Atlas CRMClient1 person',
      'Cobalt billingClient1 person',
      'Sick leaveLeave1 person',
    ]);
    expect(rowHeaders()).toEqual([
      'Atlas CRM · Olena Kovalenko',
      'Cobalt billing · Olena Kovalenko',
      'Sick leave · Olena Kovalenko',
    ]);
    const atlasRow = document.querySelector('[data-row="Atlas CRM · Olena Kovalenko"]');
    expect(atlasRow?.querySelectorAll('[data-bar]')).toHaveLength(1);
    const bar = screen.getByRole('button', {
      name: 'CRM discovery 40h estimate, Atlas CRM, Wed 18 Nov 09:00 – Tue 24 Nov 17:00. Open details',
    });
    expect(bar.closest<HTMLElement>('[data-place]')?.dataset.place).toBe('2+7');
    // The overflow mark carries over (AC-08).
    expect(
      screen.getByRole('button', {
        name: 'Cobalt billing 16h estimate, Wed 25 Nov 09:00 – Thu 26 Nov 17:00, needs attention. Open details',
      }),
    ).toBeTruthy();
    const leave = screen.getByRole('button', { name: 'Sick leave, Fri 27 Nov. Open details' });
    expect(leave.closest('[data-row]')?.getAttribute('data-row')).toBe(
      'Sick leave · Olena Kovalenko',
    );
  });

  it('lists members without work on the project on empty rows, next to those with work (own-schedule-editing T12)', () => {
    const b = board([
      row(
        1,
        'Olena Kovalenko',
        [cell(W47, 'partly-booked', 16, 40), cell(W48, 'free', 0, 40)],
        [allocation(COBALT, [[W47, 16]])],
      ),
      row(2, 'Taras Melnyk', [cell(W47, 'free', 0, 40), cell(W48, 'free', 0, 40)]),
    ]);
    const taras = '01933b8e-0000-7000-8000-000000000302';
    renderAt(
      asViewer(
        <ProjectGrid
          board={boardByPerson(b)}
          currentMonday={W47}
          membership={{ projects: [{ ...COBALT, closeDate: null, memberIds: [taras] }] }}
        />,
      ),
    );
    expect(groupHeaders()).toEqual(['Cobalt billingClient2 people']);
    expect(rowHeaders()).toEqual([
      'Cobalt billing · Olena Kovalenko',
      'Cobalt billing · Taras Melnyk',
    ]);
    const tarasRow = document.querySelector('[data-row="Cobalt billing · Taras Melnyk"]');
    expect(tarasRow?.querySelectorAll('[data-bar]')).toHaveLength(0);
    // One free lane across the weeks; the total counts work only.
    expect(tarasRow?.querySelectorAll('td')).toHaveLength(1);
    expect(screen.getByTitle('Cobalt billing, W47 2026: 16h booked')).toBeTruthy();
  });

  it('shows what it is given instead of a bare table when no project has a group (own-schedule-editing T12)', () => {
    const b = board([
      row(1, 'Olena Kovalenko', [cell(W47, 'free', 0, 40), cell(W48, 'free', 0, 40)]),
    ]);
    renderAt(
      asViewer(
        <ProjectGrid
          board={boardByPerson(b)}
          currentMonday={W47}
          membership={{ projects: [{ ...ATLAS, closeDate: null, memberIds: [] }] }}
          empty={<p>nothing here</p>}
        />,
      ),
    );
    expect(screen.getByText('nothing here')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('puts leave under the redacted «Away» group for a viewer who may not see its type (AC-21)', () => {
    renderAt(
      asViewer(<ProjectGrid board={weeksBoard({ leaveReasons: false })} currentMonday={W47} />),
    );
    expect(groupHeaders()).toEqual([
      'Atlas CRMClient1 person',
      'Cobalt billingClient1 person',
      'Away1 person',
    ]);
    const leave = screen.getByRole('button', { name: 'Away, Fri 27 Nov. Open details' });
    expect(leave.closest('[data-row]')?.getAttribute('data-row')).toBe('Away · Olena Kovalenko');
    expect(screen.queryByText(/Sick leave/)).toBeNull();
  });
});

describe('board screens', () => {
  it('offers the own schedule when the board is refused (AC-03)', () => {
    renderAt(<BoardForbidden />);
    expect(screen.getByText("You don't have permission to view the team schedule")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open my schedule' }).getAttribute('href')).toBe(
      PATHS.mySchedule,
    );
  });

  it('keeps every control in the URL', () => {
    const params = parseBoardParams(new URLSearchParams('zoom=week&weeks=4'));
    renderAt(
      <BoardToolbar
        params={params}
        from={W47}
        weeks={[W47, W48, '2026-11-30', '2026-12-07']}
        today="2026-11-19"
        teams={[]}
        projects={[]}
        canSeeLeaveReasons={false}
      />,
      '/schedule?zoom=week&weeks=4',
    );
    const zoom = screen.getByRole('navigation', { name: 'Zoom: number of week columns' });
    expect(
      within(zoom)
        .getAllByRole('link')
        .map((a) => [a.textContent, a.getAttribute('href')]),
    ).toEqual([
      ['1 week', '/schedule?zoom=week&weeks=1'],
      ['4 weeks', '/schedule?zoom=week&weeks=4'],
      ['12 weeks', '/schedule?zoom=week'],
    ]);
    expect(within(zoom).getByRole('link', { name: '4 weeks' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(screen.getByRole('link', { name: 'By project' }).getAttribute('href')).toBe(
      '/schedule?zoom=week&weeks=4&view=project',
    );
    expect(screen.getByRole('link', { name: 'Next week' }).getAttribute('href')).toBe(
      `/schedule?zoom=week&from=${W48}&weeks=4`,
    );
    // Already on the current week.
    expect(screen.getByRole('button', { name: 'Today' })).toHaveProperty('disabled', true);
  });

  it('lists «Needs attention» only for viewers who may see the mark (AC-22)', () => {
    renderAt(<BoardLegend showAttention={false} />);
    expect(screen.queryByText('Needs attention')).toBeNull();
    cleanup();
    renderAt(<BoardLegend showAttention />);
    expect(screen.getByText('Needs attention')).toBeTruthy();
  });
});

describe('board editing (US-03)', () => {
  const editing = (
    open: (state: AllocationDialogState) => void,
    canEdit = true,
    openHistory = vi.fn(),
  ) => ({
    canEdit,
    today: '2026-11-18',
    open,
    openHistory,
  });

  it('opens an allocation’s details from its block, then Edit or Remove', async () => {
    const open = vi.fn();
    renderAt(
      <AllocationEditingContext.Provider value={editing(open)}>
        <PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />
      </AllocationEditingContext.Provider>,
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: /^Cobalt billing 40h estimate, .*\. Open details$/ }),
    );
    const details = await screen.findByRole('dialog', { name: 'Cobalt billing' });
    // AC-07: who changed it last; the week's overbooking from the cell.
    expect(within(details).getByText('Marko Ivanov · 10 Nov 2026, 09:00')).toBeTruthy();
    expect(
      within(details).getByText('Taras has overtime in W47 2026 (48/40): Wed +4h.'),
    ).toBeTruthy();
    await user.click(within(details).getByRole('button', { name: 'Edit' }));
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'edit',
        target: expect.objectContaining({ employeeName: 'Taras Melnyk' }),
      }),
    );
  });

  it('names the days over their window in the details, never «0h over capacity» (working-day-lunch C2)', async () => {
    // 40/40 with a 10h Wednesday: over by its day only, 1h above its 09:00–18:00 window.
    const b = board([
      row(
        2,
        'Taras Melnyk',
        [
          {
            ...cell(W47, 'overbooked', 40, 40),
            overbookedDays: ['2026-11-18'],
            daysOver: [
              { date: '2026-11-18', capacityMinutes: 480, allocatedMinutes: 600, overMinutes: 60 },
            ],
          },
        ],
        [allocation(COBALT, [[W47, 40]])],
      ),
    ]);
    renderAt(
      <AllocationEditingContext.Provider value={editing(vi.fn())}>
        <PeopleGrid board={boardByPerson(b)} currentMonday={W47} />
      </AllocationEditingContext.Provider>,
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: /^Cobalt billing 40h estimate, .*\. Open details$/ }),
    );
    const details = await screen.findByRole('dialog', { name: 'Cobalt billing' });
    expect(
      within(details).getByText('Taras has overtime in W47 2026 (40/40): Wed +1h.'),
    ).toBeTruthy();
    expect(within(details).queryByText(/0h over/)).toBeNull();
  });

  it('offers Edit and Remove on an ended allocation in a past week (owner rulings 2026-12-03 and 2026-12-04, D-09, AC-06)', async () => {
    const open = vi.fn();
    renderAt(
      <AllocationEditingContext.Provider value={{ ...editing(open), today: '2027-06-01' }}>
        <PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />
      </AllocationEditingContext.Provider>,
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: /^Cobalt billing 40h estimate, .*\. Open details$/ }),
    );
    const details = await screen.findByRole('dialog', { name: 'Cobalt billing' });
    expect(
      within(details).getByText(
        'This week is in the past. Changes here ask you to confirm what moves.',
      ),
    ).toBeTruthy();
    expect(within(details).queryByText(/view only/)).toBeNull();
    expect(within(details).getByRole('button', { name: 'Remove' })).toBeTruthy();
    await user.click(within(details).getByRole('button', { name: 'Edit' }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ mode: 'edit' }));
  });

  it('opens an allocation’s history from its details, for viewers too (US-05)', async () => {
    const openHistory = vi.fn();
    renderAt(
      <AllocationEditingContext.Provider value={editing(vi.fn(), false, openHistory)}>
        <PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />
      </AllocationEditingContext.Provider>,
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: /^Cobalt billing 40h estimate, .*\. Open details$/ }),
    );
    const details = await screen.findByRole('dialog', { name: 'Cobalt billing' });
    expect(within(details).queryByRole('button', { name: 'Edit' })).toBeNull();
    await user.click(within(details).getByRole('button', { name: 'History' }));
    expect(openHistory).toHaveBeenCalledWith(
      expect.objectContaining({ employeeName: 'Taras Melnyk' }),
    );
  });

  it('offers «New allocation» from a person’s week cell, not to viewers', async () => {
    const open = vi.fn();
    renderAt(
      <AllocationEditingContext.Provider value={editing(open)}>
        <PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />
      </AllocationEditingContext.Provider>,
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: 'New allocation for Olena Kovalenko from W48 2026' }),
    );
    expect(open).toHaveBeenCalledWith({
      mode: 'create',
      employeeId: '01933b8e-0000-7000-8000-000000000301',
      startsOn: W48,
      endsOn: null,
    });
    cleanup();
    renderAt(
      <AllocationEditingContext.Provider value={editing(open, false)}>
        <PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />
      </AllocationEditingContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: /^New allocation for/ })).toBeNull();
  });
});

// ---------- schedule-effort-allocations T16: project rows and gestures on the weeks board ----------

describe('weeks board project rows (D-15, AC-14, AC-08, AC-21)', () => {
  /** On the board for a viewer: bars open their details. */
  const asViewer = (grid: React.ReactNode) => (
    <AllocationEditingContext.Provider
      value={{ canEdit: false, today: '2026-11-18', open: vi.fn(), openHistory: vi.fn() }}
    >
      {grid}
    </AllocationEditingContext.Provider>
  );
  const rowHeaders = () =>
    screen
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'row')
      .map((h) => h.getAttribute('aria-label') ?? h.textContent);

  it('draws a person with two projects as a summary row, two project rows and the leave row (AC-14)', () => {
    renderAt(asViewer(<PeopleGrid board={weeksBoard()} currentMonday={W47} />));
    expect(rowHeaders()).toEqual([
      expect.stringContaining('Olena Kovalenko'),
      'Olena Kovalenko · Atlas CRM',
      'Olena Kovalenko · Cobalt billing',
      'Olena Kovalenko · Leave',
    ]);
    // The summary row keeps its states in text and icon (QS-7).
    const summary = screen.getByRole('cell', { name: /^Olena Kovalenko, W48 2026: / });
    expect(summary.querySelector('[data-state="overbooked"]')?.textContent).toContain('Overtime');
    expect(summary.querySelector('svg')).toBeTruthy();
    // Each project's bars sit on that project's row only.
    const atlasRow = document.querySelector('[data-row="Olena Kovalenko · Atlas CRM"]');
    expect(atlasRow?.querySelectorAll('[data-bar]')).toHaveLength(1);
    expect(atlasRow?.querySelector('[data-bar="work"]')?.textContent).toContain('CRM discovery');
  });

  it('spans a bar from Wednesday to the next Tuesday across the two week columns, by day', () => {
    renderAt(asViewer(<PeopleGrid board={weeksBoard()} currentMonday={W47} />));
    const bar = screen.getByRole('button', {
      name: 'CRM discovery 40h estimate, Atlas CRM, Wed 18 Nov 09:00 – Tue 24 Nov 17:00. Open details',
    });
    const place = bar.closest<HTMLElement>('[data-place]');
    // Wed 18 is day 2 of 14; through Tue 24 it covers 7 days: 2/14 to 9/14 of the two weeks.
    expect(place?.dataset.place).toBe('2+7');
    expect(place?.style.left).toBe(`${(2 / 14) * 100}%`);
    expect(place?.style.width).toBe('50%');
  });

  it('marks the part past the project close as needing attention, in words too (AC-08)', () => {
    renderAt(asViewer(<PeopleGrid board={weeksBoard()} currentMonday={W47} />));
    const bar = screen.getByRole('button', {
      name: 'Cobalt billing 16h estimate, Wed 25 Nov 09:00 – Thu 26 Nov 17:00, needs attention. Open details',
    });
    // Thursday of the Wed–Thu bar: its right half.
    expect(bar.querySelector<HTMLElement>('[data-overflow]')?.style.left).toBe('50%');
    cleanup();
    // A viewer who may not see the mark gets neither the mark nor the words (AC-22).
    renderAt(asViewer(<PeopleGrid board={weeksBoard({ attention: false })} currentMonday={W47} />));
    const plain = screen.getByRole('button', {
      name: /^Cobalt billing 16h estimate, [^,]*\. Open details$/,
    });
    expect(plain.querySelector('[data-overflow]')).toBeNull();
  });

  it('shows leave as «Away» to a viewer who may not see its type (AC-21, AC-29)', () => {
    renderAt(
      asViewer(<PeopleGrid board={weeksBoard({ leaveReasons: false })} currentMonday={W47} />),
    );
    const leave = screen.getByRole('button', { name: 'Away, Fri 27 Nov. Open details' });
    expect(leave.closest('[data-row]')?.getAttribute('data-row')).toBe('Olena Kovalenko · Leave');
    expect(screen.queryByText('Sick leave')).toBeNull();
    cleanup();
    renderAt(asViewer(<PeopleGrid board={weeksBoard()} currentMonday={W47} />));
    expect(
      screen.getByRole('button', { name: 'Sick leave, Fri 27 Nov. Open details' }),
    ).toBeTruthy();
  });

  it('opens the details with the title, start, end and estimate', async () => {
    renderAt(
      <AllocationEditingContext.Provider
        value={{ canEdit: false, today: '2026-11-18', open: vi.fn(), openHistory: vi.fn() }}
      >
        <PeopleGrid board={weeksBoard()} currentMonday={W47} />
      </AllocationEditingContext.Provider>,
    );
    await userEvent.click(
      screen.getByRole('button', { name: /^CRM discovery 40h estimate, Atlas CRM/ }),
    );
    const details = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    const terms = [...details.querySelectorAll('dt')].map((dt) => [
      dt.textContent,
      dt.nextElementSibling?.textContent,
    ]);
    expect(terms.slice(0, 4)).toEqual([
      ['Title', 'CRM discovery'],
      ['Start', 'Wed 18 Nov, 09:00'],
      ['End', 'Tue 24 Nov, 17:00'],
      ['Estimate', '40h'],
    ]);
  });
});

// The same bars and gestures on both groupings: by people (T16) and by project (T19, D-12).
describe.each([
  ['by people', PeopleGrid],
  ['by project', ProjectGrid],
] as const)('weeks board gestures %s (AC-09, AC-10; ADR-0003)', (_grouping, Grid) => {
  // jsdom has no layout: the first week header is 700 px wide from x = 0, so a day is 100 px and
  // the gesture kit's `x(day)` counts days from Mon 16 Nov; bar roots are 100 px wide.
  const realRect = HTMLElement.prototype.getBoundingClientRect;
  beforeEach(() => {
    stubLayout();
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return this.matches('th[scope="col"]')
        ? ({ left: 0, width: 700, top: 0, height: 56, right: 700, bottom: 56 } as DOMRect)
        : realRect.call(this);
    };
  });
  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = realRect;
    vi.unstubAllGlobals();
  });

  const NO_OVERFLOW = { pastEmploymentEnd: false, pastProjectClose: false };
  const table = (
    allocationId: string,
    kind: 'move' | 'end',
    positions: GestureStepTable['positions'],
  ): GestureStepTable => ({
    allocationId,
    version: 3,
    kind,
    scale: 'week',
    from: W47 as never,
    to: '2026-11-29' as never,
    positions,
  });
  const TABLES: Record<string, GestureStepTable> = {
    [`${WEEKS_ATLAS}:move`]: table(WEEKS_ATLAS, 'move', [
      step(1, at('2026-11-19', 540), at('2026-11-25', 1020), { estimateMinutes: 2400 }),
      step(-1, at('2026-11-17', 540), at('2026-11-23', 1020), {
        estimateMinutes: 2400,
        touchesPast: true,
      }),
    ]),
    [`${WEEKS_ATLAS}:end`]: table(WEEKS_ATLAS, 'end', [
      step(1, at('2026-11-18', 540), at('2026-11-25', 1020), {
        estimateMinutes: 2880,
        shifted: [
          {
            allocationId: WEEKS_COBALT,
            kind: 'shifted',
            project: COBALT,
            title: null,
            before: { startsAt: at('2026-11-25', 540), endsAt: at('2026-11-26', 1020) } as never,
            after: { startsAt: at('2026-11-26', 540), endsAt: at('2026-11-27', 1020) } as never,
            touchesPast: false,
            overflow: NO_OVERFLOW,
          },
        ],
      }),
    ]),
    [`${WEEKS_LEAVE}:move`]: table(WEEKS_LEAVE, 'move', [
      step(1, at('2026-11-30', 0), at('2026-11-30', 1440), { estimateMinutes: null }),
      step(-1, at('2026-11-26', 0), at('2026-11-26', 1440), { estimateMinutes: null }),
    ]),
  };

  type Answer = { body: unknown; status?: number };

  function setup({
    today = TODAY,
    answers = [{ body: { ok: true, intent: 'change', allocationId: WEEKS_ATLAS } }] as Answer[],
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
            <Grid board={weeksBoard()} currentMonday={W47} />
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
    const barOf = (id: string) => {
      const bar = document.querySelector<HTMLElement>(
        `[data-gesture-bar][data-allocation-id="${id}"]`,
      );
      if (!bar) throw new Error(`no gesture layer on ${id}`);
      return bar;
    };
    return { barOf, fetchTable, sent, report };
  }

  it('drags a bar by working days: the table is read at the week step and the drop sends the new start (AC-09)', async () => {
    const { barOf, fetchTable, sent, report } = setup();
    const bar = barOf(WEEKS_ATLAS);
    // Grab it on Wednesday (day 2) and let go on Thursday.
    press(bar, 2);
    moveTo(bar, 3);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-19'));
    const href = String(fetchTable.mock.calls[0]?.[0]);
    expect(Object.fromEntries(new URL(href, 'http://web.test').searchParams)).toEqual({
      gesture: 'move',
      scale: 'week',
      allocationId: WEEKS_ATLAS,
      from: W47,
      weeks: '2',
    });
    release(bar, 3);
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
    );
    expect(sent).toEqual([
      {
        intent: 'gesture',
        kind: 'move',
        allocationId: WEEKS_ATLAS,
        version: '3',
        projectName: 'Atlas CRM',
        startsOn: '2026-11-19',
        startsAtMinute: '540',
      },
    ]);
  });

  it('drags the right edge to change the estimate, showing the neighbour it pushes (AC-10)', async () => {
    const { barOf, sent, report } = setup();
    const bar = barOf(WEEKS_ATLAS);
    const handle = bar.querySelector('[data-gesture-handle="end"]');
    if (!handle) throw new Error('no right-edge handle');
    // No left-edge handle (D-14).
    expect(bar.querySelectorAll('[data-gesture-handle]')).toHaveLength(1);
    press(handle, 8);
    moveTo(bar, 9);
    await waitFor(() => expect(bar.dataset.shownTo).toBe('2026-11-25'));
    expect(barOf(WEEKS_COBALT).dataset.shownFrom).toBe('2026-11-26');
    // On the grid (planner-tracker AC-09): Cobalt stays, dimmed, and its new place is outlined on
    // its row — Thu 26 to Fri 27 Nov, days 10–11 of the window — with how far its start moves.
    const outline = document.querySelector<HTMLElement>('[data-step-outline="moved"]');
    expect(outline?.closest('[data-row]')?.getAttribute('data-row')).toMatch(/Cobalt billing/);
    expect(outline?.textContent).toBe('+1d');
    expect(outline?.style.left).toBe(`${(10 / 14) * 100}%`);
    expect(outline?.style.width).toBe(`${(2 / 14) * 100}%`);
    expect(barOf(WEEKS_COBALT).querySelector('.opacity-50')).not.toBeNull();
    release(bar, 9);
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
    );
    expect(sent).toEqual([
      expect.objectContaining({ kind: 'end', allocationId: WEEKS_ATLAS, estimateMinutes: '2880' }),
    ]);
  });

  it('drags leave by whole days', async () => {
    const { barOf, sent } = setup({
      answers: [{ body: { ok: true, intent: 'change', allocationId: WEEKS_LEAVE } }],
    });
    const bar = barOf(WEEKS_LEAVE);
    press(bar, 11);
    moveTo(bar, 14);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-30'));
    release(bar, 14);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: 'move',
      leave: 'true',
      startsOn: '2026-11-30',
      endsOn: '2026-11-30',
    });
  });

  it('drags an ended bar too, and a drop into the past asks to confirm what moves (owner ruling 2026-11-29, AC-06)', async () => {
    const affected = [
      {
        allocationId: WEEKS_ATLAS,
        kind: 'changed',
        projectId: ATLAS.id,
        projectName: ATLAS.name,
        title: 'CRM discovery',
        before: {
          startsOn: '2026-11-18',
          startsAtMinute: 540,
          endsOn: '2026-11-24',
          endsAtMinute: 1020,
        },
        after: {
          startsOn: '2026-11-17',
          startsAtMinute: 540,
          endsOn: '2026-11-23',
          endsAtMinute: 1020,
        },
        touchesPast: true,
      },
    ];
    // Today is after the bar's end: it has ended, and still drags.
    const { barOf, sent } = setup({
      today: '2026-11-27',
      answers: [
        { body: { ok: false, kind: 'confirm-past', affected }, status: 409 },
        { body: { ok: true, intent: 'change', allocationId: WEEKS_ATLAS } },
      ],
    });
    const bar = barOf(WEEKS_ATLAS);
    expect(bar.querySelector('[data-gesture-handle="end"]')).toBeTruthy();
    press(bar, 2);
    moveTo(bar, 1);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-17'));
    release(bar, 1);
    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    expect(within(confirm).getByRole('table', { name: 'Allocations that move' })).toBeTruthy();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Save change' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ startsOn: '2026-11-17', confirm: 'true' });
  });
});

describe('the weeks board as the day timeline (owner, 2026-12-19)', () => {
  it('folds every person from the People header and unfolds them again', async () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const user = userEvent.setup();
    const rows = () => document.querySelectorAll('[data-row]').length;
    const open = rows();
    expect(open).toBeGreaterThan(0);
    const header = screen.getByRole('columnheader', { name: /^People/ });
    await user.click(within(header).getByRole('button', { name: 'Collapse all' }));
    expect(rows()).toBe(0);
    await user.click(within(header).getByRole('button', { name: 'Expand all' }));
    expect(rows()).toBe(open);
  });

  it('folds every project by project', async () => {
    renderAt(<ProjectGrid board={weeksBoard()} currentMonday={W47} />);
    const user = userEvent.setup();
    const header = screen.getByRole('columnheader', { name: /^Projects/ });
    await user.click(within(header).getByRole('button', { name: 'Collapse all' }));
    expect(document.querySelectorAll('[data-row]')).toHaveLength(0);
  });

  it('draws a 36px face in a 48px lane', () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const face = document.querySelector('[data-bar="work"]') as HTMLElement;
    expect(face.className.split(' ')).toContain('h-9');
    expect(face.closest('td')?.className.split(' ')).toContain('h-12');
  });
});

describe('a team’s whole block folds it on the weeks board (owner, 2026-12-19)', () => {
  it('folds a team from a click on its name', async () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const user = userEvent.setup();
    const header = screen
      .getAllByRole('rowheader')
      .find((h) => h.getAttribute('scope') === 'rowgroup') as HTMLElement;
    const block = within(header).getByRole('button', { expanded: true });
    const before = document.querySelectorAll('tbody[data-person]').length;
    await user.click(within(block).getByText(/people|person/));
    expect(block.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelectorAll('tbody[data-person]').length).toBeLessThan(before);
  });
});

describe('the weeks board reads at any width (owner, 2026-12-19)', () => {
  it('gives every week plaque in a row one height and two lines, the days away on the second', () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const cells = [...document.querySelectorAll<HTMLElement>('tbody[data-person] [data-state]')];
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      expect(cell.className.split(' ')).toContain('h-14');
      // The figure, then at most one more line.
      expect(cell.querySelectorAll(':scope > span.relative').length).toBeLessThanOrEqual(2);
    }
  });

  it('lets a bar too narrow for words be a stripe: its name and marks give way, the title stays', () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const face = document.querySelector('[data-bar="work"]') as HTMLElement;
    expect(face.closest('.\\@container')).not.toBeNull();
    expect(face.title).not.toBe('');
    const name = [...face.querySelectorAll('span.truncate')][0] as HTMLElement;
    expect(name.className).toContain('@max-[2.5rem]:hidden');
  });
});

describe('the weeks board after the first design (owner, 2026-12-19)', () => {
  it('shows each week’s seven days under it, today’s date highlighted, no «This week»', () => {
    renderAt(
      <PeopleGrid
        board={boardByPerson(everyStateBoard())}
        currentMonday={W47}
        today="2026-11-18"
      />,
    );
    const [first] = screen
      .getAllByRole('columnheader')
      .filter((h) => h.getAttribute('scope') === 'col');
    const days = [...(first as HTMLElement).querySelectorAll('[data-day]')];
    expect(days.map((d) => d.textContent)).toEqual([
      'Mo16',
      'Tu17',
      'We18',
      'Th19',
      'Fr20',
      'Sa21',
      'Su22',
    ]);
    const today = document.querySelector('[aria-current="date"]') as HTMLElement;
    expect(today.getAttribute('data-day')).toBe('2026-11-18');
    expect(screen.queryByText('This week')).toBeNull();
  });

  it('keeps a week 252px wide at least at any window, so more weeks scroll', () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const table = screen.getByRole('table');
    const weeks = screen
      .getAllByRole('columnheader')
      .filter((h) => h.getAttribute('scope') === 'col');
    expect(table.style.minWidth).toBe(`calc(var(--namew) + ${weeks.length * 252}px)`);
  });
});

describe('a free week on the weeks board (owner, 2026-12-19)', () => {
  it('is a quiet plaque like a booked week’s: «0%» over its hours, no fill bar', () => {
    renderAt(<PeopleGrid board={boardByPerson(everyStateBoard())} currentMonday={W47} />);
    const free = document.querySelector('tbody[data-person] [data-state="free"]') as HTMLElement;
    expect(free.querySelector('[data-plaque]')?.className).toContain('bg-muted/50');
    expect(free.textContent).toMatch(/0%0\/\d+/);
  });
});

describe('a project’s hours over the weeks shown (owner, 2026-12-19, after the first design)', () => {
  it('sums its weeks into the project block, none for leave', () => {
    renderAt(<ProjectGrid board={weeksBoard()} currentMonday={W47} />);
    const groups = [...document.querySelectorAll<HTMLElement>('tbody')].filter((b) =>
      b.querySelector('th[scope="rowgroup"]'),
    );
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      const head = group.querySelector('tr') as HTMLElement;
      const total = head.querySelector('[data-project-total]');
      const weekly = [...head.querySelectorAll('td')]
        .map((c) => c.textContent ?? '')
        .filter((t) => /h$/.test(t) && !/away/.test(t))
        .reduce((sum, t) => sum + Number(t.replace('h', '')), 0);
      if (/away/.test(head.textContent ?? '') || head.textContent?.includes('Leave')) continue;
      expect(total?.textContent).toBe(`${weekly}h`);
      expect(total?.getAttribute('title')).toBe('Booked hours in view');
    }
  });
});
