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

// What the holiday would move: counts only, the same for every caller (schedule-effort-allocations T09).
const confirm: HolidayActionResult = {
  ok: false,
  kind: 'confirm',
  reflow: { allocations: 5, people: 2 },
};

async function fill(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await screen.findByRole('dialog', { name: 'Add holiday' });
  await user.type(within(dialog).getByLabelText('Date'), '2026-12-25');
  await user.type(within(dialog).getByLabelText('Name'), 'Christmas Day');
  return dialog;
}

describe('HolidayAddDialog', () => {
  it('shows what the holiday will move instead of overbooked weeks, and adds only once confirmed (AC-27, T21)', async () => {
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
      within(impact).getByRole('heading', { name: 'Adding 25 Dec moves scheduled work' }),
    ).toBeTruthy();
    expect(within(impact).getByText('Christmas Day · Fri 25 Dec 2026')).toBeTruthy();
    expect(within(impact).getByText('5 allocations of 2 people will move')).toBeTruthy();
    expect(within(impact).getByRole('note').textContent).toBe(
      "Estimates stay the same: the work is laid out again over the new working time from 25 Dec on. Days before today don't move, and each moved allocation shows the change in its history.",
    );
    // No overbooking table any more (D-16).
    expect(within(impact).queryByRole('table')).toBeNull();
    expect(impact.textContent).not.toMatch(/overbooked|Allocations are not changed/);
    expect(onAdded).not.toHaveBeenCalled();
    expect(forms[0]!.get('confirm')).toBeNull();

    await user.click(within(impact).getByRole('button', { name: 'Add and move' }));
    await waitFor(() => expect(forms).toHaveLength(2));
    expect(forms[1]!.get('confirm')).toBe('true');
    expect(forms[1]!.get('holidayDate')).toBe('2026-12-25');
    expect(forms[1]!.get('name')).toBe('Christmas Day');
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('2026-12-25'));
  });

  it('says one allocation of one person in the singular', async () => {
    renderWithAction(<HolidayAddDialog open onOpenChange={() => {}} />, {
      ok: false,
      kind: 'confirm',
      reflow: { allocations: 1, people: 1 },
    });
    const user = userEvent.setup();
    const dialog = await fill(user);
    await user.click(within(dialog).getByRole('button', { name: 'Add holiday' }));
    const impact = await screen.findByRole('alertdialog');
    expect(within(impact).getByText('1 allocation of 1 person will move')).toBeTruthy();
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
