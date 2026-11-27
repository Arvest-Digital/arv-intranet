import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALLOCATION_MESSAGE, type AllocationActionResult } from '../allocation';
import type { FilterOption } from '../board';
import { ATLAS, allocation, COBALT, W47, W48 } from '../test-data';
import { AllocationDialog, type AllocationDialogState, type Resource } from './allocation-dialog';

afterEach(cleanup);

const TODAY = '2026-11-18';
const OLENA: Resource = {
  id: '01933b8e-0000-7000-8000-000000000301',
  fullName: 'Olena Kovalenko',
  team: 'Platform',
};
const OPEN: ReadonlyArray<FilterOption> = [
  { ...ATLAS, status: 'open' },
  { ...COBALT, status: 'open' },
];

/** Renders the dialog on /schedule, with the allocation action answering `answers` in turn. */
function renderDialog(
  state: AllocationDialogState,
  answers: AllocationActionResult[],
  projects: ReadonlyArray<FilterOption> = OPEN,
  actions: Pick<React.ComponentProps<typeof AllocationDialog>, 'onHistory' | 'onRemove'> = {},
) {
  const forms: FormData[] = [];
  const onDone = vi.fn();
  const Stub = createRoutesStub([
    {
      path: '/schedule',
      Component: () => (
        <AllocationDialog
          state={state}
          resources={[OLENA]}
          projects={projects}
          today={TODAY}
          onOpenChange={() => {}}
          onDone={onDone}
          {...actions}
        />
      ),
    },
    {
      path: '/schedule/allocations',
      action: async ({ request }) => {
        forms.push(await request.formData());
        return answers[Math.min(forms.length, answers.length) - 1] ?? null;
      },
    },
  ]);
  render(<Stub initialEntries={['/schedule']} />);
  return { forms, onDone };
}

/** Atlas CRM for Olena: 8h a day from W47 (started before today, so its start is locked). */
const atlasForOlena = () => ({
  allocation: {
    ...allocation(ATLAS, [
      [W47, 40],
      [W48, 40],
    ]),
    version: 3,
  },
  employeeName: OLENA.fullName,
  employmentEnd: null,
});

/** W48 over its own capacity: 48/40, no day over. */
const overbooked: AllocationActionResult = {
  ok: false,
  kind: 'confirm',
  days: [],
  weeks: [
    {
      weekStart: W48,
      capacityMinutes: 2400,
      allocatedMinutes: 2880,
      overMinutes: 480,
      overbookedDays: [],
      existingMinutes: 1920,
      changeMinutes: 960,
    },
  ],
  onLeave: [],
  overlaps: [],
};

/**
 * schedule-daily-view AC-06: Wednesday 25 Nov booked 16h of 8h while W48 totals 40/40 — the week is
 * named for its day, with no hours over of its own.
 */
const overbookedOnWednesday: AllocationActionResult = {
  ok: false,
  kind: 'confirm',
  days: [{ date: '2026-11-25', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 }],
  weeks: [
    {
      weekStart: W48,
      capacityMinutes: 2400,
      allocatedMinutes: 2400,
      overMinutes: 0,
      overbookedDays: ['2026-11-25'],
      existingMinutes: 1440,
      changeMinutes: 960,
    },
  ],
  onLeave: [],
  overlaps: [],
};

