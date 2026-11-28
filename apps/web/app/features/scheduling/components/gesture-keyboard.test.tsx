import type { GestureOutcome, GestureOutcomeTable } from '@arv/contracts/scheduling';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub, data } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { ALLOCATION_MESSAGE } from '../allocation';
import { dayViewFixture } from '../test-data';
import { type AllocationEditing, AllocationEditingContext } from './allocation-popover';
import { PeopleDayGrid } from './day-grid';

// schedule-daily-view T32: keyboard move and stretch in the gesture island (AC-20, ADR-0006). The
// keys drive the same state machine and outcome table as the pointer (T31): focus a bar, choose
// move (M), change start (S) or change end (E), step by working days with ← →, save with Enter
// through the same rules and warnings, or cancel with Escape so nothing changes.

const TODAY = '2026-11-16';
const H = 60;
const BAR = 'Atlas CRM, Client, 4h/day, Mon 16 Nov – Wed 25 Nov. Edit allocation';

const view = dayViewFixture();
/** Olena's Atlas CRM: Mon 16 – Wed 25 Nov, the window's first ten days. */
const atlas = view.rows[0]!.allocations[0]!;

const weekCell = (weekStart: string, hours: number, capacity: number, overbooked = false) => ({
  weekStart: weekStart as never,
  state: overbooked ? ('overbooked' as const) : ('partly-booked' as const),
  allocatedMinutes: hours * H,
  capacityMinutes: capacity * H,
  leaveDays: 0,
  ...(overbooked ? { overbookedDays: ['2026-11-26' as never] } : {}),
});

const noImpact = { overbookedDays: [], overbookedWeeks: [], workOnLeaveDays: [], timeOverlaps: [] };

const position = (
  steps: number,
  startsOn: string,
  endsOn: string,
  extra: Partial<GestureOutcome> = {},
): GestureOutcome => ({
  steps,
  startsOn: startsOn as never,
  endsOn: endsOn as never,
  weeks: [weekCell('2026-11-16', 16, 40), weekCell('2026-11-23', 20, 32)],
  minutesPerWeek: [
    { weekStart: '2026-11-16' as never, minutes: 12 * H },
    { weekStart: '2026-11-23' as never, minutes: 8 * H },
  ],
  impact: noImpact,
  refusal: null,
  ...extra,
});

/** Step 2 (Wed 18 – Fri 27 Nov) overbooks Thu 26 (AC-13, AC-15). */
const moveTable = (extra: Partial<GestureOutcomeTable> = {}): GestureOutcomeTable => ({
  allocationId: atlas.id,
  version: atlas.version,
  kind: 'move',
  from: '2026-11-16' as never,
  to: '2026-11-29' as never,
  positions: [
    position(1, '2026-11-17', '2026-11-26'),
    position(2, '2026-11-18', '2026-11-27', {
      weeks: [weekCell('2026-11-16', 12, 40), weekCell('2026-11-23', 36, 32, true)],
      impact: {
        ...noImpact,
        overbookedDays: [
          {
            date: '2026-11-26' as never,
            capacityMinutes: 8 * H,
            allocatedMinutes: 16 * H,
            overMinutes: 8 * H,
          },
        ],
      },
    }),
    position(3, '2026-11-19', '2026-11-30'),
  ],
  ...extra,
});

const confirmResult = {
  ok: false,
  kind: 'confirm',
  days: [{ date: '2026-11-26', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 }],
  weeks: [],
  onLeave: [],
  overlaps: [],
};

type Answer = { body: unknown; status?: number };

