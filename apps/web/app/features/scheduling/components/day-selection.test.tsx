import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATLAS, dayViewByPerson, dayViewFixture } from '../test-data';
import { type AllocationEditing, AllocationEditingContext } from './allocation-popover';
import { PeopleDayGrid, ProjectDayGrid } from './day-grid';

// schedule-daily-view T10: starting a change from the day view (AC-09, AC-10, AC-11).

afterEach(cleanup);

const TODAY = '2026-11-16';
const OLENA = '01933b8e-0000-7000-8000-000000000301';

function editing(overrides: Partial<AllocationEditing> = {}): AllocationEditing {
  return {
    canEdit: true,
    today: TODAY,
    open: vi.fn(),
    openHistory: vi.fn(),
    startFromDays: vi.fn(),
    ...overrides,
  };
}

function renderGrid(value: AllocationEditing, grid: React.ReactNode) {
  const Stub = createRoutesStub([
    {
      path: '/schedule',
      Component: () => (
        <AllocationEditingContext.Provider value={value}>{grid}</AllocationEditingContext.Provider>
      ),
    },
  ]);
  render(<Stub initialEntries={['/schedule']} />);
  return userEvent.setup();
}

const people = (today = TODAY) => (
  <PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={today} />
);
const dayButton = (day: string, name = 'Olena Kovalenko') =>
  screen.getByRole('button', { name: `Select ${day} for ${name}` });

