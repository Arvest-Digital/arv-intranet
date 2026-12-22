import type { AllocationBar, BoardByPerson, TimelineByPerson } from '@arv/contracts/scheduling';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAY_COBALT, effortTimeline, W47, WEEKS_COBALT, weeksBoard } from '../test-data';
import { type AllocationEditing, AllocationEditingContext } from './allocation-popover';
import { PeopleGrid } from './board-grid';
import { TimelineGrid } from './timeline-grid';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ANCHOR = { follows: true, pushedMinutes: 90 } as const;

/** Every bar of every row, with `id`'s changed by `change`. */
function withBar<T extends { rows: ReadonlyArray<{ projects: ReadonlyArray<unknown> }> }>(
  data: T,
  id: string,
  change: Partial<AllocationBar>,
): T {
  return {
    ...data,
    rows: data.rows.map((row) => ({
      ...row,
      projects: (row.projects as ReadonlyArray<{ allocations: ReadonlyArray<AllocationBar> }>).map(
        (p) => ({
          ...p,
          allocations: p.allocations.map((bar) => (bar.id === id ? { ...bar, ...change } : bar)),
        }),
      ),
    })),
  };
}

function renderWith(element: React.ReactNode, canEdit: boolean | null, gestures = false) {
  const open = vi.fn();
  const editing: AllocationEditing = {
    canEdit: canEdit ?? false,
    today: '2026-11-16',
    open,
    openHistory: vi.fn(),
    ...(gestures ? { gestures: { report: vi.fn() } } : {}),
  };
  const Stub = createRoutesStub([
    {
      path: '/schedule',
      Component: () =>
        canEdit === null ? (
          element
        ) : (
          <AllocationEditingContext.Provider value={editing}>
            {element}
          </AllocationEditingContext.Provider>
        ),
    },
  ]);
  render(<Stub initialEntries={['/schedule']} />);
  return { open };
}

describe('anchor marks on the timeline (planner-tracker D-04, D-05, AC-10, AC-11)', () => {
  // Cobalt starts Tue 24 Nov 13:00, pushed 1h 30m from 11:30, and follows the one before it.
  const timeline = () =>
    withBar(effortTimeline(), DAY_COBALT, ANCHOR) as unknown as TimelineByPerson;

  it('shows the link mark, «+1h 30m» and the anchor tick, and says them in the bar’s name', () => {
    renderWith(<TimelineGrid data={timeline()} />, null);
    const bar = screen.getByRole('button', { name: /^Cobalt billing, \+1h 30m, 4h,/ });
    expect(bar.getAttribute('aria-label')).toContain(
      'follows the previous allocation, pushed 1h 30m from where it was put',
    );
    const pushed = bar.querySelector('[data-mark="pushed"]');
    expect(pushed?.textContent).toBe('+1h 30m');
    expect(pushed?.className).toContain('num');
    expect(pushed?.getAttribute('title')).toBe('Pushed 1h 30m from where it was put');
    screen.getByRole('img', { name: 'Follows the previous allocation' });
    const ticks = document.querySelectorAll('[data-anchor]');
    expect(ticks).toHaveLength(1);
    // 11:30 on the 00:00–24:00 axis.
    expect((ticks[0] as HTMLElement).style.left).toBe(`${(690 / 1440) * 100}%`);
  });

  it('draws nothing for a bar at its anchor', () => {
    renderWith(<TimelineGrid data={effortTimeline()} />, null);
    expect(document.querySelector('[data-mark="follows"]')).toBeNull();
    expect(document.querySelector('[data-mark="pushed"]')).toBeNull();
    expect(document.querySelector('[data-anchor]')).toBeNull();
  });

  it('shows editors the mark as a sign, not a button: there is no unlinking (planner-tracker D-11, AC-32)', () => {
    const { open } = renderWith(<TimelineGrid data={timeline()} />, true);
    const mark = screen.getByRole('img', { name: 'Follows the previous allocation' });
    expect(mark.tagName).toBe('SPAN');
    expect(screen.queryByRole('button', { name: /Unlink/ })).toBeNull();
    fireEvent.click(mark);
    expect(open).not.toHaveBeenCalled();
  });
});

describe('anchor marks on the weeks board and their popover actions (D-05)', () => {
  const board = () => withBar(weeksBoard(), WEEKS_COBALT, ANCHOR) as BoardByPerson;

  it('marks the following, pushed bar; its details say so and offer no «Unlink» (AC-32)', async () => {
    const user = userEvent.setup();
    renderWith(<PeopleGrid board={board()} currentMonday={W47} />, true);
    const bar = screen.getByRole('button', { name: /^Cobalt billing 16h estimate.*Open details$/ });
    expect(bar.getAttribute('aria-label')).toContain('follows the previous allocation');
    expect(bar.getAttribute('aria-label')).toContain('pushed 1h 30m from where it was put');
    expect(bar.querySelector('[data-mark="pushed"]')?.textContent).toBe('+1h 30m');
    screen.getByRole('img', { name: 'Follows the previous allocation' });

    await user.click(bar);
    const details = await screen.findByRole('dialog');
    within(details).getByText(/Follows the previous allocation: it moves with it/);
    within(details).getByText(/Pushed 1h 30m from where it was put/);
    expect(within(details).queryByRole('button', { name: 'Unlink' })).toBeNull();
  });

  it('offers no «Follow previous» on an anchored bar (AC-32)', async () => {
    const user = userEvent.setup();
    renderWith(<PeopleGrid board={board()} currentMonday={W47} />, true);
    await user.click(screen.getByRole('button', { name: /^CRM discovery 40h estimate/ }));
    const details = await screen.findByRole('dialog');
    expect(within(details).queryByRole('button', { name: 'Follow previous' })).toBeNull();
  });

  it('shows viewers the mark without the action', async () => {
    renderWith(<PeopleGrid board={board()} currentMonday={W47} />, false);
    screen.getByRole('img', { name: 'Follows the previous allocation' });
    expect(screen.queryByRole('button', { name: /Unlink/ })).toBeNull();
  });
});