describe('AllocationDialog: create', () => {
  it('sends the person, open project, dates and daily times (AC-07, schedule-daily-view AC-23)', async () => {
    const { forms, onDone } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: '2026-12-04' },
      [{ ok: true, intent: 'create', allocationId: 'a1' }],
      [...OPEN, { id: 'closed', name: 'Old site', type: 'client', status: 'closed' }],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.click(within(dialog).getByLabelText('Project'));
    // Closed projects are not offered (AC-11).
    expect(screen.queryByRole('option', { name: 'Old site' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Cobalt billing' }));
    await user.type(within(dialog).getByLabelText('Start time'), '09:00');
    await user.type(within(dialog).getByLabelText('End time'), '13:00');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith('Allocated Olena Kovalenko to Cobalt billing.'),
    );
    // Saved: no confirm comes up (schedule-daily-view AC-08).
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(Object.fromEntries(forms[0]!)).toMatchObject({
      intent: 'create',
      employeeId: OLENA.id,
      projectId: COBALT.id,
      startsOn: W48,
      endsOn: '2026-12-04',
      startsAt: '09:00',
      endsAt: '13:00',
    });
    expect(forms[0]!.has('confirm')).toBe(false);
  });

  it('shows the rules the input breaks before sending (AC-09, schedule-daily-view AC-24)', async () => {
    const { forms } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: '2027-01-04', endsOn: null },
      [],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.type(within(dialog).getByLabelText('End'), '2026-12-31');
    await user.type(within(dialog).getByLabelText('Start time'), '13:10');
    await user.type(within(dialog).getByLabelText('End time'), '09:00');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    const text = within(dialog)
      .getAllByRole('alert')
      .map((a) => a.textContent);
    expect(text).toEqual([
      ALLOCATION_MESSAGE.project,
      'End date is before start date',
      'The end must be after the startTimes go in 15-minute steps',
    ]);
    expect(within(dialog).getByLabelText('Start time').getAttribute('aria-invalid')).toBe('true');
    // No hours per day for times the form refuses.
    expect(within(dialog).queryByText(/per day/)).toBeNull();
    expect(forms).toHaveLength(0);
  });

  it('asks for the end after the start, without saving (schedule-daily-view AC-24)', async () => {
    const { forms } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: '2026-11-27' },
      [],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Atlas CRM' }));
    await user.type(within(dialog).getByLabelText('Start time'), '09:00');
    await user.type(within(dialog).getByLabelText('End time'), '09:00');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('The end must be after the start');
    expect(forms).toHaveLength(0);
  });

  it('offers the start and end in 15-minute steps and shows hours per day and in total, with no rate (schedule-daily-view AC-23)', async () => {
    renderDialog({ mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: '2026-12-04' }, []);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    const start = within(dialog).getByLabelText('Start time');
    const end = within(dialog).getByLabelText('End time');
    const steps = (input: HTMLElement) =>
      [
        ...(document.getElementById(input.getAttribute('list') ?? '')?.querySelectorAll('option') ??
          []),
      ].map((o) => o.getAttribute('value'));
    expect(steps(start)).toHaveLength(96);
    expect(steps(start).slice(0, 2)).toEqual(['00:00', '00:15']);
    expect(steps(end).at(-1)).toBe('24:00');

    await user.type(start, '09:00');
    await user.type(end, '13:00');
    expect(within(dialog).getByText('4h per day · 10 weekdays · 40h in total')).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/per week|\brate\b/i);
  });

  it('says the permission is missing and nothing changed (AC-12)', async () => {
    renderDialog({ mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: '2026-12-04' }, [
      { ok: false, kind: 'error', error: ALLOCATION_MESSAGE.forbidden },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Atlas CRM' }));
    await user.type(within(dialog).getByLabelText('Start time'), '09:00');
    await user.type(within(dialog).getByLabelText('End time'), '17:00');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    expect(await within(dialog).findByText(ALLOCATION_MESSAGE.forbidden)).toBeTruthy();
  });
});