function setup({
  table = moveTable(),
  answers = [{ body: { ok: true, intent: 'change', allocationId: atlas.id } }] as Answer[],
} = {}) {
  const fetchTable = vi.fn(async () => Response.json({ ok: true, table }));
  vi.stubGlobal('fetch', fetchTable);
  const sent: Array<Record<string, FormDataEntryValue>> = [];
  const report = vi.fn();
  const value: AllocationEditing = {
    canEdit: true,
    today: TODAY,
    open: vi.fn(),
    openHistory: vi.fn(),
    startFromDays: vi.fn(),
    gestures: { from: '2026-11-16', weeks: 2, report },
  };
  const Stub = createRoutesStub([
    {
      path: '/schedule',
      Component: () => (
        <AllocationEditingContext.Provider value={value}>
          <PeopleDayGrid data={view} today={TODAY} />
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
  const button = screen.getByRole('button', { name: BAR });
  const bar = button.closest<HTMLElement>('[data-gesture-bar]');
  const cellOf = button.closest('td');
  if (!bar || !cellOf) throw new Error('no gesture island on the bar');
  cellOf.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 720, height: 32, right: 720, bottom: 32 }) as DOMRect;
  const user = userEvent.setup();
  return { button, bar, fetchTable, sent, report, value, user };
}

const preview = () => screen.getByRole('region', { name: 'Change preview' });
const announcement = () => screen.getByTestId('gesture-announcement').textContent ?? '';
const kindOf = (fetchTable: ReturnType<typeof vi.fn>) =>
  new URL(String(fetchTable.mock.calls[0]![0 as never]), 'http://web.test').searchParams.get(
    'gesture',
  );

/** Focus the bar, choose a mode, and wait for the outcome table. */
async function choose(s: ReturnType<typeof setup>, key: 'm' | 's' | 'e') {
  s.button.focus();
  await s.user.keyboard(key);
  await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a bar tells keyboard users how to move it (AC-20)', () => {
  it('describes the mode keys on the focusable bar', async () => {
    const { button } = setup();
    expect(button.getAttribute('aria-keyshortcuts')).toBe('M S E');
    const id = button.getAttribute('aria-describedby');
    expect(id).toBeTruthy();
    const description = document.getElementById(id ?? '')?.textContent ?? '';
    expect(description).toContain('M to move');
    expect(description).toContain('S to change the start');
    expect(description).toContain('E to change the end');
    expect(description).toContain('Enter saves');
    expect(description).toContain('Escape cancels');
  });

  it('Enter on an idle bar still opens the edit form (AC-10)', async () => {
    const { button, value, fetchTable, user } = setup();
    button.focus();
    await user.keyboard('{Enter}');
    expect(value.open).toHaveBeenCalledTimes(1);
    expect(fetchTable).not.toHaveBeenCalled();
  });
});

describe('moving with the keyboard (AC-20)', () => {
  it('M chooses move, announces the mode, and arrows step with the same preview', async () => {
    const s = setup();
    s.button.focus();
    await s.user.keyboard('m');
    // The mode is announced at once, before the table arrives.
    expect(announcement()).toContain('Moving Atlas CRM');
    expect(announcement()).toContain('Enter saves, Escape cancels');
    await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
    expect(s.fetchTable).toHaveBeenCalledTimes(1);
    expect(kindOf(s.fetchTable)).toBe('move');
    expect(preview().textContent).toContain('Enter to save');

    await s.user.keyboard('{ArrowRight}');
    expect(preview().textContent).toContain('Tue 17 Nov – Thu 26 Nov');
    await s.user.keyboard('{ArrowRight}');
    const shown = preview();
    expect(shown.textContent).toContain('Wed 18 Nov – Fri 27 Nov');
    expect(within(shown).getByText('W48').closest('li')?.textContent).toContain('36/32');
    expect(shown.textContent).toContain('Thu 26 Nov +8h');
    expect(s.bar.dataset.shownFrom).toBe('2026-11-18');
    expect(s.bar.dataset.shownTo).toBe('2026-11-27');
    expect(announcement()).toContain('W48: 36 of 32 hours, overbooked');

    // Past the last reachable position it stays there; one step back goes back one.
    await s.user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(preview().textContent).toContain('Thu 19 Nov – Mon 30 Nov');
    await s.user.keyboard('{ArrowLeft}');
    expect(preview().textContent).toContain('Wed 18 Nov – Fri 27 Nov');
    await s.user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(preview().textContent).toContain('nothing changes');
    expect(s.fetchTable).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(s.button);
  });

  it('arrows pressed before the table arrives apply once it does', async () => {
    const s = setup();
    s.button.focus();
    await s.user.keyboard('m{ArrowRight}');
    await waitFor(() => expect(s.bar.dataset.shownFrom).toBe('2026-11-17'));
  });

  it('Enter saves through the board action with the version the bar showed, focus kept', async () => {
    const s = setup({
      table: moveTable({ positions: [position(1, '2026-11-17', '2026-11-26')] }),
    });
    await choose(s, 'm');
    await s.user.keyboard('{ArrowRight}{Enter}');
    await waitFor(() => expect(s.sent).toHaveLength(1));
    expect(s.sent[0]).toEqual({
      intent: 'gesture',
      kind: 'move',
      allocationId: atlas.id,
      version: String(atlas.version),
      startsOn: '2026-11-17',
      endsOn: '2026-11-26',
      projectName: 'Atlas CRM',
    });
    await waitFor(() =>
      expect(s.report).toHaveBeenCalledWith({
        tone: 'done',
        text: 'Atlas CRM for Olena Kovalenko now runs Tue 17 Nov – Thu 26 Nov.',
      }),
    );
    // Enter confirmed the step; it did not also open the edit form.
    expect(s.value.open).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: BAR }));
  });

  it('Enter where it was changes nothing', async () => {
    const s = setup();
    await choose(s, 'm');
    await s.user.keyboard('{Enter}');
    expect(s.sent).toHaveLength(0);
    expect(s.report).not.toHaveBeenCalled();
    expect(s.value.open).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Change preview' })).toBeNull();
  });
});