describe('selecting days (AC-09)', () => {
  it('drags Tuesday to Thursday in one row and opens «New allocation» with them', async () => {
    const value = editing();
    const user = renderGrid(value, people());
    await user.pointer([
      { keys: '[MouseLeft>]', target: dayButton('Tue 17 Nov') },
      { target: dayButton('Wed 18 Nov') },
      { target: dayButton('Thu 19 Nov') },
      { keys: '[/MouseLeft]', target: dayButton('Thu 19 Nov') },
    ]);
    const menu = screen.getByRole('dialog', { name: 'Selected days' });
    expect(menu.textContent).toContain(
      'Olena Kovalenko · Tue 17 Nov – Thu 19 Nov · 3 working days',
    );
    for (const day of ['Tue 17 Nov', 'Wed 18 Nov', 'Thu 19 Nov']) {
      expect(dayButton(day).getAttribute('aria-pressed')).toBe('true');
    }
    expect(dayButton('Mon 16 Nov').getAttribute('aria-pressed')).toBe('false');

    await user.click(within(menu).getByRole('button', { name: 'New allocation' }));
    // schedule-effort-allocations AC-13: the start at Tuesday's working-day start, the estimate the
    // three 8 h days' working hours.
    expect(value.startFromDays).toHaveBeenCalledWith('allocation', {
      employeeId: OLENA,
      projectId: null,
      from: '2026-11-17',
      to: '2026-11-19',
      startsAtMinute: 540,
      estimateMinutes: 24 * 60,
    });
    // The selection is gone once the form opens.
    expect(screen.queryByRole('dialog', { name: 'Selected days' })).toBeNull();
  });

  it('opens the menu outside the scrolling grid, keeping the focus on the days', async () => {
    const user = renderGrid(editing(), people());
    await user.click(dayButton('Tue 17 Nov'));
    const menu = screen.getByRole('dialog', { name: 'Selected days' });
    // In a portal: the grid's overflow cannot clip it, nor its sticky header cover it.
    expect(screen.getByRole('table').contains(menu)).toBe(false);
    expect(document.activeElement).toBe(dayButton('Tue 17 Nov'));
  });

  it('stretches a selection with shift-click and books leave for it', async () => {
    const value = editing();
    const user = renderGrid(value, people());
    await user.click(dayButton('Thu 19 Nov'));
    await user.keyboard('{Shift>}');
    await user.click(dayButton('Tue 17 Nov'));
    await user.keyboard('{/Shift}');
    const menu = screen.getByRole('dialog', { name: 'Selected days' });
    await user.click(within(menu).getByRole('button', { name: 'Book leave' }));
    expect(value.startFromDays).toHaveBeenCalledWith('leave', {
      employeeId: OLENA,
      projectId: null,
      from: '2026-11-17',
      to: '2026-11-19',
    });
  });

  it('counts only working days in the menu (weekend and holiday left out)', async () => {
    const user = renderGrid(editing(), people());
    await user.click(dayButton('Fri 20 Nov'));
    await user.keyboard('{Shift>}');
    await user.click(dayButton('Tue 24 Nov'));
    await user.keyboard('{/Shift}');
    expect(screen.getByRole('dialog', { name: 'Selected days' }).textContent).toContain(
      'Fri 20 Nov – Tue 24 Nov · 2 working days',
    );
  });

  it('leaves away days out of the working-day count', async () => {
    const user = renderGrid(editing(), people());
    // Thu 26 Nov is Olena's annual leave.
    await user.click(dayButton('Wed 25 Nov'));
    await user.keyboard('{Shift>}');
    await user.click(dayButton('Fri 27 Nov'));
    await user.keyboard('{/Shift}');
    expect(screen.getByRole('dialog', { name: 'Selected days' }).textContent).toContain(
      'Wed 25 Nov – Fri 27 Nov · 2 working days',
    );
  });

  it('leaves days past the employment end out of the working-day count', async () => {
    const data = dayViewFixture();
    const [olena, ...rest] = data.rows;
    if (!olena) throw new Error('no Olena');
    const ended = {
      ...olena,
      employmentEnd: '2026-11-24',
      days: olena.days.map((d) =>
        d.date === '2026-11-25' ? { ...d, state: 'needs-attention' as const } : d,
      ),
    };
    const user = renderGrid(
      editing(),
      <PeopleDayGrid data={dayViewByPerson({ ...data, rows: [ended, ...rest] })} today={TODAY} />,
    );
    await user.click(dayButton('Tue 24 Nov'));
    await user.keyboard('{Shift>}');
    await user.click(dayButton('Wed 25 Nov'));
    await user.keyboard('{/Shift}');
    expect(screen.getByRole('dialog', { name: 'Selected days' }).textContent).toContain(
      'Tue 24 Nov – Wed 25 Nov · 1 working day',
    );
  });

  it('never selects across rows', async () => {
    const user = renderGrid(editing(), people());
    await user.pointer([
      { keys: '[MouseLeft>]', target: dayButton('Tue 17 Nov') },
      { target: dayButton('Thu 19 Nov', 'Taras Melnyk') },
      { keys: '[/MouseLeft]', target: dayButton('Thu 19 Nov', 'Taras Melnyk') },
    ]);
    expect(dayButton('Tue 17 Nov').getAttribute('aria-pressed')).toBe('true');
    expect(dayButton('Thu 19 Nov', 'Taras Melnyk').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('dialog', { name: 'Selected days' }).textContent).toContain(
      'Olena Kovalenko · Tue 17 Nov · 1 working day',
    );
  });

  it('selects by keyboard: arrows move, Shift+arrows stretch, Enter opens the menu, Esc cancels', async () => {
    const value = editing();
    const user = renderGrid(value, people());
    // One tab stop per row: its first selectable day.
    expect(dayButton('Mon 16 Nov').tabIndex).toBe(0);
    expect(dayButton('Tue 17 Nov').tabIndex).toBe(-1);
    dayButton('Mon 16 Nov').focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(dayButton('Tue 17 Nov'));
    await user.keyboard('{Shift>}{ArrowRight}{ArrowRight}{/Shift}');
    expect(document.activeElement).toBe(dayButton('Thu 19 Nov'));
    expect(dayButton('Tue 17 Nov').getAttribute('aria-pressed')).toBe('true');
    expect(dayButton('Thu 19 Nov').getAttribute('aria-pressed')).toBe('true');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Selected days' })).toBeNull();

    await user.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}');
    const menu = screen.getByRole('dialog', { name: 'Selected days' });
    expect(menu.textContent).toContain('Tue 17 Nov – Thu 19 Nov');
    await user.keyboard('{Enter}');
    const create = within(menu).getByRole('button', { name: 'New allocation' });
    expect(document.activeElement).toBe(create);
    // Esc from the menu cancels and returns to the days.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Selected days' })).toBeNull();
    expect(document.activeElement).toBe(dayButton('Thu 19 Nov'));

    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    expect(value.startFromDays).toHaveBeenCalledWith('allocation', {
      employeeId: OLENA,
      projectId: null,
      from: '2026-11-19',
      to: '2026-11-19',
      startsAtMinute: 540,
      estimateMinutes: 480,
    });
  });

  it('Space on a selected day moves to the menu without pressing «New allocation»', async () => {
    const value = editing();
    const user = renderGrid(value, people());
    dayButton('Mon 16 Nov').focus();
    await user.keyboard('{ArrowRight}{Shift>}{ArrowRight}{/Shift}');
    // As a browser does: keydown on the focused day, keyup on whatever has the focus then, which a
    // button turns into a click unless the keyup is cancelled.
    fireEvent.keyDown(dayButton('Wed 18 Nov'), { key: ' ' });
    const focused = document.activeElement;
    if (!(focused instanceof HTMLButtonElement)) throw new Error('no button focused');
    if (fireEvent.keyUp(focused, { key: ' ' })) focused.click();
    const menu = screen.getByRole('dialog', { name: 'Selected days' });
    expect(document.activeElement).toBe(
      within(menu).getByRole('button', { name: 'New allocation' }),
    );
    expect(value.startFromDays).not.toHaveBeenCalled();
    expect(dayButton('Tue 17 Nov').getAttribute('aria-pressed')).toBe('true');
    expect(dayButton('Wed 18 Nov').getAttribute('aria-pressed')).toBe('true');
  });

  it('Space selects a day', async () => {
    const value = editing();
    const user = renderGrid(value, people());
    dayButton('Mon 16 Nov').focus();
    await user.keyboard('{ArrowRight} ');
    expect(dayButton('Tue 17 Nov').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(dayButton('Tue 17 Nov'));
    expect(value.startFromDays).not.toHaveBeenCalled();
  });

  it('describes each selectable day with its state, as the cell reads it', () => {
    renderGrid(editing(), people());
    const cell = screen.getByRole('cell', { name: /^Iryna Bondar, Wed 18 Nov:/ });
    const state = cell.getAttribute('aria-label')?.replace(/^Iryna Bondar, Wed 18 Nov: /, '');
    expect(state).toMatch(/Overbooked/);
    const button = dayButton('Wed 18 Nov', 'Iryna Bondar');
    const describedBy = button.getAttribute('aria-describedby');
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe(state);
  });

  it('prefills the project of a by-project row, with the start and estimate of the selection (T19, AC-13)', async () => {
    const value = editing();
    const user = renderGrid(
      value,
      <ProjectDayGrid data={dayViewByPerson(dayViewFixture())} today={TODAY} />,
    );
    // Olena sits under Atlas CRM and under Annual leave: her Atlas row comes first.
    const [atlasRow] = screen.getAllByRole('button', {
      name: 'Select Tue 17 Nov for Olena Kovalenko',
    });
    if (!atlasRow) throw new Error('no Atlas row');
    await user.click(atlasRow);
    await user.click(
      within(screen.getByRole('dialog', { name: 'Selected days' })).getByRole('button', {
        name: 'New allocation',
      }),
    );
    expect(value.startFromDays).toHaveBeenCalledWith('allocation', {
      employeeId: OLENA,
      projectId: ATLAS.id,
      from: '2026-11-17',
      to: '2026-11-17',
      // Tuesday's working-day start and its 8 working hours, as on the person's own row.
      startsAtMinute: 540,
      estimateMinutes: 480,
    });
  });

  it('offers no selection on days before today', () => {
    renderGrid(editing({ today: '2026-11-18' }), people('2026-11-18'));
    expect(
      screen.queryByRole('button', { name: 'Select Tue 17 Nov for Olena Kovalenko' }),
    ).toBeNull();
    expect(dayButton('Wed 18 Nov').tabIndex).toBe(0);
  });
});

