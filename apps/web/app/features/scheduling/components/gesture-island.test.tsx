import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createPortal } from 'react-dom';
import { createRoutesStub } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import { ALLOCATION_MESSAGE } from '../allocation';
import { dayViewByPerson, dayViewFixture } from '../test-data';
import { AllocationEditingContext } from './allocation-popover';
import { PeopleDayGrid } from './day-grid';
import { GestureBar, GestureScope } from './gesture-island';
import {
  at,
  atlas,
  cobalt,
  moveTable,
  moveTo,
  press,
  preview,
  release,
  setupLayer,
  step,
  stubLayout,
  stubScale,
  TODAY,
} from './gesture-test-kit';

// schedule-effort-allocations T15: the shared gesture layer by pointer (ADR-0003; AC-06, AC-09–
// AC-11, AC-17), on a stub time scale (`gesture-test-kit.tsx`, 100 px a day): no grid, so the
// layer is shown to know nothing of the view beyond the scale. jsdom has no layout: pointer
// capture is stubbed and bar roots are 100 px wide.

beforeEach(stubLayout);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('moving a bar (AC-09)', () => {
  it('fetches the table once per gesture and updates the bar and the shifted neighbours on each step', async () => {
    const { bar, neighbour, fetchTable } = setupLayer();
    press(bar, 0);
    moveTo(bar, 1);
    await waitFor(() => expect(preview().textContent).toContain('Tue 17 Nov – Wed 18 Nov'));
    expect(fetchTable).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchTable.mock.calls[0]![0]), 'http://web.test');
    expect(url.pathname).toBe(PATHS.allocations);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      gesture: 'move',
      scale: 'week',
      allocationId: atlas.allocationId,
      from: '2026-11-16',
      weeks: '2',
    });

    // Each step is a lookup: the dragged bar, the estimate kept, and every allocation that moves.
    moveTo(bar, 2);
    const shown = preview();
    expect(shown.textContent).toContain('Wed 18 Nov – Thu 19 Nov');
    expect(shown.textContent).toContain('Estimate 16h');
    const moves = within(shown).getByRole('list', { name: 'Allocations that move' });
    expect(within(moves).getByRole('listitem').textContent).toBe(`${cobalt.projectName}Fri 20 Nov`);
    expect(bar.dataset.shownFrom).toBe('2026-11-18');
    expect(bar.dataset.shownTo).toBe('2026-11-19');
    const moved = bar.querySelector<HTMLElement>('[style]');
    expect(moved?.style.transform).toBe('translateX(200px)');
    // The neighbour stays, dimmed; the grid outlines it where the step pushes it, two days later
    // (planner-tracker AC-09).
    expect(neighbour.dataset.shifted).toBe('');
    expect(neighbour.dataset.shownFrom).toBe('2026-11-20');
    expect(neighbour.querySelector<HTMLElement>('[style]')).toBeNull();
    expect(neighbour.querySelector('.opacity-50')).not.toBeNull();

    // Vertical travel changes nothing (D-12): only x is read.
    moveTo(bar, 3, { clientY: 400 });
    expect(neighbour.dataset.shownFrom).toBe('2026-11-23');
    moveTo(bar, 1);
    moveTo(bar, 2);
    expect(fetchTable).toHaveBeenCalledTimes(1);
  });

  it('saves a plain horizontal drag released at once at the pointer’s step, with the version the bar showed (AC-11, AC-17)', async () => {
    const { bar, sent, report, opened } = setupLayer();
    press(bar, 0);
    moveTo(bar, 1);
    moveTo(bar, 2);
    // Let go before the table has loaded: the drop waits for it.
    release(bar, 2);
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith({
        tone: 'done',
        text: `${atlas.projectName} for Olena Kovalenko now runs Wed 18 Nov – Thu 19 Nov.`,
      }),
    );
    expect(sent).toEqual([
      {
        intent: 'gesture',
        kind: 'move',
        allocationId: atlas.allocationId,
        version: '2',
        projectName: atlas.projectName,
        startsOn: '2026-11-18',
        startsAtMinute: '540',
      },
    ]);
    expect(opened).not.toHaveBeenCalled();
  });

  it('captures on the bar’s root, not the pressed element (T13)', async () => {
    const { bar, button } = setupLayer();
    press(button, 0);
    expect(Element.prototype.setPointerCapture).toHaveBeenCalledTimes(1);
    expect(vi.mocked(Element.prototype.setPointerCapture).mock.contexts[0]).toBe(bar);
  });

  it('a capture lost mid-drag drops where the pointer aimed, never a silent cancel (T13)', async () => {
    const { bar, sent, report } = setupLayer();
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-18'));
    fireEvent.lostPointerCapture(bar, { pointerId: 1 });
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ startsOn: '2026-11-18' });
  });

  it('a short press opens the bar’s own control and reads no table', () => {
    const { bar, fetchTable, opened } = setupLayer();
    press(bar, 0);
    moveTo(bar, 0);
    release(bar, 0);
    expect(opened).toHaveBeenCalledWith(atlas.allocationId);
    expect(fetchTable).not.toHaveBeenCalled();
  });

  it('letting go where it was saves nothing', async () => {
    const { bar, sent } = setupLayer();
    press(bar, 0);
    moveTo(bar, 1);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-17'));
    moveTo(bar, 0);
    expect(preview().textContent).toContain('Where it was — nothing changes.');
    release(bar, 0);
    expect(bar.dataset.shownFrom).toBeUndefined();
    expect(sent).toHaveLength(0);
  });
});

