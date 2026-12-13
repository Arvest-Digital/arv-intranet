import type { TimelineByPerson } from '@arv/contracts/scheduling';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { effortTimeline, TIMELINE_DAY } from '../test-data';
import { type AllocationEditing, AllocationEditingContext } from './allocation-popover';
import { NowProvider } from './now';
import { TimelineGrid } from './timeline-grid';

// Planner-tracker D-08 (stage 4): the «now» line, and the booking under it with what has gone of
// its estimate and its quick actions. Olena's timeline on Tue 24 Nov: Atlas ends at 12:00, Cobalt
// runs 13:00–17:00 and on to Wednesday (6 h).

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const OLENA = '01933b8e-0000-7000-8000-000000000301';

function renderAt(minute: number | null, canEdit = true) {
  const open = vi.fn();
  const editing: AllocationEditing = {
    canEdit,
    today: TIMELINE_DAY,
    open,
    openHistory: vi.fn(),
  };
  const data: TimelineByPerson = effortTimeline();
  const Stub = createRoutesStub([
    {
      path: '/schedule',
      Component: () => (
        <AllocationEditingContext.Provider value={editing}>
          <NowProvider serverNow={minute === null ? undefined : { date: TIMELINE_DAY, minute }}>
            <TimelineGrid data={data} />
          </NowProvider>
        </AllocationEditingContext.Provider>
      ),
    },
  ]);
  render(<Stub initialEntries={['/schedule']} />);
  return { open };
}

const openDetails = async (name: RegExp) => {
  await userEvent.setup().click(screen.getByRole('button', { name }));
  return screen.findByRole('dialog');
};

describe('the «now» line and quick actions (planner-tracker D-08)', () => {
  it('draws the line on today’s tracks, and none without a moment from the api', () => {
    renderAt(14 * 60);
    expect(document.querySelectorAll('[data-now-line]').length).toBeGreaterThan(0);
    cleanup();
    renderAt(null);
    expect(document.querySelectorAll('[data-now-line]')).toHaveLength(0);
  });

  it('says what has gone of the booking under now and offers its actions', async () => {
    const { open } = renderAt(14 * 60);
    const details = await openDetails(/^Cobalt billing, 4h/);
    expect(details.textContent).toContain('Now: 1h of 6h');
    const user = userEvent.setup();

    await user.click(within(details).getByRole('button', { name: 'Done now' }));
    expect(open).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: 'estimate', estimateMinutes: 60, action: 'Done now' }),
    );

    await user.click(
      await within(await openDetails(/^Cobalt billing, 4h/)).findByRole('button', {
        name: 'Add 1 hour',
      }),
    );
    expect(open).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: 'estimate', estimateMinutes: 420 }),
    );

    await user.click(
      within(await openDetails(/^Cobalt billing, 4h/)).getByRole('button', { name: 'Switch to…' }),
    );
    expect(open).toHaveBeenLastCalledWith({
      mode: 'create',
      employeeId: OLENA,
      startsOn: TIMELINE_DAY,
      endsOn: null,
      startsAtMinute: 14 * 60,
    });
  });

  it('offers nothing on a booking that is not under now', async () => {
    renderAt(14 * 60);
    const details = await openDetails(/^Atlas CRM · CRM discovery|^CRM discovery/);
    expect(details.querySelector('[data-now-actions]')).toBeNull();
  });

  it('shows a viewer the time gone, without actions', async () => {
    renderAt(14 * 60, false);
    const details = await openDetails(/^Cobalt billing, 4h/);
    expect(details.textContent).toContain('Now: 1h of 6h');
    expect(within(details).queryByRole('button', { name: 'Done now' })).toBeNull();
  });
});
