import type { GestureOutcome, GestureOutcomeTable } from '@arv/contracts/scheduling';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub, data } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { ALLOCATION_MESSAGE } from '../allocation';
import { dayViewFixture } from '../test-data';
import { type AllocationEditing, AllocationEditingContext } from './allocation-popover';
import { PeopleDayGrid } from './day-grid';

// schedule-daily-view T31: the pointer gesture island over the day grid (AC-13–AC-19, ADR-0006).
// jsdom has no layout: the bar's cell is given 72px a day, pointer events carry `clientX` and
// `pointerId`, and pointer capture is stubbed (ADR-0006, Consequences).

const TODAY = '2026-11-16';
const COL = 72;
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

/** Two working days later (Wed 18 – Fri 27 Nov) overbooks Thu 26, Olena's leave day (AC-13). */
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
  tableStatus = 200,
  answers = [{ body: { ok: true, intent: 'change', allocationId: atlas.id } }] as Answer[],
  editing = {} as Partial<AllocationEditing>,
} = {}) {
  const fetchTable = vi.fn(async () =>
    Response.json(
      tableStatus === 200 ? { ok: true, table } : { ok: false, text: ALLOCATION_MESSAGE.forbidden },
      { status: tableStatus },
    ),
  );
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
    ...editing,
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
  // Mon 16 – Wed 25 Nov: ten 72px days from x = 0.
  cellOf.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 10 * COL, height: 32, right: 10 * COL, bottom: 32 }) as DOMRect;
  return { button, bar, fetchTable, sent, report, value };
}

/** The middle of a day column, counted from Mon 16 Nov. */
const x = (day: number) => day * COL + COL / 2;

const press = (el: Element, day: number, extra: PointerEventInit = {}) =>
  fireEvent.pointerDown(el, {
    clientX: x(day),
    pointerId: 1,
    button: 0,
    isPrimary: true,
    ...extra,
  });
const moveTo = (el: Element, day: number, extra: PointerEventInit = {}) =>
  fireEvent.pointerMove(el, { clientX: x(day), pointerId: 1, ...extra });
const release = (el: Element, day: number) =>
  fireEvent.pointerUp(el, { clientX: x(day), pointerId: 1 });

const preview = () => screen.getByRole('region', { name: 'Change preview' });

beforeEach(() => {
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('moving a bar by pointer (AC-13)', () => {
  it('fetches the outcome table once at gesture start and previews every step from it', async () => {
    const { bar, fetchTable } = setup();
    press(bar, 0);
    moveTo(bar, 1);
    await waitFor(() => expect(preview().textContent).toContain('Tue 17 Nov – Thu 26 Nov'));
    expect(fetchTable).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchTable.mock.calls[0]![0 as never]), 'http://web.test');
    expect(url.pathname).toBe(PATHS.allocations);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      gesture: 'move',
      allocationId: atlas.id,
      from: '2026-11-16',
      weeks: '2',
    });

    // Each one-day step is a lookup: dates, each week against capacity, the days made worse.
    moveTo(bar, 2);
    const shown = preview();
    expect(shown.textContent).toContain('Wed 18 Nov – Fri 27 Nov');
    expect(within(shown).getByText('W48').closest('li')?.textContent).toContain('36/32');
    expect(shown.textContent).toContain('Overbooked');
    expect(shown.textContent).toContain('Thu 26 Nov +8h');
    expect(bar.dataset.shownFrom).toBe('2026-11-18');
    expect(bar.dataset.shownTo).toBe('2026-11-27');
    // The live region states the domain result (ADR-0006).
    expect(screen.getByTestId('gesture-announcement').textContent).toContain(
      'W48: 36 of 32 hours, overbooked',
    );
    moveTo(bar, 3);
    expect(preview().textContent).toContain('Thu 19 Nov – Mon 30 Nov');
    moveTo(bar, 0);
    expect(preview().textContent).toContain('nothing changes');
    expect(fetchTable).toHaveBeenCalledTimes(1);
  });

  it('sends the version the bar showed, not the fresher table’s, so a change saved before the gesture is refused (AC-17)', async () => {
    // Someone saved after this board was loaded: the table, read at the gesture start, is newer.
    const { bar, sent } = setup({
      table: moveTable({
        version: atlas.version + 1,
        positions: [position(2, '2026-11-18', '2026-11-27')],
      }),
    });
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-18'));
    release(bar, 2);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ version: String(atlas.version) });
  });

  it('saves a drop through the board action with the version the bar showed, no confirmation', async () => {
    const { bar, sent, report } = setup({
      table: moveTable({ positions: [position(2, '2026-11-18', '2026-11-27')] }),
    });
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-18'));
    release(bar, 2);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      intent: 'gesture',
      kind: 'move',
      allocationId: atlas.id,
      version: String(atlas.version),
      startsOn: '2026-11-18',
      endsOn: '2026-11-27',
      projectName: 'Atlas CRM',
    });
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith({
        tone: 'done',
        text: 'Atlas CRM for Olena Kovalenko now runs Wed 18 Nov – Fri 27 Nov.',
      }),
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Change preview' })).toBeNull();
  });

  it('a click without a drag still opens the edit form (AC-10)', async () => {
    const { button, fetchTable, value } = setup();
    await userEvent.setup().click(button);
    expect(value.open).toHaveBeenCalledTimes(1);
    expect(fetchTable).not.toHaveBeenCalled();
  });

  it('a click after a drag does not open the form', async () => {
    const { bar, button, value } = setup();
    press(button, 0);
    moveTo(button, 2);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-18'));
    fireEvent.keyDown(window, { key: 'Escape' });
    release(button, 2);
    fireEvent.click(button);
    expect(value.open).not.toHaveBeenCalled();
  });
});

