import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { HOLIDAY_MESSAGE, type HolidayActionResult } from '../holiday';
import { HolidayAddDialog } from './holiday-add-dialog';

afterEach(cleanup);

function renderWithAction(ui: React.ReactNode, ...answers: HolidayActionResult[]) {
  const forms: FormData[] = [];
  const Stub = createRoutesStub([
    {
      path: PATHS.holidays,
      Component: () => ui,
      action: async ({ request }) => {
        forms.push(await request.formData());
        return answers[Math.min(forms.length, answers.length) - 1];
      },
    },
  ]);
  render(<Stub initialEntries={[PATHS.holidays]} />);
  return forms;
}

const confirm: HolidayActionResult = {
  ok: false,
  kind: 'confirm',
  weeks: [
    // 34/32 with Thursday 2h over; the 4h booked on the Friday lapse with the holiday (design V3).
    {
      employeeId: 'e2',
      employeeName: 'Marko Ivanov',
      weekStart: '2026-12-21',
      allocatedMinutes: 2040,
      capacityMinutes: 1920,
      overMinutes: 120,
      overbookedDays: ['2026-12-24'],
      daysOver: [
        { date: '2026-12-24', capacityMinutes: 480, allocatedMinutes: 600, overMinutes: 120 },
      ],
      daysLost: [{ date: '2026-12-25', reason: 'public_holiday', bookedMinutes: 240 }],
    },
    // Already at 32/32, only Thursday over: 0 hours over of its own (schedule-daily-view AC-07).
    {
      employeeId: 'e3',
      employeeName: 'Olena Kovalenko',
      weekStart: '2026-12-21',
      allocatedMinutes: 1920,
      capacityMinutes: 1920,
      overMinutes: 0,
      overbookedDays: ['2026-12-24'],
      daysOver: [
        { date: '2026-12-24', capacityMinutes: 480, allocatedMinutes: 720, overMinutes: 240 },
      ],
      daysLost: [],
    },
  ],
};

async function fill(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await screen.findByRole('dialog', { name: 'Add holiday' });
  await user.type(within(dialog).getByLabelText('Date'), '2026-12-25');
  await user.type(within(dialog).getByLabelText('Name'), 'Christmas Day');
  return dialog;
}

describe('HolidayAddDialog', () => {
  it('lists the weeks it would overbook and adds only once confirmed (AC-27, AC-19c)', async () => {
    const onAdded = vi.fn();
    const forms = renderWithAction(
      <HolidayAddDialog open onOpenChange={() => {}} onAdded={onAdded} />,
      confirm,
      { ok: true, intent: 'add', holidayDate: '2026-12-25' },
    );
    const user = userEvent.setup();
    const dialog = await fill(user);
    expect(within(dialog).getByText('Fri 25 Dec 2026')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Add holiday' }));

    const impact = await screen.findByRole('alertdialog');
    expect(
      within(impact).getByRole('heading', {
        name: 'Adding 25 Dec makes these days and weeks overbooked or worse',
      }),
    ).toBeTruthy();
    const rows = within(impact)
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.textContent);
    // Each week's allocated of capacity, its own hours over («—» when within capacity), and per-day
    // notes: hours over and the booked holiday (schedule-daily-view AC-07, design V3).
    expect(rows).toEqual([
      'Marko IvanovW52 · 21 Dec34/32+2hThu 24 Dec (+2h)Fri 25 Dec — public holiday, 4h booked',
      'Olena KovalenkoW52 · 21 Dec32/32—Thu 24 Dec (+4h)',
    ]);
    expect(
      within(impact).getByText(
        'Christmas Day · Fri 25 Dec 2026 lowers capacity in W52 for everyone who works Fridays. These days and weeks would become overbooked.',
      ),
    ).toBeTruthy();
    expect(impact.textContent).not.toContain('+0h');
    expect(within(impact).getByText('Allocations are not changed.')).toBeTruthy();
    expect(onAdded).not.toHaveBeenCalled();
    expect(forms[0]!.get('confirm')).toBeNull();

    await user.click(within(impact).getByRole('button', { name: 'Add anyway' }));
    await waitFor(() => expect(forms).toHaveLength(2));
    expect(forms[1]!.get('confirm')).toBe('true');
    expect(forms[1]!.get('holidayDate')).toBe('2026-12-25');
    expect(forms[1]!.get('name')).toBe('Christmas Day');
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('2026-12-25'));
  });

  it('lists the weeks and days without figures for a caller who may not see employment ends (QG-2)', async () => {
    // The api withholds allocated, capacity, per-day hours and lost days from a holiday keeper who
    // does not manage employee records.
    const bare: HolidayActionResult = {
      ok: false,
      kind: 'confirm',
      weeks: [
        {
          employeeId: 'e2',
          employeeName: 'Marko Ivanov',
          weekStart: '2026-12-21',
          overMinutes: 120,
          overbookedDays: ['2026-12-24'],
        },
        {
          employeeId: 'e3',
          employeeName: 'Olena Kovalenko',
          weekStart: '2026-12-21',
          overMinutes: 0,
          overbookedDays: ['2026-12-24'],
        },
      ],
    };
    renderWithAction(<HolidayAddDialog open onOpenChange={() => {}} />, bare);
    const user = userEvent.setup();
    const dialog = await fill(user);
    await user.click(within(dialog).getByRole('button', { name: 'Add holiday' }));

    const impact = await screen.findByRole('alertdialog');
    expect(
      within(impact)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Resource', 'Week', 'Over', 'Overbooked days']);
    expect(
      within(impact)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual(['Marko IvanovW52 · 21 Dec+2hThu 24 Dec', 'Olena KovalenkoW52 · 21 Dec—Thu 24 Dec']);
    expect(impact.textContent).not.toMatch(/h booked|Allocated/);
    expect(within(impact).getByRole('button', { name: 'Add anyway' })).toBeTruthy();
  });

  it('goes back to the form without adding', async () => {
    const forms = renderWithAction(<HolidayAddDialog open onOpenChange={() => {}} />, confirm);
    const user = userEvent.setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Add holiday' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Back' }),
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByLabelText('Name')).toBeTruthy();
    expect(forms).toHaveLength(1);
  });

  it('shows a date already on the list under the date', async () => {
    renderWithAction(<HolidayAddDialog open onOpenChange={() => {}} />, {
      ok: false,
      kind: 'invalid',
      fieldErrors: { holidayDate: HOLIDAY_MESSAGE.duplicate('2026-12-25') },
    });
    const user = userEvent.setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Add holiday' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      '2026-12-25 is already a public holiday',
    );
    expect(screen.getByLabelText('Date').getAttribute('aria-invalid')).toBe('true');
  });
});
