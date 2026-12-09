import { WORKING_DAY_START_RULE } from '@arv/contracts/org';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { type EmployeeRecordActionResult, RULE_MESSAGE } from '../employee-record';
import { kateryna, logins, olena, teams } from '../test-data';
import { EmployeeRecordDialog } from './employee-record-dialog';

afterEach(cleanup);

/** Renders `ui` on a route whose action records each submitted form and answers in turn. */
function renderWithAction(ui: React.ReactNode, ...answers: EmployeeRecordActionResult[]) {
  const forms: FormData[] = [];
  const Stub = createRoutesStub([
    {
      path: PATHS.people,
      Component: () => ui,
      action: async ({ request }) => {
        forms.push(await request.formData());
        return answers[Math.min(forms.length, answers.length) - 1];
      },
    },
  ]);
  render(<Stub initialEntries={[PATHS.people]} />);
  return forms;
}

const saved: EmployeeRecordActionResult = {
  ok: true,
  id: olena.id,
  fullName: olena.fullName,
  employmentEnd: null,
};

const dialogProps = { teams, logins, open: true, onOpenChange: () => {} };

describe('EmployeeRecordDialog', () => {
  it('posts a new record with its working days, and shows the capacity (AC-19a, AC-19)', async () => {
    const onSaved = vi.fn();
    const forms = renderWithAction(
      <EmployeeRecordDialog {...dialogProps} onSaved={onSaved} />,
      saved,
    );
    const user = userEvent.setup();

    const dialog = await screen.findByRole('dialog', { name: 'New employee record' });
    await user.type(within(dialog).getByLabelText('Full name'), 'Nadiia Moroz');
    await user.type(within(dialog).getByLabelText('Contract hours per week'), '24');
    // Mon–Fri by default; leave Mon–Wed.
    await user.click(within(dialog).getByRole('button', { name: 'Thu' }));
    await user.click(within(dialog).getByRole('button', { name: 'Fri' }));
    expect(within(dialog).getByText('8h')).toBeTruthy();
    expect(within(dialog).getByText('24h')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Create record' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(forms[0]!.get('intent')).toBe('create');
    expect(forms[0]!.get('fullName')).toBe('Nadiia Moroz');
    expect(forms[0]!.get('contractHours')).toBe('24');
    expect(forms[0]!.getAll('workingDay')).toEqual(['1', '2', '3']);
    expect(forms[0]!.get('teamId')).toBe('none');
    expect(forms[0]!.get('userId')).toBe('none');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
  });

  it('shows each broken rule under its field (AC-20)', async () => {
    renderWithAction(<EmployeeRecordDialog {...dialogProps} record={kateryna} />, {
      ok: false,
      kind: 'invalid',
      fieldErrors: {
        contractHours: RULE_MESSAGE.contractHours,
        workingDays: RULE_MESSAGE.workingDays,
        employmentEnd: RULE_MESSAGE.endBeforeStart,
      },
    });
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit employee record' });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    const hours = within(dialog).getByLabelText('Contract hours per week');
    await waitFor(() => expect(hours.getAttribute('aria-invalid')).toBe('true'));
    expect(document.getElementById(hours.getAttribute('aria-describedby')!)!.textContent).toBe(
      RULE_MESSAGE.contractHours,
    );
    const end = within(dialog).getByLabelText(/Employment end/);
    expect(document.getElementById(end.getAttribute('aria-describedby')!)!.textContent).toBe(
      RULE_MESSAGE.endBeforeStart,
    );
    const days = within(dialog).getByRole('group', { name: 'Working days' });
    expect(document.getElementById(days.getAttribute('aria-describedby')!)!.textContent).toBe(
      RULE_MESSAGE.workingDays,
    );
    // Still open: nothing was saved.
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('says which record a login is already linked to (AC-19b)', async () => {
    const message = RULE_MESSAGE.loginLinked('Marko Ivanov');
    renderWithAction(<EmployeeRecordDialog {...dialogProps} record={kateryna} />, {
      ok: false,
      kind: 'invalid',
      fieldErrors: { userId: message },
    });
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toBe(message);
    const login = within(dialog).getByLabelText('Linked intranet login');
    expect(login.getAttribute('aria-invalid')).toBe('true');
  });

  it('shows what the save will move instead of overbooked weeks and resubmits the same form with confirm (AC-19c, T21)', async () => {
    const onSaved = vi.fn();
    const forms = renderWithAction(
      <EmployeeRecordDialog {...dialogProps} record={olena} onSaved={onSaved} />,
      { ok: false, kind: 'confirm', reflow: { allocations: 3, people: 1 } },
      saved,
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit employee record' });
    const hours = within(dialog).getByLabelText('Contract hours per week');
    await user.clear(hours);
    await user.type(hours, '24');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    expect(await within(dialog).findByText('Saving moves scheduled work')).toBeTruthy();
    expect(
      within(dialog).getByText('Olena Kovalenko · contract hours 40h → 24h per week'),
    ).toBeTruthy();
    expect(within(dialog).getByText('3 allocations of 1 person will move')).toBeTruthy();
    expect(within(dialog).getByRole('note').textContent).toBe(
      "Estimates stay the same: the work is laid out again over the new working time from today on. Days before today don't move, and each moved allocation shows the change in its history.",
    );
    // No overbooking table any more (D-16).
    expect(within(dialog).queryByRole('table')).toBeNull();
    expect(dialog.textContent).not.toMatch(/overbooked|Allocations are not changed/);
    expect(forms[0]!.get('confirm')).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Save and move' }));
    await waitFor(() => expect(forms).toHaveLength(2));
    expect(forms[1]!.get('confirm')).toBe('true');
    expect(forms[1]!.get('version')).toBe('3');
    expect(forms[1]!.get('contractHours')).toBe('24');
    expect(forms[1]!.get('employeeRecordId')).toBe(olena.id);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
  });

  it('says a new employment end trims the work after it (AC-08, T21)', async () => {
    renderWithAction(<EmployeeRecordDialog {...dialogProps} record={olena} />, {
      ok: false,
      kind: 'confirm',
      reflow: { allocations: 2, people: 1 },
    });
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit employee record' });
    await user.type(within(dialog).getByLabelText(/^Employment end/), '2026-12-15');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    expect(await within(dialog).findByText('2 allocations of 1 person will move')).toBeTruthy();
    expect(within(dialog).getByRole('note').textContent).toContain(
      'Work after the employment end is trimmed at that date.',
    );
  });

  it('goes back to the form from the confirmation without saving (AC-19c)', async () => {
    const forms = renderWithAction(<EmployeeRecordDialog {...dialogProps} record={olena} />, {
      ok: false,
      kind: 'confirm',
      reflow: { allocations: 1, people: 1 },
    });
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Back' }));

    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeTruthy();
    expect(forms).toHaveLength(1);
  });

  it('shows the values someone saved meanwhile and edits on top of them', async () => {
    // 32h / 5 from 09:00: the api's window end is 09:00 + 6 h 24 min + the reserve hour.
    const current = { ...olena, version: 4, contractMinutes: 1920, workingDayEndMinute: 984 };
    const forms = renderWithAction(
      <EmployeeRecordDialog {...dialogProps} record={olena} />,
      { ok: false, kind: 'conflict', error: 'Marko Ivanov changed this record meanwhile', current },
      saved,
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    expect(
      await within(dialog).findByText('Marko Ivanov changed this record meanwhile. Their values:'),
    ).toBeTruthy();
    expect(within(dialog).getByText('32h per week')).toBeTruthy();
    // The record row reads the window end as the api gives it (working-day-lunch AC-01).
    expect(within(dialog).getByText('09:00–16:24')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Edit their version' }));

    const hours = within(dialog).getByLabelText('Contract hours per week') as HTMLInputElement;
    expect(hours.value).toBe('32');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(forms).toHaveLength(2));
    expect(forms[1]!.get('version')).toBe('4');
  });

  it('starts a new record at 09:00 and shows working hours as start plus daily capacity plus the reserve hour (AC-27, AC-27b; working-day-lunch AC-01)', async () => {
    const forms = renderWithAction(<EmployeeRecordDialog {...dialogProps} />, saved);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New employee record' });
    await user.type(within(dialog).getByLabelText('Full name'), 'Nadiia Moroz');
    // 20h over Mon–Fri: 4h a day and the reserve hour, 09:00–14:00.
    const hours = within(dialog).getByLabelText('Contract hours per week');
    await user.type(hours, '20');
    expect(within(dialog).getByText('09:00–14:00')).toBeTruthy();
    // 32h over Mon–Fri: 6 h 24 min a day, so the working day ends off a 15-minute step.
    await user.clear(hours);
    await user.type(hours, '32');

    const start = within(dialog).getByLabelText('Working day starts');
    expect(start.textContent).toContain('09:00');
    expect(within(dialog).getByText('09:00–16:24')).toBeTruthy();
    // No lunch, break or reserve field (working-day-lunch AC-11).
    expect(within(dialog).queryByLabelText(/lunch|break|reserve/i)).toBeNull();

    // The choices are the day's 15-minute steps.
    await user.click(start);
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(options).toHaveLength(96);
    expect(options.slice(0, 3)).toEqual(['00:00', '00:15', '00:30']);
    expect(options.at(-1)).toBe('23:45');
    expect(options).not.toContain('09:10');
    await user.click(screen.getByRole('option', { name: '09:00' }));

    await user.click(within(dialog).getByRole('button', { name: 'Create record' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(forms[0]!.get('workingDayStart')).toBe('09:00');
  });

  it('moves the working hours with the start, keeping capacity and allocations (AC-27)', async () => {
    const forms = renderWithAction(<EmployeeRecordDialog {...dialogProps} record={olena} />, saved);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit employee record' });
    // 40h / 5 from 09:00: 09:00–18:00 (working-day-lunch AC-01).
    expect(within(dialog).getByText('09:00–18:00')).toBeTruthy();
    expect(
      within(dialog).queryByText(
        'Work from today on is laid out again over the new hours. Start times stay.',
      ),
    ).toBeNull();

    await user.click(within(dialog).getByLabelText('Working day starts'));
    await user.click(await screen.findByRole('option', { name: '08:00' }));

    expect(within(dialog).getByText('08:00–17:00')).toBeTruthy();
    expect(within(dialog).getByText('8h')).toBeTruthy();
    expect(within(dialog).getByText('40h')).toBeTruthy();
    expect(
      within(dialog).getByText(
        'Work from today on is laid out again over the new hours. Start times stay.',
      ),
    ).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(forms[0]!.get('workingDayStart')).toBe('08:00');
  });

  it('shows the refusal of a working day ending after 24:00 under the start (AC-27b)', async () => {
    renderWithAction(<EmployeeRecordDialog {...dialogProps} record={olena} />, {
      ok: false,
      kind: 'invalid',
      fieldErrors: { workingDayStart: WORKING_DAY_START_RULE },
    });
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Working day starts'));
    await user.click(await screen.findByRole('option', { name: '17:00' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    const start = within(dialog).getByLabelText('Working day starts');
    await waitFor(() => expect(start.getAttribute('aria-invalid')).toBe('true'));
    expect(document.getElementById(start.getAttribute('aria-describedby')!)!.textContent).toBe(
      WORKING_DAY_START_RULE,
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('keeps the login as it is when the access list cannot be read', async () => {
    const forms = renderWithAction(
      <EmployeeRecordDialog {...dialogProps} logins={null} record={olena} />,
      saved,
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText('Linked intranet login') as HTMLInputElement).value).toBe(
      'Linked',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(forms[0]!.has('userId')).toBe(false);
  });
});