describe('the right edge (AC-10, D-14)', () => {
  it('has no left-edge handle: only the right edge resizes', () => {
    const { bar } = setupLayer();
    expect(bar.querySelectorAll('[data-gesture-handle]')).toHaveLength(1);
    expect(bar.querySelector('[data-gesture-handle="end"]')).not.toBeNull();
    expect(bar.querySelector('[data-gesture-handle="start"]')).toBeNull();
  });

  it('changes the estimate, keeps the start and saves the new estimate', async () => {
    const { bar, neighbour, fetchTable, sent } = setupLayer();
    const handle = bar.querySelector('[data-gesture-handle="end"]')!;
    press(handle, 1);
    moveTo(bar, 2);
    await waitFor(() => expect(preview().textContent).toContain('Mon 16 Nov – Wed 18 Nov'));
    expect(
      new URL(String(fetchTable.mock.calls[0]![0]), 'http://web.test').searchParams.get('gesture'),
    ).toBe('end');
    expect(preview().textContent).toContain('Changing the end of');
    expect(preview().textContent).toContain('Estimate 16h → 24h');
    expect(bar.dataset.shownFrom).toBe('2026-11-16');
    // Wider by a day, not moved.
    const shown = bar.querySelector<HTMLElement>('[style]');
    expect(shown?.style.transform).toBe('translateX(0px)');
    expect(shown?.style.width).toBe('200px');
    expect(neighbour.dataset.shownFrom).toBe('2026-11-19');
    release(bar, 2);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ kind: 'end', estimateMinutes: '1440' });
    expect(sent[0]).not.toHaveProperty('startsOn');
  });

  it('shows no handle when the end lies outside the window', () => {
    const { bar } = setupLayer({ targets: [{ ...atlas, endInWindow: false }, cobalt] });
    expect(bar.querySelector('[data-gesture-handle]')).toBeNull();
  });
});