describe('cancelling (AC-20: nothing changes)', () => {
  it('Escape puts it back, sends nothing and keeps focus on the bar', async () => {
    const s = setup();
    await choose(s, 'm');
    await s.user.keyboard('{ArrowRight}{ArrowRight}');
    expect(s.bar.dataset.shownFrom).toBe('2026-11-18');
    await s.user.keyboard('{Escape}');
    expect(s.bar.dataset.shownFrom).toBeUndefined();
    expect(screen.queryByRole('region', { name: 'Change preview' })).toBeNull();
    expect(s.sent).toHaveLength(0);
    expect(s.report).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(s.button);
    expect(announcement()).toContain('Cancelled');
    // Arrows on the idle bar do nothing.
    await s.user.keyboard('{ArrowRight}');
    expect(s.bar.dataset.shownFrom).toBeUndefined();
  });

  it('moving the focus away cancels', async () => {
    const s = setup();
    await choose(s, 'm');
    await s.user.keyboard('{ArrowRight}');
    expect(s.bar.dataset.shownFrom).toBe('2026-11-17');
    await s.user.tab();
    expect(s.bar.dataset.shownFrom).toBeUndefined();
    expect(s.sent).toHaveLength(0);
  });
});

describe('same rules and warnings as dragging (AC-20)', () => {
  it('Enter onto an overbooked day shows the form’s warning; confirming saves', async () => {
    const s = setup({
      answers: [
        { body: confirmResult, status: 409 },
        { body: { ok: true, intent: 'change', allocationId: atlas.id } },
      ],
    });
    await choose(s, 'm');
    await s.user.keyboard('{ArrowRight}{ArrowRight}{Enter}');
    const warning = await screen.findByRole('alertdialog', { name: 'Olena will be overbooked' });
    expect(warning.textContent).toContain('This change makes 1 day worse.');
    await s.user.click(within(warning).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(s.sent).toHaveLength(2));
    expect(s.sent[1]).toMatchObject({
      confirm: 'true',
      version: String(atlas.version),
      startsOn: '2026-11-18',
    });
    await waitFor(() =>
      expect(s.report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
    );
  });

  it('Escape in the warning puts it back and returns focus to the bar', async () => {
    const s = setup({ answers: [{ body: confirmResult, status: 409 }] });
    await choose(s, 'm');
    await s.user.keyboard('{ArrowRight}{ArrowRight}{Enter}');
    await screen.findByRole('alertdialog');
    await s.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(s.bar.dataset.shownFrom).toBeUndefined();
    expect(s.sent).toHaveLength(1);
    expect(s.report).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(s.button));
  });

  it('Enter on a refused position sends nothing and gives the reason (AC-14)', async () => {
    const refused = (p: GestureOutcome): GestureOutcome => ({
      ...p,
      weeks: [],
      minutesPerWeek: [],
      impact: null,
      refusal: {
        code: 'scheduling.past_not_rewritable',
        rules: ['starts_before_today'],
        lastBookableDate: null,
      },
    });
    const s = setup({ table: moveTable({ positions: moveTable().positions.map(refused) }) });
    await choose(s, 'm');
    await s.user.keyboard('{ArrowRight}');
    expect(preview().textContent).toContain(ALLOCATION_MESSAGE.rules.starts_before_today);
    expect(announcement()).toContain(ALLOCATION_MESSAGE.rules.starts_before_today);
    await s.user.keyboard('{Enter}');
    expect(s.report).toHaveBeenCalledWith({
      tone: 'refused',
      text: ALLOCATION_MESSAGE.rules.starts_before_today,
    });
    expect(s.sent).toHaveLength(0);
    expect(document.activeElement).toBe(s.button);
  });

  it('a refusal at the save puts it back and keeps focus on the bar (AC-18)', async () => {
    const s = setup({
      table: moveTable({ positions: [position(1, '2026-11-17', '2026-11-26')] }),
      answers: [
        { body: { ok: false, kind: 'error', error: ALLOCATION_MESSAGE.forbidden }, status: 403 },
      ],
    });
    await choose(s, 'm');
    await s.user.keyboard('{ArrowRight}{Enter}');
    await waitFor(() =>
      expect(s.report).toHaveBeenCalledWith({
        tone: 'refused',
        text: ALLOCATION_MESSAGE.forbidden,
      }),
    );
    expect(s.bar.dataset.shownFrom).toBeUndefined();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: BAR })),
    );
  });
});