describe('edges (AC-19)', () => {
  it('drags the end edge and sends only the end', async () => {
    const table = moveTable({
      kind: 'end-edge',
      positions: [position(1, '2026-11-16', '2026-11-27'), position(2, '2026-11-16', '2026-11-30')],
    });
    const { bar, sent, fetchTable } = setup({ table });
    const handle = bar.querySelector('[data-gesture-handle="end"]');
    if (!handle) throw new Error('no end handle');
    press(handle, 9);
    // Captured from the press: an edge pulled outward leaves the bar at once.
    expect(Element.prototype.setPointerCapture).toHaveBeenCalledWith(1);
    expect(vi.mocked(Element.prototype.setPointerCapture).mock.contexts[0]).toBe(handle);
    moveTo(handle, 11);
    await waitFor(() => expect(bar.dataset.shownTo).toBe('2026-11-27'));
    expect(
      new URL(String(fetchTable.mock.calls[0]![0 as never]), 'http://web.test').searchParams.get(
        'gesture',
      ),
    ).toBe('end-edge');
    expect(preview().textContent).toContain('Mon 16 Nov – Fri 27 Nov');
    // AC-19: the following week's own hours.
    expect(within(preview()).getByText('W48').closest('li')?.textContent).toContain('8h of this');
    release(handle, 11);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: 'end-edge',
      endsOn: '2026-11-27',
      version: String(atlas.version),
    });
  });
});