describe('AllocationDialog: edit', () => {
  it('lists the weeks over capacity and saves only once confirmed (AC-10)', async () => {
    const { forms, onDone } = renderDialog({ mode: 'edit', target: atlasForOlena() }, [
      overbooked,
      { ok: true, intent: 'change', allocationId: 'a1' },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    // Started before today: the start is locked and the change applies from today (AC-09b).
    expect(within(dialog).getByLabelText('Start').hasAttribute('readonly')).toBe(true);
    expect(within(dialog).getByText(/Changes apply from today \(18 Nov\)/)).toBeTruthy();
    expect(
      within(dialog).getByText('8h per day · 8 weekdays from today · 64h in total'),
    ).toBeTruthy();
    const end = within(dialog).getByLabelText('End time');
    await user.clear(end);
    await user.type(end, '19:00');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    const confirm = await screen.findByRole('alertdialog', { name: 'Olena will be overbooked' });
    expect(within(confirm).getByText(/This change makes 1 week worse\./)).toBeTruthy();
    expect(within(confirm).queryByRole('table', { name: 'Overbooked days' })).toBeNull();
    const weeks = within(confirm).getByRole('table', { name: 'Weeks' });
    const row = within(weeks).getByRole('row', { name: /W48/ });
    expect(row.textContent).toBe('W48 · 23 Nov48/40+8h—');
    expect(forms[0]!.get('confirm')).toBeNull();
    expect(forms[0]!.has('startsOn')).toBe(false);
    expect(forms[0]!.get('version')).toBe('3');

    await user.click(within(confirm).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(forms[1]!.get('confirm')).toBe('true');
    expect(forms[1]!.get('startsAt')).toBe('09:00');
    expect(forms[1]!.get('endsAt')).toBe('19:00');
  });

  it('shows the other user’s values and re-applies at their version (AC-07b)', async () => {
    const { forms } = renderDialog({ mode: 'edit', target: atlasForOlena() }, [
      {
        ok: false,
        kind: 'conflict',
        message: 'Marko Ivanov changed this allocation meanwhile',
        version: 4,
        changedBy: 'Marko Ivanov',
        changedAt: '2026-11-18T14:32:00.000Z',
        current: {
          projectName: 'Atlas CRM',
          startsOn: W47,
          endsOn: '2027-01-15',
          startsAtMinute: 600,
          endsAtMinute: 960,
        },
      },
      { ok: true, intent: 'change', allocationId: 'a1' },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    const conflict = await screen.findByRole('alertdialog', { name: 'Your changes weren’t saved' });
    expect(
      within(conflict).getByText(
        'Marko Ivanov changed this allocation at 14:32 while you were editing.',
      ),
    ).toBeTruthy();
    const end = within(conflict).getByRole('row', { name: /End/ });
    expect(end.textContent).toBe('End2027-01-152026-11-29');
    expect(end.getAttribute('data-differs')).toBe('true');
    expect(within(conflict).getByRole('row', { name: /Time/ }).textContent).toBe(
      'Time10:00–16:00 (6h/day)09:00–17:00 (8h/day)',
    );

    await user.click(within(conflict).getByRole('button', { name: 'Re-apply my changes' }));
    await waitFor(() => expect(forms).toHaveLength(2));
    expect(forms[1]!.get('version')).toBe('4');
  });

  it('puts the api’s rule errors under their fields (AC-09, AC-13)', async () => {
    renderDialog({ mode: 'edit', target: atlasForOlena() }, [
      {
        ok: false,
        kind: 'invalid',
        fieldErrors: {
          endsOn: [ALLOCATION_MESSAGE.outsideEmployment('2026-12-15')],
          time: [ALLOCATION_MESSAGE.rules.interval_off_quarter_hour],
        },
      },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(
      await within(dialog).findByText(
        'The range ends after the employment period — the last date to allocate is 15 Dec 2026.',
      ),
    ).toBeTruthy();
    expect(within(dialog).getByLabelText('End').getAttribute('aria-invalid')).toBe('true');
    expect(within(dialog).getByLabelText('Start time').getAttribute('aria-invalid')).toBe('true');
  });

  it('refuses to edit an allocation of a closed project (AC-11)', async () => {
    renderDialog({ mode: 'edit', target: atlasForOlena() }, [], [{ ...ATLAS, status: 'closed' }]);
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    expect(
      within(dialog).getByText(
        'Atlas CRM is closed and accepts no new, changed or removed allocations.',
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: 'Save changes' }).hasAttribute('disabled'),
    ).toBe(true);
  });
});

describe('AllocationDialog: remove', () => {
  it('ends a started allocation yesterday, at the opened version (AC-07a, AC-09b)', async () => {
    const { forms, onDone } = renderDialog({ mode: 'remove', target: atlasForOlena() }, [
      { ok: true, intent: 'remove', outcome: 'ended', endsOn: '2026-11-17' },
    ]);
    const user = userEvent.setup();
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    expect(
      within(confirm).getByText(
        'The allocation will end yesterday (17 Nov). Hours before today stay booked.',
      ),
    ).toBeTruthy();
    expect(within(confirm).getByText('It stays in the allocation history.')).toBeTruthy();
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith('Atlas CRM for Olena Kovalenko ends on 17 Nov 2026.'),
    );
    expect(Object.fromEntries(forms[0]!)).toMatchObject({ intent: 'remove', version: '3' });
  });

  it('deletes one that has not started', async () => {
    const target = atlasForOlena();
    const future = {
      ...target,
      allocation: {
        ...target.allocation,
        segments: [
          {
            startsOn: '2027-01-18',
            endsOn: '2027-01-29',
            startsAtMinute: 540,
            endsAtMinute: 1020,
          },
        ],
      },
    };
    renderDialog({ mode: 'remove', target: future }, []);
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    expect(within(confirm).getByText('The allocation will be deleted.')).toBeTruthy();
    expect(within(confirm).getByText(/09:00–17:00 \(8h\/day\) from 18 Jan 2027/)).toBeTruthy();
  });

  it('says the permission is missing (AC-12)', async () => {
    renderDialog({ mode: 'remove', target: atlasForOlena() }, [
      { ok: false, kind: 'error', error: ALLOCATION_MESSAGE.forbidden },
    ]);
    const user = userEvent.setup();
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    expect(await within(confirm).findByText(ALLOCATION_MESSAGE.forbidden)).toBeTruthy();
  });
});

describe('AllocationDialog: overbooked days (schedule-daily-view AC-06)', () => {
  it('names Wednesday +8h and the week 40/40 with its day, never «+0h», then saves once confirmed', async () => {
    const { forms, onDone } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: '2026-11-25', endsOn: '2026-11-26' },
      [overbookedOnWednesday, { ok: true, intent: 'create', allocationId: 'a1' }],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Cobalt billing' }));
    await user.type(within(dialog).getByLabelText('Start time'), '09:00');
    await user.type(within(dialog).getByLabelText('End time'), '17:00');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));

    const confirm = await screen.findByRole('alertdialog', { name: 'Olena will be overbooked' });
    expect(confirm.getAttribute('aria-describedby')).toBeTruthy();
    expect(
      within(confirm).getByText(
        'This change makes 1 day and 1 week worse. Only what this change makes worse is listed.',
      ),
    ).toBeTruthy();
    expect(
      within(confirm).getByText(
        'Cobalt billing · 09:00–17:00 (8h/day) · Wed 25 Nov – Thu 26 Nov · Olena Kovalenko',
      ),
    ).toBeTruthy();
    const days = within(confirm).getByRole('table', { name: 'Overbooked days' });
    expect(within(days).getByRole('row', { name: /Wed 25 Nov/ }).textContent).toBe(
      'Wed 25 Nov8h16h+8h',
    );
    const weeks = within(confirm).getByRole('table', { name: 'Weeks' });
    expect(within(weeks).getByRole('row', { name: /W48/ }).textContent).toBe(
      'W48 · 23 Nov40/40—Wed',
    );
    expect(confirm.textContent).not.toContain('+0h');
    expect(forms[0]!.has('confirm')).toBe(false);

    // design V3: the availability chart keeps the hours already booked and this change's apart,
    // and marks the week's overbooked day.
    const chart = within(confirm).getByRole('list', { name: 'Availability · Olena Kovalenko' });
    expect(within(chart).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(chart).getByText('W48: 24h booked, 16h this change, 40 of 40h, overbooked on Wed'),
    ).toBeTruthy();

    await user.click(within(confirm).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(forms[1]!.get('confirm')).toBe('true');
  });

  it('charts a week over by its total: booked and this change apart, no day marked (design V3)', async () => {
    renderDialog({ mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: '2026-11-29' }, [
      overbooked,
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Cobalt billing' }));
    await user.type(within(dialog).getByLabelText('Start time'), '09:00');
    await user.type(within(dialog).getByLabelText('End time'), '13:00');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));

    const confirm = await screen.findByRole('alertdialog', { name: 'Olena will be overbooked' });
    const chart = within(confirm).getByRole('list', { name: 'Availability · Olena Kovalenko' });
    expect(within(chart).getByText('W48: 32h booked, 16h this change, 48 of 40h')).toBeTruthy();
  });
});

describe('AllocationDialog: booked twice (schedule-daily-view AC-25)', () => {
  /** Olena has Atlas CRM 09:00–13:00 all next week; Cobalt billing on Tuesday 11:00–12:00 overlaps. */
  const tuesday = {
    date: '2026-11-24',
    startMinute: 660,
    endMinute: 720,
    projects: ['Atlas CRM', 'Cobalt billing'],
  } as const;
  const bookedTwice: AllocationActionResult = {
    ok: false,
    kind: 'confirm',
    days: [],
    weeks: [],
    onLeave: [],
    overlaps: [tuesday],
  };

  it('names the day, the time and both projects, and saves only once confirmed', async () => {
    const { forms, onDone } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: '2026-11-24', endsOn: '2026-11-24' },
      [bookedTwice, { ok: true, intent: 'create', allocationId: 'a1' }],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Cobalt billing' }));
    await user.type(within(dialog).getByLabelText('Start time'), '11:00');
    await user.type(within(dialog).getByLabelText('End time'), '12:00');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));

    const confirm = await screen.findByRole('alertdialog', { name: 'Olena will be booked twice' });
    expect(
      within(confirm).getByText(
        'Olena will be booked twice on 1 day. Only what this change makes worse is listed.',
      ),
    ).toBeTruthy();
    const twice = within(confirm).getByRole('table', { name: 'Booked twice' });
    expect(within(twice).getByRole('row', { name: /Tue 24 Nov/ }).textContent).toBe(
      'Tue 24 Nov11:00–12:00Atlas CRM · Cobalt billing',
    );
    expect(within(confirm).queryByRole('table', { name: 'Overbooked days' })).toBeNull();
    expect(forms[0]!.has('confirm')).toBe(false);

    await user.click(within(confirm).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(forms[1]!.get('confirm')).toBe('true');
  });

  it('lists the overlap in the same warning as the overbooked days and weeks', async () => {
    renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: '2026-11-25', endsOn: '2026-11-26' },
      [{ ...overbookedOnWednesday, overlaps: [tuesday] } as AllocationActionResult],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Cobalt billing' }));
    await user.type(within(dialog).getByLabelText('Start time'), '09:00');
    await user.type(within(dialog).getByLabelText('End time'), '17:00');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));

    const confirm = await screen.findByRole('alertdialog', { name: 'Olena will be overbooked' });
    expect(
      within(confirm).getByText(
        'This change makes 1 day and 1 week worse. Olena will be booked twice on 1 day. Only what this change makes worse is listed.',
      ),
    ).toBeTruthy();
    expect(within(confirm).getByRole('table', { name: 'Overbooked days' })).toBeTruthy();
    expect(within(confirm).getByRole('table', { name: 'Booked twice' })).toBeTruthy();
  });
});

describe('History and Remove in the edit form (schedule-daily-view AC-10)', () => {
  it('offers both for an allocation being edited and hands over its target', async () => {
    const onHistory = vi.fn();
    const onRemove = vi.fn();
    const target = atlasForOlena();
    renderDialog({ mode: 'edit', target }, [], OPEN, { onHistory, onRemove });
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    const user = userEvent.setup();
    await user.click(within(dialog).getByRole('button', { name: 'History' }));
    expect(onHistory).toHaveBeenCalledWith(target);
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(onRemove).toHaveBeenCalledWith(target);
  });

  it('offers neither when creating', async () => {
    renderDialog({ mode: 'create', employeeId: null, startsOn: null, endsOn: null }, [], OPEN, {
      onHistory: vi.fn(),
      onRemove: vi.fn(),
    });
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    expect(within(dialog).queryByRole('button', { name: 'History' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Remove' })).toBeNull();
  });
});