describe('changing the start or end with the keyboard (AC-19, AC-20)', () => {
  it('E changes the end and sends only the end', async () => {
    const table = moveTable({
      kind: 'end-edge',
      positions: [position(1, '2026-11-16', '2026-11-26'), position(2, '2026-11-16', '2026-11-27')],
    });
    const s = setup({ table });
    s.button.focus();
    await s.user.keyboard('e');
    expect(announcement()).toContain('Changing the end of Atlas CRM');
    await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
    expect(kindOf(s.fetchTable)).toBe('end-edge');
    await s.user.keyboard('{ArrowRight}{ArrowRight}');
    expect(s.bar.dataset.shownTo).toBe('2026-11-27');
    expect(preview().textContent).toContain('Mon 16 Nov – Fri 27 Nov');
    await s.user.keyboard('{Enter}');
    await waitFor(() => expect(s.sent).toHaveLength(1));
    expect(s.sent[0]).toMatchObject({
      kind: 'end-edge',
      endsOn: '2026-11-27',
      version: String(atlas.version),
    });
    expect(s.sent[0]).not.toHaveProperty('startsOn');
  });

  it('S changes the start, stepping either way', async () => {
    const table = moveTable({
      kind: 'start-edge',
      positions: [position(1, '2026-11-17', '2026-11-25'), position(2, '2026-11-18', '2026-11-25')],
    });
    const s = setup({ table });
    await choose(s, 's');
    expect(kindOf(s.fetchTable)).toBe('start-edge');
    expect(announcement()).toContain('Changing the start of Atlas CRM');
    await s.user.keyboard('{ArrowRight}');
    expect(s.bar.dataset.shownFrom).toBe('2026-11-17');
    expect(s.bar.dataset.shownTo).toBe('2026-11-25');
    await s.user.keyboard('{Escape}');
    expect(s.sent).toHaveLength(0);
  });
});