describe('confirm or put back (AC-15)', () => {
  it('shows the form’s overbooking warning and saves only after confirming', async () => {
    const { bar, sent, report } = setup({
      answers: [
        { body: confirmResult, status: 409 },
        { body: { ok: true, intent: 'change', allocationId: atlas.id } },
      ],
    });
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-18'));
    release(bar, 2);
    const warning = await screen.findByRole('alertdialog', { name: 'Olena will be overbooked' });
    expect(warning.textContent).toContain('This change makes 1 day worse.');
    // The allocation stays at the dropped position while the user decides.
    expect(bar.dataset.shownFrom).toBe('2026-11-18');
    await userEvent.setup().click(within(warning).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({
      confirm: 'true',
      version: String(atlas.version),
      startsOn: '2026-11-18',
    });
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
    );
  });

  it('puts the allocation back when the user cancels', async () => {
    const { bar, sent, report } = setup({ answers: [{ body: confirmResult, status: 409 }] });
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-18'));
    release(bar, 2);
    const warning = await screen.findByRole('alertdialog');
    await userEvent.setup().click(within(warning).getByRole('button', { name: 'Put back' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(bar.dataset.shownFrom).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(report).not.toHaveBeenCalled();
  });
});

describe('refused: the allocation goes back with the server’s reason', () => {
  const dropAt = async (answers: Answer[]) => {
    const s = setup({ answers });
    press(s.bar, 0);
    moveTo(s.bar, 2);
    await waitFor(() => expect(s.bar.dataset.shownFrom).toBe('2026-11-18'));
    release(s.bar, 2);
    await waitFor(() => expect(s.report).toHaveBeenCalled());
    expect(s.bar.dataset.shownFrom).toBeUndefined();
    return s;
  };

  it('a refused position in the table sends nothing (AC-14)', async () => {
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
    const { bar, sent, report } = setup({
      table: moveTable({ positions: moveTable().positions.map(refused) }),
    });
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() =>
      expect(preview().textContent).toContain(ALLOCATION_MESSAGE.rules.starts_before_today),
    );
    release(bar, 2);
    expect(report).toHaveBeenCalledWith({
      tone: 'refused',
      text: ALLOCATION_MESSAGE.rules.starts_before_today,
    });
    expect(bar.dataset.shownFrom).toBeUndefined();
    expect(sent).toHaveLength(0);
  });

  it('a closed project or employment end refused at the drop (AC-16)', async () => {
    const { report } = await dropAt([
      {
        body: { ok: false, kind: 'error', error: ALLOCATION_MESSAGE.closed('Atlas CRM') },
        status: 409,
      },
    ]);
    expect(report).toHaveBeenCalledWith({
      tone: 'refused',
      text: ALLOCATION_MESSAGE.closed('Atlas CRM'),
    });
  });

  it('a concurrent change names who changed it (AC-17)', async () => {
    const { report } = await dropAt([
      {
        body: {
          ok: false,
          kind: 'conflict',
          message: 'Changed meanwhile',
          version: 5,
          changedBy: 'Marko Ivanov',
          changedAt: '2026-11-18T14:32:00.000Z',
          current: {
            projectName: 'Atlas CRM',
            startsOn: '2026-11-17',
            endsOn: '2026-11-26',
            startsAtMinute: 540,
            endsAtMinute: 780,
          },
        },
        status: 409,
      },
    ]);
    expect(report).toHaveBeenCalledWith({
      tone: 'refused',
      text: 'Marko Ivanov changed this allocation meanwhile. It is shown where they left it.',
    });
  });

  it('a permission lost since the page opened, at the drop (AC-18)', async () => {
    const { report } = await dropAt([
      { body: { ok: false, kind: 'error', error: ALLOCATION_MESSAGE.forbidden }, status: 403 },
    ]);
    expect(report).toHaveBeenCalledWith({ tone: 'refused', text: ALLOCATION_MESSAGE.forbidden });
  });

  it('a permission lost before the gesture: the table read is refused (AC-18)', async () => {
    const { bar, report, sent } = setup({ tableStatus: 403 });
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith({ tone: 'refused', text: ALLOCATION_MESSAGE.forbidden }),
    );
    release(bar, 2);
    expect(bar.dataset.shownFrom).toBeUndefined();
    expect(sent).toHaveLength(0);
  });
});

describe('pointer edge cases (ADR-0006)', () => {
  it('pointercancel, a lost window focus or Escape put it back without saving', async () => {
    for (const end of [
      (el: Element) => fireEvent.pointerCancel(el, { pointerId: 1 }),
      () => fireEvent.blur(window),
      () => fireEvent.keyDown(window, { key: 'Escape' }),
    ]) {
      const { bar, sent, report } = setup();
      press(bar, 0);
      moveTo(bar, 2);
      await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-18'));
      act(() => {
        end(bar);
      });
      expect(bar.dataset.shownFrom).toBeUndefined();
      release(bar, 2);
      expect(sent).toHaveLength(0);
      expect(report).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('a second pointer cancels the gesture', async () => {
    const { bar } = setup();
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-18'));
    press(bar, 4, { pointerId: 2 });
    expect(bar.dataset.shownFrom).toBeUndefined();
  });

  it('ignores the right button and modified presses', () => {
    const { bar, fetchTable } = setup();
    press(bar, 0, { button: 2 });
    moveTo(bar, 2);
    press(bar, 0, { ctrlKey: true });
    moveTo(bar, 2);
    expect(fetchTable).not.toHaveBeenCalled();
  });
});

describe('where the island renders', () => {
  it('renders no island on a phone (390 px)', () => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: query === '(max-width: 639px)',
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    const fetchTable = vi.fn();
    vi.stubGlobal('fetch', fetchTable);
    const Stub = createRoutesStub([
      {
        path: '/schedule',
        Component: () => (
          <AllocationEditingContext.Provider
            value={{
              canEdit: true,
              today: TODAY,
              open: vi.fn(),
              openHistory: vi.fn(),
              gestures: { from: '2026-11-16', weeks: 2, report: vi.fn() },
            }}
          >
            <PeopleDayGrid data={view} today={TODAY} />
          </AllocationEditingContext.Provider>
        ),
      },
    ]);
    const { container } = render(<Stub initialEntries={['/schedule']} />);
    expect(container.querySelector('[data-gesture-bar]')).toBeNull();
    expect(container.querySelector('[data-gesture-handle]')).toBeNull();
  });

  it('renders no island without edit-allocations', () => {
    const fetchTable = vi.fn();
    vi.stubGlobal('fetch', fetchTable);
    const Stub = createRoutesStub([
      {
        path: '/schedule',
        Component: () => (
          <AllocationEditingContext.Provider
            value={{
              canEdit: false,
              today: TODAY,
              open: vi.fn(),
              openHistory: vi.fn(),
              gestures: { from: '2026-11-16', weeks: 2, report: vi.fn() },
            }}
          >
            <PeopleDayGrid data={view} today={TODAY} />
          </AllocationEditingContext.Provider>
        ),
      },
    ]);
    const { container } = render(<Stub initialEntries={['/schedule']} />);
    expect(container.querySelector('[data-gesture-bar]')).toBeNull();
  });
});