describe('the past and refusals (AC-06, AC-17)', () => {
  const past = moveTable({
    positions: [step(-1, at('2026-11-13', 540), at('2026-11-16', 1020), { touchesPast: true })],
  });
  const pastAnswer = {
    body: {
      ok: false,
      kind: 'confirm-past',
      affected: [
        {
          allocationId: atlas.allocationId,
          kind: 'changed',
          projectId: 'p-atlas',
          projectName: atlas.projectName,
          title: null,
          before: {
            startsOn: '2026-11-16',
            startsAtMinute: 540,
            endsOn: '2026-11-17',
            endsAtMinute: 1020,
          },
          after: {
            startsOn: '2026-11-13',
            startsAtMinute: 540,
            endsOn: '2026-11-16',
            endsAtMinute: 1020,
          },
          touchesPast: true,
        },
      ],
    },
    status: 409,
  };

  it('warns while dragging, asks to confirm what moves at the drop, then saves with confirm', async () => {
    const { bar, sent, report } = setupLayer({
      tables: { move: past },
      answers: [
        pastAnswer,
        { body: { ok: true, intent: 'change', allocationId: atlas.allocationId } },
      ],
    });
    // Grabbed on Wednesday, let go on Monday: two days earlier lands on Friday 13, before today.
    press(bar, 2);
    moveTo(bar, 0);
    await waitFor(() =>
      expect(preview().textContent).toContain(
        'Changes time before today: you will be asked to confirm.',
      ),
    );
    release(bar, 0);
    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    expect(within(confirm).getByRole('table', { name: 'Allocations that move' })).toBeTruthy();
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty('confirm');
    await userEvent.setup().click(within(confirm).getByRole('button', { name: 'Save change' }));
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
    );
    expect(sent[1]).toMatchObject({ confirm: 'true', startsOn: '2026-11-13' });
  });

  it('«Put back» on the confirmation changes nothing', async () => {
    const { bar, sent, report } = setupLayer({ tables: { move: past }, answers: [pastAnswer] });
    // Grabbed on Wednesday, let go on Monday: two days earlier lands on Friday 13, before today.
    press(bar, 2);
    moveTo(bar, 0);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-13'));
    release(bar, 0);
    const confirm = await screen.findByRole('alertdialog', { name: 'Change time before today?' });
    await userEvent.setup().click(within(confirm).getByRole('button', { name: 'Put back' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(bar.dataset.shownFrom).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(report).not.toHaveBeenCalled();
  });

  it('reverts with who changed it when the version is stale (AC-17)', async () => {
    const { bar, report } = setupLayer({
      answers: [
        {
          body: {
            ok: false,
            kind: 'conflict',
            message: 'Changed meanwhile',
            version: 3,
            changedBy: 'Marko Ivanov',
            changedAt: '2026-11-16T10:00:00.000Z',
            current: {
              projectName: atlas.projectName,
              startsOn: '2026-11-18',
              endsOn: '2026-11-19',
              startsAtMinute: 540,
              endsAtMinute: 1020,
              estimateMinutes: 960,
              title: null,
            },
          },
          status: 409,
        },
      ],
    });
    press(bar, 0);
    moveTo(bar, 1);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-17'));
    release(bar, 1);
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith({
        tone: 'refused',
        text: 'Marko Ivanov changed this allocation meanwhile. It is shown where they left it.',
      }),
    );
    expect(bar.dataset.shownFrom).toBeUndefined();
  });

  it('puts the bar back with the reason on a refused position, sending nothing', async () => {
    const refused = moveTable({
      positions: [
        step(1, at('2026-11-17', 540), at('2026-11-18', 1020), {
          refusal: { code: 'scheduling.project_closed', rules: [], lastBookableDate: null },
        }),
      ],
    });
    const { bar, sent, report } = setupLayer({ tables: { move: refused } });
    press(bar, 0);
    moveTo(bar, 1);
    await waitFor(() => expect(preview().textContent).toContain('Letting go here puts it back.'));
    release(bar, 1);
    expect(report).toHaveBeenCalledWith({
      tone: 'refused',
      text: ALLOCATION_MESSAGE.closed(atlas.projectName),
    });
    expect(sent).toHaveLength(0);
  });

  it('says why when the table cannot be read', async () => {
    const { bar, sent, report } = setupLayer({ tableStatus: 403 });
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith({ tone: 'refused', text: ALLOCATION_MESSAGE.forbidden }),
    );
    release(bar, 2);
    expect(sent).toHaveLength(0);
  });
});

