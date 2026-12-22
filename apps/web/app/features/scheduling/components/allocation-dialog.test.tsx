import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALLOCATION_MESSAGE,
  type AllocationActionResult,
  effortOf,
  type MoveValues,
  withEffort,
} from '../allocation';
import type { FilterOption } from '../board';
import { ATLAS, allocation, COBALT, W47, W48 } from '../test-data';
import { AllocationDialog, type AllocationDialogState, type Resource } from './allocation-dialog';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
// The form asks for its end before saving (T27); unless a test answers it, there is none.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: false })),
  );
});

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
  const onOpenChange = vi.fn();
  const Stub = createRoutesStub([
    {
      path: '/schedule',
      Component: () => (
        <AllocationDialog
          state={state}
          resources={[OLENA]}
          projects={projects}
          today={TODAY}
          onOpenChange={onOpenChange}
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
  return { forms, onDone, onOpenChange };
}

/**
 * Atlas CRM for Olena: Mon 16 Nov 09:00 + 80h «Discovery», ending Fri 27 Nov 17:00 (started before
 * today).
 */
const atlasForOlena = () => ({
  allocation: withEffort(
    {
      ...allocation(ATLAS, [
        [W47, 40],
        [W48, 40],
      ]),
      version: 3,
    },
    {
      startsOn: W47,
      startsAtMinute: 540,
      endsOn: '2026-11-27',
      endsAtMinute: 1020,
      estimateMinutes: 4800,
      title: 'Discovery',
    },
  ),
  employeeName: OLENA.fullName,
  employmentEnd: null,
});

const span = (startsOn: string, startsAtMinute: number, endsOn: string, endsAtMinute: number) => ({
  startsOn,
  startsAtMinute,
  endsOn,
  endsAtMinute,
});

/** Cobalt pushed back by the save. */
const cobaltShifted: MoveValues = {
  allocationId: '01933b8e-0000-7000-8000-000000000799',
  kind: 'shifted',
  projectId: COBALT.id,
  projectName: COBALT.name,
  title: 'Invoices',
  before: span('2026-11-25', 840, '2026-11-26', 780),
  after: span('2026-11-26', 540, '2026-11-26', 1020),
  touchesPast: false,
};

/** AC-01: Mon 23 Nov 10:00 + 20h over 09:00–17:00 → Mon 10–17, Tue 09–17, Wed 09–14. */
const createdMon10Plus20: AllocationActionResult = {
  ok: true,
  intent: 'create',
  allocationId: 'a1',
  saved: {
    span: span(W48, 600, '2026-11-25', 840),
    estimateMinutes: 1200,
    title: 'Login page',
    shifted: [cobaltShifted],
  },
};

const chooseProject = async (
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  name: string,
) => {
  await user.click(within(dialog).getByLabelText('Project'));
  await user.click(await screen.findByRole('option', { name }));
};

describe('AllocationDialog: create (schedule-effort-allocations D-01)', () => {
  it('saves Mon 10:00 + 20h with a title and shows the computed end «Wed 14:00» and what moved (AC-01, AC-16)', async () => {
    const { forms, onDone } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null },
      [createdMon10Plus20],
      [...OPEN, { id: 'closed', name: 'Old site', type: 'client', status: 'closed' }],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.click(within(dialog).getByLabelText('Project'));
    // Closed projects are not offered (AC-11).
    expect(screen.queryByRole('option', { name: 'Old site' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Atlas CRM' }));
    expect((within(dialog).getByLabelText('Start date') as HTMLInputElement).value).toBe(W48);
    await user.type(within(dialog).getByLabelText('Start time'), '10:00');
    await user.type(within(dialog).getByLabelText('Estimate (hours)'), '20');
    await user.type(within(dialog).getByLabelText('Title (optional)'), 'Login page');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));

    const saved = await within(dialog).findByRole('status');
    expect(within(saved).getByText('Allocation created')).toBeTruthy();
    expect(within(saved).getByText('Wed 14:00')).toBeTruthy();
    expect(within(saved).getByText('(25 Nov 2026)')).toBeTruthy();
    expect(within(saved).getByText('20h')).toBeTruthy();
    const moved = within(saved).getByRole('table', { name: 'Moved allocations' });
    const cobalt = within(moved).getByRole('row', { name: /Cobalt billing/ });
    expect(cobalt.textContent).toBe(
      'Cobalt billing · InvoicesWed 25 Nov, 14:00 – Thu 26 Nov, 13:00 →  to Thu 26 Nov, 09:00 – Thu 26 Nov, 17:00',
    );
    expect(onDone).not.toHaveBeenCalled();
    await user.click(within(saved).getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledWith('Allocated Olena Kovalenko to Atlas CRM.');

    expect(Object.fromEntries(forms[0]!)).toEqual({
      intent: 'create',
      employeeId: OLENA.id,
      projectId: ATLAS.id,
      projectName: ATLAS.name,
      startsOn: W48,
      startsAt: '10:00',
      estimate: '20',
      title: 'Login page',
    });
    // No mode was chosen: the api lays 20 h out by its estimate, over working days (D-06).
    expect(forms[0]!.has('byClock')).toBe(false);
  });

  it('asks for no end date, daily interval, rate or overbooking confirmation (D-16, AC-18)', async () => {
    renderDialog({ mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: '2026-12-04' }, []);
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    expect(within(dialog).queryByLabelText('End')).toBeNull();
    expect(within(dialog).queryByLabelText('End time')).toBeNull();
    expect(within(dialog).queryByLabelText('Time each working day')).toBeNull();
    expect(dialog.textContent).not.toMatch(/per day|per week|\brate\b|overbook|booked twice/i);
    const start = within(dialog).getByLabelText('Start time');
    const steps = [
      ...(document.getElementById(start.getAttribute('list') ?? '')?.querySelectorAll('option') ??
        []),
    ].map((o) => o.getAttribute('value'));
    expect(steps).toHaveLength(96);
    expect(steps.slice(0, 2)).toEqual(['00:00', '00:15']);
  });

  it('refuses a title over 200 characters before sending, under its field (AC-16)', async () => {
    const { forms } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null },
      [],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await chooseProject(user, dialog, 'Atlas CRM');
    await user.type(within(dialog).getByLabelText('Start time'), '09:00');
    await user.type(within(dialog).getByLabelText('Estimate (hours)'), '6');
    await user.click(within(dialog).getByLabelText('Title (optional)'));
    await user.paste('x'.repeat(201));
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    expect(within(dialog).getByRole('alert').textContent).toBe(ALLOCATION_MESSAGE.titleTooLong);
    expect(within(dialog).getByLabelText('Title (optional)').getAttribute('aria-invalid')).toBe(
      'true',
    );
    expect(forms).toHaveLength(0);
  });

  it('shows the rules the input breaks before sending (AC-09)', async () => {
    const { forms } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null },
      [],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.type(within(dialog).getByLabelText('Start time'), '13:10');
    await user.type(within(dialog).getByLabelText('Estimate (hours)'), '6.1');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    expect(
      within(dialog)
        .getAllByRole('alert')
        .map((a) => a.textContent),
    ).toEqual([
      ALLOCATION_MESSAGE.project,
      ALLOCATION_MESSAGE.startStep,
      ALLOCATION_MESSAGE.estimateStep,
    ]);
    expect(within(dialog).getByLabelText('Start time').getAttribute('aria-invalid')).toBe('true');
    expect(forms).toHaveLength(0);
  });

  it('says the permission is missing and nothing changed (AC-12)', async () => {
    renderDialog({ mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null }, [
      { ok: false, kind: 'error', error: ALLOCATION_MESSAGE.forbidden },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await chooseProject(user, dialog, 'Atlas CRM');
    await user.type(within(dialog).getByLabelText('Start time'), '09:00');
    await user.type(within(dialog).getByLabelText('Estimate (hours)'), '8');
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    expect(await within(dialog).findByText(ALLOCATION_MESSAGE.forbidden)).toBeTruthy();
  });
});

/** AC-06: moving Atlas into the past moves it and pulls Cobalt along. */
const pastChange: AllocationActionResult = {
  ok: false,
  kind: 'confirm-past',
  affected: [
    {
      allocationId: 'a-atlas',
      kind: 'changed',
      projectId: ATLAS.id,
      projectName: ATLAS.name,
      title: 'Discovery',
      before: span(W47, 540, '2026-11-27', 1020),
      after: span('2026-11-13', 540, '2026-11-26', 1020),
      touchesPast: true,
    },
    cobaltShifted,
  ],
};

describe('AllocationDialog: the end before saving (AC-01; open question 13)', () => {
  /** Answers the form's preview reads with `answer`, and records what they asked. */
  const stubPreview = (answer: object) => {
    const asked: URLSearchParams[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (href: string) => {
        asked.push(new URL(href, 'http://web.test').searchParams);
        return Response.json(answer);
      }),
    );
    return asked;
  };

  it('shows «Ends Wed 14:00» and what would move once the terms are typed, before saving', async () => {
    const asked = stubPreview({
      ok: true,
      endsOn: '2026-11-25',
      endsAtMinute: 840,
      shifted: [cobaltShifted],
      touchesPast: false,
    });
    const { forms } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null },
      [],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Atlas CRM' }));
    await user.type(within(dialog).getByLabelText('Start time'), '10:00');
    await user.type(within(dialog).getByLabelText('Estimate (hours)'), '20');

    const end = await waitFor(() => {
      const line = dialog.querySelector('[data-end-preview]');
      expect(line?.textContent).toContain('Wed 14:00');
      return line as HTMLElement;
    });
    expect(end.textContent).toBe('Ends Wed 14:00 (25 Nov 2026). 1 other allocation moves.');
    expect(end.getAttribute('aria-live')).toBe('polite');
    const last = asked.at(-1);
    expect(Object.fromEntries(last ?? [])).toEqual({
      preview: 'layout',
      employeeId: OLENA.id,
      projectId: ATLAS.id,
      startsOn: W48,
      startsAtMinute: '600',
      estimateMinutes: '1200',
    });
    // Nothing was saved.
    expect(forms).toHaveLength(0);
  });

  it('asks a change by its allocation, and says a change before today will ask to confirm', async () => {
    const asked = stubPreview({
      ok: true,
      endsOn: '2026-11-30',
      endsAtMinute: 1020,
      shifted: [],
      touchesPast: true,
    });
    const target = atlasForOlena();
    renderDialog({ mode: 'edit', target }, []);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    const estimate = within(dialog).getByLabelText('Estimate (hours)');
    await user.clear(estimate);
    await user.type(estimate, '88');
    await waitFor(() =>
      expect(dialog.querySelector('[data-end-preview]')?.textContent).toBe(
        'Ends Mon 17:00 (30 Nov 2026). Nothing else moves. Changes time before today: you will be asked to confirm.',
      ),
    );
    const last = Object.fromEntries(asked.at(-1) ?? []);
    expect(last).toMatchObject({
      allocationId: target.allocation.id,
      estimateMinutes: '5280',
    });
    expect(last).not.toHaveProperty('employeeId');
  });

  it('asks nothing while the terms are incomplete, and shows no end when the api gives none', async () => {
    const asked = stubPreview({ ok: false });
    renderDialog({ mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null }, []);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.type(within(dialog).getByLabelText('Estimate (hours)'), '20');
    await new Promise((resolve) => setTimeout(resolve, 400));
    // No project and no start time yet.
    expect(asked).toHaveLength(0);
    await user.click(within(dialog).getByLabelText('Project'));
    await user.click(await screen.findByRole('option', { name: 'Atlas CRM' }));
    await user.type(within(dialog).getByLabelText('Start time'), '10:00');
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(dialog.querySelector('[data-end-preview]')?.textContent).toBe('');
  });
});

describe('AllocationDialog: no mode on the form (planner-tracker D-10, AC-25, AC-26)', () => {
  const stubPreview = (answer: object) => {
    const asked: URLSearchParams[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (href: string) => {
        asked.push(new URL(href, 'http://web.test').searchParams);
        return Response.json(answer);
      }),
    );
    return asked;
  };

  it('offers no «Any time»: a create is previewed and sent without a mode, over working hours (AC-25)', async () => {
    const asked = stubPreview({
      ok: true,
      endsOn: '2026-11-24',
      endsAtMinute: 12 * 60,
      shifted: [],
      touchesPast: false,
    });
    const { forms } = renderDialog(
      { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null, projectId: ATLAS.id },
      [{ ok: true, intent: 'create', allocationId: 'a-new' }],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).queryByText(/Any time/)).toBeNull();
    await user.type(within(dialog).getByLabelText('Start time'), '20:00');
    await user.type(within(dialog).getByLabelText('Estimate (hours)'), '3');
    expect(within(dialog).getByText(/laid out over the person’s working hours/)).toBeTruthy();
    await waitFor(() =>
      expect(dialog.querySelector('[data-end-preview]')?.textContent).toContain('12:00'),
    );
    expect(asked.at(-1)?.has('byClock')).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(Object.fromEntries(forms[0]!)).toMatchObject({
      intent: 'create',
      startsAt: '20:00',
      estimate: '3',
    });
    expect(forms[0]!.has('byClock')).toBe(false);
  });

  describe('outside working time (owner, 2026-12-17)', () => {
    // Mon 23 Nov 20:00 + 3h: ordinary work would start Tue 09:00; by the clock it starts as asked.
    const stubBoth = () =>
      vi.stubGlobal(
        'fetch',
        vi.fn(async (href: string) => {
          const clock = new URL(href, 'http://web.test').searchParams.get('byClock') === 'true';
          return Response.json(
            clock
              ? {
                  ok: true,
                  startsOn: W48,
                  startsAtMinute: 20 * 60,
                  endsOn: W48,
                  endsAtMinute: 23 * 60,
                  shifted: [],
                  touchesPast: false,
                  byClock: true,
                }
              : {
                  ok: true,
                  startsOn: '2026-11-24',
                  startsAtMinute: 9 * 60,
                  endsOn: '2026-11-24',
                  endsAtMinute: 12 * 60,
                  shifted: [],
                  touchesPast: false,
                },
          );
        }),
      );

    const fillEvening = async () => {
      const user = userEvent.setup();
      const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
      await user.type(within(dialog).getByLabelText('Start time'), '20:00');
      await user.type(within(dialog).getByLabelText('Estimate (hours)'), '3');
      await waitFor(() => expect(dialog.querySelector('[data-outside-preview]')).not.toBeNull());
      await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
      return {
        user,
        choice: await screen.findByRole('alertdialog', { name: 'Outside working time' }),
      };
    };

    it('asks on save, and books it where asked by the clock', async () => {
      stubBoth();
      const { forms } = renderDialog(
        { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null, projectId: ATLAS.id },
        [{ ok: true, intent: 'create', allocationId: 'a-new' }],
      );
      const { user, choice } = await fillEvening();
      expect(forms).toHaveLength(0);
      expect(within(choice).getByText(/is outside Olena Kovalenko’s working time/)).toBeTruthy();
      await user.click(within(choice).getByRole('button', { name: /^Book at Mon 23 Nov, 20:00/ }));
      await waitFor(() => expect(forms).toHaveLength(1));
      expect(Object.fromEntries(forms[0]!)).toMatchObject({
        intent: 'create',
        startsAt: '20:00',
        byClock: 'true',
      });
    });

    it('asks even when saved before the previews answer', async () => {
      stubBoth();
      const { forms } = renderDialog(
        { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null, projectId: ATLAS.id },
        [{ ok: true, intent: 'create', allocationId: 'a-new' }],
      );
      const user = userEvent.setup();
      const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
      await user.type(within(dialog).getByLabelText('Start time'), '20:00');
      await user.type(within(dialog).getByLabelText('Estimate (hours)'), '3');
      await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
      expect(await screen.findByRole('alertdialog', { name: 'Outside working time' })).toBeTruthy();
      expect(forms).toHaveLength(0);
    });

    it('or moves it to the next working time as ordinary work', async () => {
      stubBoth();
      const { forms } = renderDialog(
        { mode: 'create', employeeId: OLENA.id, startsOn: W48, endsOn: null, projectId: ATLAS.id },
        [{ ok: true, intent: 'create', allocationId: 'a-new' }],
      );
      const { user, choice } = await fillEvening();
      await user.click(within(choice).getByRole('button', { name: /^Move to Tue 24 Nov, 09:00/ }));
      await waitFor(() => expect(forms).toHaveLength(1));
      expect(forms[0]!.has('byClock')).toBe(false);
    });
  });

  it('books «Switch to…» outside the working window by the clock, previewed and sent so (AC-26)', async () => {
    const asked = stubPreview({
      ok: true,
      endsOn: W48,
      endsAtMinute: 22 * 60 + 15,
      shifted: [],
      touchesPast: false,
      byClock: true,
    });
    const { forms } = renderDialog(
      {
        mode: 'create',
        employeeId: OLENA.id,
        startsOn: W48,
        endsOn: null,
        projectId: ATLAS.id,
        startsAtMinute: 20 * 60 + 15,
        byClock: true,
      },
      [{ ok: true, intent: 'create', allocationId: 'a-new' }],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New allocation' });
    await user.type(within(dialog).getByLabelText('Estimate (hours)'), '2');
    expect(within(dialog).getByText(/laid out by the clock from the start/)).toBeTruthy();
    await waitFor(() => expect(asked.at(-1)?.get('byClock')).toBe('true'));
    await user.click(within(dialog).getByRole('button', { name: 'Create allocation' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(Object.fromEntries(forms[0]!)).toMatchObject({ intent: 'create', byClock: 'true' });
  });

  it('keeps the mode of an allocation booked by the clock: says so, and sends none on save', async () => {
    const target = atlasForOlena();
    const byClock = {
      ...target,
      allocation: withEffort(target.allocation, {
        startsOn: W48,
        startsAtMinute: 18 * 60,
        endsOn: W48,
        endsAtMinute: 21 * 60,
        estimateMinutes: 180,
        title: 'Release',
        byClock: true,
      }),
    };
    const { forms } = renderDialog({ mode: 'edit', target: byClock }, [
      { ok: true, intent: 'change', allocationId: 'a-atlas' },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).getByText(/laid out by the clock from the start/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(Object.fromEntries(forms[0]!)).toMatchObject({ intent: 'change' });
    expect(forms[0]!.has('byClock')).toBe(false);
  });
});

describe('AllocationDialog: edit', () => {
  it('opens with the start, estimate and title, and the current end', async () => {
    renderDialog({ mode: 'edit', target: atlasForOlena() }, []);
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    const value = (label: string) =>
      (within(dialog).getByLabelText(label) as HTMLInputElement).value;
    expect(value('Start date')).toBe(W47);
    expect(value('Start time')).toBe('09:00');
    expect(value('Estimate (hours)')).toBe('80');
    expect(value('Title (optional)')).toBe('Discovery');
    // Started before today, and still editable (D-09).
    expect(within(dialog).getByLabelText('Start date').hasAttribute('readonly')).toBe(false);
    expect(within(dialog).getByText('Fri 17:00')).toBeTruthy();
  });

  it('lists every allocation a past change moves, then saves with confirmPast (AC-06, D-10)', async () => {
    const { forms, onDone } = renderDialog({ mode: 'edit', target: atlasForOlena() }, [
      pastChange,
      {
        ok: true,
        intent: 'change',
        allocationId: 'a-atlas',
        saved: {
          span: span('2026-11-13', 540, '2026-11-26', 1020),
          estimateMinutes: 4800,
          title: 'Discovery',
          shifted: [cobaltShifted],
        },
      },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    const start = within(dialog).getByLabelText('Start date');
    await user.clear(start);
    await user.type(start, '2026-11-13');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    expect(within(confirm).getByText(/moves 2 allocations/)).toBeTruthy();
    const table = within(confirm).getByRole('table', { name: 'Allocations that move' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      'Atlas CRM · DiscoveryMon 16 Nov, 09:00 – Fri 27 Nov, 17:00 →  to Fri 13 Nov, 09:00 – Thu 26 Nov, 17:00',
      'Cobalt billing · InvoicesWed 25 Nov, 14:00 – Thu 26 Nov, 13:00 →  to Thu 26 Nov, 09:00 – Thu 26 Nov, 17:00',
    ]);
    expect(forms[0]!.get('confirm')).toBeNull();
    expect(forms[0]!.get('version')).toBe('3');

    await user.click(within(confirm).getByRole('button', { name: 'Save changes' }));
    const saved = await within(dialog).findByRole('status');
    expect(within(saved).getByText('Thu 17:00')).toBeTruthy();
    expect(forms[1]!.get('confirm')).toBe('true');
    expect(Object.fromEntries(forms[1]!)).toMatchObject({
      intent: 'change',
      version: '3',
      startsOn: '2026-11-13',
      startsAt: '09:00',
      estimate: '80',
      title: 'Discovery',
    });
    await user.click(within(saved).getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledWith('Allocation saved for Olena Kovalenko on Atlas CRM.');
  });

  it('changes nothing when the past confirmation is cancelled (AC-06)', async () => {
    const { forms, onDone, onOpenChange } = renderDialog(
      { mode: 'edit', target: atlasForOlena() },
      [pastChange],
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
    expect(forms).toHaveLength(1);
    expect(forms[0]!.get('confirm')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('goes back to the form with the values kept', async () => {
    const { forms } = renderDialog({ mode: 'edit', target: atlasForOlena() }, [pastChange]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    const estimate = within(dialog).getByLabelText('Estimate (hours)');
    await user.clear(estimate);
    await user.type(estimate, '60');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    await user.click(within(confirm).getByRole('button', { name: 'Back to edit' }));
    expect((within(dialog).getByLabelText('Estimate (hours)') as HTMLInputElement).value).toBe(
      '60',
    );
    expect(forms).toHaveLength(1);
  });

  it('shows the other user’s values and re-applies at their version (AC-07b, AC-17)', async () => {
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
          endsOn: '2026-12-04',
          startsAtMinute: 600,
          endsAtMinute: 960,
          estimateMinutes: 6000,
          title: 'Discovery',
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
    const estimate = within(conflict).getByRole('row', { name: /Estimate/ });
    expect(estimate.textContent).toBe('Estimate100h80h');
    expect(estimate.getAttribute('data-differs')).toBe('true');
    const start = within(conflict).getByRole('row', { name: /Start/ });
    expect(start.textContent).toBe('Start2026-11-16 10:002026-11-16 09:00');
    expect(within(conflict).getByRole('row', { name: /Title/ }).hasAttribute('data-differs')).toBe(
      false,
    );
    expect(within(conflict).getByRole('row', { name: /End/ }).textContent).toBe(
      'End2026-12-04 16:00Computed on save',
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
          startsOn: [ALLOCATION_MESSAGE.startOutsideEmployment('2026-12-15')],
          estimate: [ALLOCATION_MESSAGE.terms.estimate_off_quarter_hour],
        },
      },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit allocation' });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(
      await within(dialog).findByText(
        'The start is outside the employment period — the last date to allocate is 15 Dec 2026.',
      ),
    ).toBeTruthy();
    expect(within(dialog).getByLabelText('Start date').getAttribute('aria-invalid')).toBe('true');
    expect(within(dialog).getByLabelText('Estimate (hours)').getAttribute('aria-invalid')).toBe(
      'true',
    );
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
  it('removes a started allocation whole, at the opened version (AC-05, AC-06)', async () => {
    const { forms, onDone } = renderDialog({ mode: 'remove', target: atlasForOlena() }, [
      { ok: true, intent: 'remove', outcome: 'deleted', endsOn: null },
    ]);
    const user = userEvent.setup();
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    expect(
      within(confirm).getByText(
        'The allocation will be deleted, days before today included. You’ll confirm what moves.',
      ),
    ).toBeTruthy();
    expect(within(confirm).getByText('It stays in the allocation history.')).toBeTruthy();
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith('Atlas CRM for Olena Kovalenko removed.'),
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

  it('says the logged time goes with it (owner, 2026-12-17)', async () => {
    const target = atlasForOlena();
    const logged = {
      ...target,
      allocation: withEffort(target.allocation, {
        ...effortOf(target.allocation),
        loggedMinutes: 90,
      }),
    };
    renderDialog({ mode: 'remove', target: logged }, []);
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    expect(within(confirm).getByText(/^Its logged time,/).textContent).toBe(
      'Its logged time, 1h 30m, will be deleted too.',
    );
  });

  it('says nothing of logged time when there is none', async () => {
    renderDialog({ mode: 'remove', target: atlasForOlena() }, []);
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    expect(within(confirm).queryByText(/logged time/)).toBeNull();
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

  it('lists what removing past time moves, then removes with confirmPast (AC-06)', async () => {
    const { forms } = renderDialog({ mode: 'remove', target: atlasForOlena() }, [
      pastChange,
      { ok: true, intent: 'remove', outcome: 'deleted', endsOn: null },
    ]);
    const user = userEvent.setup();
    const remove = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    await user.click(within(remove).getByRole('button', { name: 'Remove' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    expect(within(confirm).getAllByRole('row')).toHaveLength(3);
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(forms).toHaveLength(2));
    expect(forms[1]!.get('confirm')).toBe('true');
  });
});

describe('AllocationDialog: remove a split allocation as a whole (schedule-effort-allocations D-21, AC-24)', () => {
  const A1 = '01933b8e-0000-7000-8000-000000000611';
  const A3 = '01933b8e-0000-7000-8000-000000000613';
  /** A2 is the target; A1 before it and A3 after, each with its day and time. */
  const parts = (target: ReturnType<typeof atlasForOlena>) => [
    {
      allocationId: A1,
      version: 2,
      span: span('2026-11-09', 540, '2026-11-10', 1020),
      estimateMinutes: 960,
    },
    {
      allocationId: target.allocation.id,
      version: target.allocation.version,
      span: span('2026-11-16', 540, '2026-11-27', 1020),
      estimateMinutes: 4800,
    },
    {
      allocationId: A3,
      version: 1,
      span: span('2026-11-30', 540, '2026-11-30', 780),
      estimateMinutes: 240,
    },
  ];
  /** The `parts` the save carries for `parts(target)` (ruling 2026-12-09). */
  const listed = (target: ReturnType<typeof atlasForOlena>) =>
    `${A1}:2,${target.allocation.id}:${target.allocation.version},${A3}:1`;

  /**
   * The parts read answers `answers` in turn (the last one again after that); the hrefs asked
   * are collected.
   */
  const answerParts = (...answers: unknown[]) => {
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (href: string) => {
        if (!href.includes('parts=split')) return Response.json({ ok: false });
        asked.push(href);
        return Response.json(answers[Math.min(asked.length, answers.length) - 1]);
      }),
    );
    return asked;
  };

  it('offers «All 3 parts (100h)», chosen, listing each part, and «Only this part»', async () => {
    const target = atlasForOlena();
    const asked = answerParts({ ok: true, parts: parts(target) });
    renderDialog({ mode: 'remove', target }, []);
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    const all = await within(dialog).findByRole('radio', { name: /All 3 parts \(100h\)/ });
    expect((all as HTMLInputElement).checked).toBe(true);
    const only = within(dialog).getByRole('radio', { name: 'Only this part' });
    expect((only as HTMLInputElement).checked).toBe(false);
    expect(
      within(within(dialog).getByRole('list', { name: 'Parts' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Mon 9 Nov, 09:00 – Tue 10 Nov, 17:00 · 16h',
      'Mon 16 Nov, 09:00 – Fri 27 Nov, 17:00 · 80h (this part)',
      'Mon 30 Nov, 09:00 – Mon 30 Nov, 13:00 · 4h',
    ]);
    expect(asked).toContain(
      `/schedule/allocations?parts=split&allocationId=${target.allocation.id}`,
    );
  });

  it('removes all parts by default: the save carries scope=split', async () => {
    const target = atlasForOlena();
    answerParts({ ok: true, parts: parts(target) });
    const { forms, onDone } = renderDialog({ mode: 'remove', target }, [
      { ok: true, intent: 'remove', outcome: 'deleted', endsOn: null },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    await within(dialog).findByRole('radio', { name: /All 3 parts/ });
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith('All 3 parts of Atlas CRM for Olena Kovalenko removed.'),
    );
    expect(Object.fromEntries(forms[0]!)).toMatchObject({
      intent: 'remove',
      allocationId: target.allocation.id,
      version: '3',
      scope: 'split',
      parts: listed(target),
    });
  });

  it('keeps scope=split through the past-change confirmation (AC-06)', async () => {
    const target = atlasForOlena();
    answerParts({ ok: true, parts: parts(target) });
    const { forms } = renderDialog({ mode: 'remove', target }, [
      pastChange,
      { ok: true, intent: 'remove', outcome: 'deleted', endsOn: null },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    await within(dialog).findByRole('radio', { name: /All 3 parts/ });
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(forms).toHaveLength(2));
    expect(forms[1]!.get('scope')).toBe('split');
    expect(forms[1]!.get('parts')).toBe(listed(target));
    expect(forms[1]!.get('confirm')).toBe('true');
  });

  it('parts changed meanwhile: reads them again, shows the current ones, removes on confirm', async () => {
    const target = atlasForOlena();
    // Meanwhile A3 was split again: A3 shrank (version 2) and a new part A4 joined.
    const A4 = '01933b8e-0000-7000-8000-000000000614';
    const now = [
      ...parts(target).slice(0, 2),
      {
        allocationId: A3,
        version: 2,
        span: span('2026-11-30', 540, '2026-11-30', 660),
        estimateMinutes: 120,
      },
      {
        allocationId: A4,
        version: 1,
        span: span('2026-12-01', 540, '2026-12-01', 660),
        estimateMinutes: 120,
      },
    ];
    const asked = answerParts({ ok: true, parts: parts(target) }, { ok: true, parts: now });
    const { forms, onDone } = renderDialog({ mode: 'remove', target }, [
      {
        ok: false,
        kind: 'conflict',
        message: 'Marko Ivanov changed this allocation meanwhile',
        version: 4,
        changedBy: 'Marko Ivanov',
        changedAt: '2026-11-18T14:32:00.000Z',
        current: {
          projectName: 'Atlas CRM',
          startsOn: '2026-11-16',
          endsOn: '2026-11-27',
          startsAtMinute: 540,
          endsAtMinute: 1020,
          estimateMinutes: 4800,
          title: null,
        },
      },
      { ok: true, intent: 'remove', outcome: 'deleted', endsOn: null },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    await within(dialog).findByRole('radio', { name: /All 3 parts/ });
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    // Not the single allocation's conflict view: the same dialog, the parts read again.
    const again = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    expect(
      await within(again).findByText(
        'The parts changed meanwhile. These are the parts now; check them and remove again.',
      ),
    ).toBeTruthy();
    const all = await within(again).findByRole('radio', { name: /All 4 parts \(100h\)/ });
    expect((all as HTMLInputElement).checked).toBe(true);
    expect(asked).toHaveLength(2);
    expect(
      within(within(again).getByRole('list', { name: 'Parts' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Mon 9 Nov, 09:00 – Tue 10 Nov, 17:00 · 16h',
      'Mon 16 Nov, 09:00 – Fri 27 Nov, 17:00 · 80h (this part)',
      'Mon 30 Nov, 09:00 – Mon 30 Nov, 11:00 · 2h',
      'Tue 1 Dec, 09:00 – Tue 1 Dec, 11:00 · 2h',
    ]);
    expect(onDone).not.toHaveBeenCalled();

    await user.click(within(again).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith('All 4 parts of Atlas CRM for Olena Kovalenko removed.'),
    );
    expect(forms[1]!.get('parts')).toBe(
      `${A1}:2,${target.allocation.id}:${target.allocation.version},${A3}:2,${A4}:1`,
    );
    expect(forms[1]!.get('version')).toBe('4');
  });

  it('«Only this part» removes the one allocation, as before', async () => {
    const target = atlasForOlena();
    answerParts({ ok: true, parts: parts(target) });
    const { forms, onDone } = renderDialog({ mode: 'remove', target }, [
      { ok: true, intent: 'remove', outcome: 'deleted', endsOn: null },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    await user.click(await within(dialog).findByRole('radio', { name: 'Only this part' }));
    expect(
      within(dialog).getByText(
        'The allocation will be deleted, days before today included. You’ll confirm what moves.',
      ),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith('Atlas CRM for Olena Kovalenko removed.'),
    );
    expect(forms[0]!.get('scope')).toBeNull();
  });

  it('a never-split allocation, or one whose other parts are gone, keeps today’s dialog', async () => {
    const target = atlasForOlena();
    answerParts({ ok: true, parts: parts(target).slice(1, 2) });
    const { forms } = renderDialog({ mode: 'remove', target }, [
      { ok: true, intent: 'remove', outcome: 'deleted', endsOn: null },
    ]);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove allocation?' });
    await waitFor(() =>
      expect(
        (within(dialog).getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(within(dialog).queryByRole('radio')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(forms[0]!.get('scope')).toBeNull();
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

describe('AllocationDialog: quick actions on the booking under now (planner-tracker D-08)', () => {
  it('sends «Done now» as the new estimate as it opens, at the opened version, and says it', async () => {
    const target = atlasForOlena();
    const { forms, onDone } = renderDialog(
      { mode: 'estimate', target, estimateMinutes: 105, action: 'Done now' },
      [{ ok: true, intent: 'change', allocationId: 'a1' }],
    );
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(
        'Done now: Atlas CRM for Olena Kovalenko now has an estimate of 1.75h.',
      ),
    );
    expect(forms).toHaveLength(1);
    expect(Object.fromEntries(forms[0]!)).toMatchObject({
      intent: 'gesture',
      kind: 'end',
      allocationId: target.allocation.id,
      version: '3',
      estimateMinutes: '105',
    });
  });

  it('lists what a past change moves, then sends again with confirm (AC-06)', async () => {
    const { forms, onDone } = renderDialog(
      { mode: 'estimate', target: atlasForOlena(), estimateMinutes: 600, action: 'Add 1 hour' },
      [pastChange, { ok: true, intent: 'change', allocationId: 'a1' }],
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add 1 hour' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(forms[1]!.get('confirm')).toBe('true');
  });
});

describe('AllocationDialog: logged time (planner-tracker D-09)', () => {
  const log = (entries: Array<[number, number | null]>) => ({
    allocationId: 'a1',
    loggedMinutes: entries.reduce((sum, [from, to]) => sum + (to === null ? 0 : to - from), 0),
    runningSince: null,
    entries: entries.map(([from, to], i) => ({
      id: `01933b8e-0000-7000-8000-00000000090${i}`,
      startsAt: { date: TODAY, minute: from },
      endsAt: to === null ? null : { date: TODAY, minute: to },
      version: 1,
    })),
  });

  it('starts a timer as it opens and says what is logged', async () => {
    const { forms, onDone } = renderDialog(
      {
        mode: 'fact',
        target: atlasForOlena(),
        operation: { intent: 'timer-start' },
        action: 'Start timer',
      },
      [{ ok: true, intent: 'time', log: log([[540, 600]]) }],
    );
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(
        'Start timer: Atlas CRM for Olena Kovalenko has 1h logged.',
      ),
    );
    expect(Object.fromEntries(forms[0]!)).toMatchObject({ intent: 'timer-start' });
  });

  it('says why nothing was logged', async () => {
    renderDialog(
      {
        mode: 'fact',
        target: atlasForOlena(),
        operation: { intent: 'log-until-now', minutes: 30 },
        action: 'Add 30 minutes',
      },
      [{ ok: false, kind: 'error', error: 'This time is already logged on other work' }],
    );
    expect(await screen.findByText('This time is already logged on other work')).toBeTruthy();
  });

  it('lists the logged time, logs a span across midnight and removes one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ok: true, log: log([[540, 600]]) })),
    );
    const { forms } = renderDialog({ mode: 'time', target: atlasForOlena(), canEdit: true }, [
      {
        ok: true,
        intent: 'time',
        log: log([
          [540, 600],
          [1380, 1440],
        ]),
      },
      { ok: true, intent: 'time', log: log([[1380, 1440]]) },
    ]);
    const table = await screen.findByRole('table', { name: 'Logged time' });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('From'), '23:00');
    await user.type(screen.getByLabelText('To'), '01:00');
    await user.click(screen.getByRole('button', { name: 'Log time' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(Object.fromEntries(forms[0]!)).toMatchObject({
      intent: 'log-time',
      startsOn: TODAY,
      startsAt: '23:00',
      endsAt: '01:00',
    });
    expect(forms[0]!.get('endsOn')).not.toBe(TODAY);
    await waitFor(() =>
      expect(
        within(screen.getByRole('table', { name: 'Logged time' })).getAllByRole('row'),
      ).toHaveLength(3),
    );
    await user.click(screen.getAllByRole('button', { name: /^Remove / })[0]!);
    await waitFor(() => expect(forms).toHaveLength(2));
    expect(Object.fromEntries(forms[1]!)).toMatchObject({ intent: 'time-remove', version: '1' });
  });

  it('changes a logged span in place', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ok: true, log: log([[540, 600]]) })),
    );
    const { forms } = renderDialog({ mode: 'time', target: atlasForOlena(), canEdit: true }, [
      { ok: true, intent: 'time', log: log([[540, 630]]) },
    ]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Change / }));
    const row = screen.getByRole('form', { name: /^Change / });
    expect((within(row).getByLabelText('From') as HTMLInputElement).value).toBe('09:00');
    const to = within(row).getByLabelText('To');
    await user.clear(to);
    await user.type(to, '10:30');
    await user.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(Object.fromEntries(forms[0]!)).toMatchObject({
      intent: 'time-change',
      timeEntryId: '01933b8e-0000-7000-8000-000000000900',
      version: '1',
      startsOn: TODAY,
      startsAt: '09:00',
      endsOn: TODAY,
      endsAt: '10:30',
    });
    await waitFor(() => expect(screen.queryByRole('form', { name: /^Change / })).toBeNull());
    expect(screen.getByText('1h 30m')).toBeTruthy();
  });

  it('changes only the start of a running timer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ok: true, log: log([[540, null]]) })),
    );
    const { forms } = renderDialog({ mode: 'time', target: atlasForOlena(), canEdit: true }, [
      { ok: true, intent: 'time', log: log([[510, null]]) },
    ]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Change / }));
    const row = screen.getByRole('form', { name: /^Change / });
    expect(within(row).queryByLabelText('To')).toBeNull();
    const from = within(row).getByLabelText('From');
    await user.clear(from);
    await user.type(from, '08:30');
    await user.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(Object.fromEntries(forms[0]!)).toMatchObject({
      intent: 'time-change',
      startsAt: '08:30',
      endsOn: '',
    });
  });
});