describe('clicking a bar (AC-10)', () => {
  it('opens the details of that allocation, then its edit form, for an editor (open question 12)', async () => {
    const value = editing();
    const user = renderGrid(value, people());
    await user.click(
      screen.getByRole('button', {
        name: 'Atlas CRM 28h estimate, Mon 16 Nov 09:00 – Wed 25 Nov 13:00. Open details',
      }),
    );
    const details = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    expect(within(details).getByRole('button', { name: 'History' })).toBeTruthy();
    await user.click(within(details).getByRole('button', { name: 'Edit' }));
    expect(value.open).toHaveBeenCalledWith({
      mode: 'edit',
      target: expect.objectContaining({
        employeeName: 'Olena Kovalenko',
        allocation: expect.objectContaining({ project: ATLAS }),
      }),
    });
  });

  it('keeps the details popover for leave, which is changed with «Book leave»', () => {
    renderGrid(editing(), people());
    expect(
      screen.getAllByRole('button', { name: /^Annual leave.*Open details$/ }).length,
    ).toBeGreaterThan(0);
  });
});

describe('a viewer without edit-allocations (AC-11)', () => {
  it('selects nothing and gets read-only details with leave redacted', async () => {
    const value = editing({ canEdit: false });
    const user = renderGrid(
      value,
      <PeopleDayGrid
        data={dayViewByPerson(dayViewFixture({ leaveReasons: false }))}
        today={TODAY}
      />,
    );
    expect(screen.queryByRole('button', { name: /^Select / })).toBeNull();
    expect(screen.queryByRole('button', { name: /Edit allocation$/ })).toBeNull();
    // Pressing a day does nothing.
    await user.click(screen.getByRole('cell', { name: /^Olena Kovalenko, Tue 17 Nov:/ }));
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(
      screen.getByRole('button', {
        name: 'Atlas CRM 28h estimate, Mon 16 Nov 09:00 – Wed 25 Nov 13:00. Open details',
      }),
    );
    const details = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    expect(within(details).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(details).queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(within(details).getByText('Start')).toBeTruthy();
    expect(within(details).getByText('Estimate')).toBeTruthy();
    await user.keyboard('{Escape}');

    const away = screen.getAllByRole('button', { name: /^Away.*Open details$/ })[0];
    if (!away) throw new Error('no leave bar');
    expect(away.textContent).not.toContain('Annual leave');
    await user.click(away);
    const leave = await screen.findByRole('dialog', { name: 'Away' });
    expect(leave.textContent).not.toContain('Annual leave');
    expect(within(leave).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(value.open).not.toHaveBeenCalled();
    expect(value.startFromDays).not.toHaveBeenCalled();
  });
});