describe('pointer edge cases', () => {
  it('pointercancel, a lost window focus or Escape put it back without saving', async () => {
    for (const end of [
      (el: Element) => fireEvent.pointerCancel(el, { pointerId: 1 }),
      () => fireEvent.blur(window),
      () => fireEvent.keyDown(window, { key: 'Escape' }),
    ]) {
      const { bar, sent, report } = setupLayer();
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
    const { bar } = setupLayer();
    press(bar, 0);
    moveTo(bar, 2);
    await waitFor(() => expect(bar.dataset.shownFrom).toBe('2026-11-18'));
    press(bar, 4, { pointerId: 2 });
    expect(bar.dataset.shownFrom).toBeUndefined();
  });

  it('ignores the right button and modified presses', () => {
    const { bar, fetchTable } = setupLayer();
    press(bar, 0, { button: 2 });
    moveTo(bar, 2);
    press(bar, 0, { ctrlKey: true });
    moveTo(bar, 2);
    expect(fetchTable).not.toHaveBeenCalled();
  });
});

describe('a portal rendered from a bar (its details popover)', () => {
  it('keeps its own clicks: a press there is not a press on the bar', () => {
    vi.stubGlobal('fetch', vi.fn());
    const onBar = vi.fn();
    const onEdit = vi.fn();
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
              gestures: { report: vi.fn() },
            }}
          >
            <GestureScope scale={stubScale}>
              <GestureBar target={atlas}>
                {(keys) => (
                  <>
                    <button {...keys} type="button" onClick={onBar}>
                      Atlas
                    </button>
                    {createPortal(
                      <button type="button" onClick={onEdit}>
                        Edit
                      </button>,
                      document.body,
                    )}
                  </>
                )}
              </GestureBar>
            </GestureScope>
          </AllocationEditingContext.Provider>
        ),
      },
    ]);
    render(<Stub initialEntries={['/schedule']} />);
    const edit = screen.getByRole('button', { name: 'Edit' });
    expect(edit.closest('[data-gesture-bar]')).toBeNull();

    // A real mouse press on the portal's button: down, up, then the browser's click.
    press(edit, 0);
    release(edit, 0);
    fireEvent.click(edit);

    expect(Element.prototype.setPointerCapture).not.toHaveBeenCalled();
    expect(onBar).not.toHaveBeenCalled();
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});

describe('where the layer renders', () => {
  const dayGrid = (canEdit: boolean) => {
    vi.stubGlobal('fetch', vi.fn());
    const Stub = createRoutesStub([
      {
        path: '/schedule',
        Component: () => (
          <AllocationEditingContext.Provider
            value={{
              canEdit,
              today: TODAY,
              open: vi.fn(),
              openHistory: vi.fn(),
              gestures: { report: vi.fn() },
            }}
          >
            <PeopleDayGrid data={dayViewByPerson(dayViewFixture())} today={TODAY} />
          </AllocationEditingContext.Provider>
        ),
      },
    ]);
    return render(<Stub initialEntries={['/schedule']} />).container;
  };

  it('wraps the day view’s bars for an editor on a desktop', () => {
    const container = dayGrid(true);
    expect(container.querySelectorAll('[data-gesture-bar]').length).toBeGreaterThan(0);
  });

  it('renders no layer on a phone (390 px)', () => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: query === '(max-width: 639px)',
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    const container = dayGrid(true);
    expect(container.querySelector('[data-gesture-bar]')).toBeNull();
    expect(container.querySelector('[data-gesture-handle]')).toBeNull();
  });

  it('renders no layer without edit-allocations', () => {
    expect(dayGrid(false).querySelector('[data-gesture-bar]')).toBeNull();
  });
});
