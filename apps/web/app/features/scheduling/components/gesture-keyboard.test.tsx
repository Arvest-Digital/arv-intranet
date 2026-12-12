import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  at,
  atlas,
  cobalt,
  moveTable,
  moveTo,
  press,
  preview,
  setupLayer,
  step,
  stubLayout,
} from './gesture-test-kit';

// schedule-effort-allocations T15: the shared gesture layer by keyboard (AC-19, ADR-0003): M or E
// chooses the mode on the focused bar, the arrows step one step of the view's scale, Enter saves,
// Escape cancels — the same table, preview and rules as the pointer. Stub scale: one working day.

beforeEach(stubLayout);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const announcement = () => screen.getByTestId('gesture-announcement');

describe('keyboard gestures (AC-19)', () => {
  it('describes the keys and the step on the bar', async () => {
    const { button } = setupLayer();
    expect(button.getAttribute('aria-keyshortcuts')).toBe('M E');
    const help = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toBe(
      'Press M to move or E to change the end; on a booking over several days, D detaches its first day shown. Then the left and right arrow keys step one working day, Enter saves, Escape cancels.',
    );
  });

  it('M, two arrow steps and Enter save the move, stepping the neighbours too', async () => {
    const { button, neighbour, fetchTable, sent, report } = setupLayer();
    const user = userEvent.setup();
    button.focus();
    await user.keyboard('m');
    expect(announcement().textContent).toBe(
      `Moving ${atlas.projectName}, Mon 16 Nov – Tue 17 Nov. Left and right arrow keys: one working day. Enter saves, Escape cancels.`,
    );
    await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
    await user.keyboard('{ArrowRight}');
    expect(preview().textContent).toContain('Tue 17 Nov – Wed 18 Nov');
    await user.keyboard('{ArrowRight}');
    expect(preview().textContent).toContain('Wed 18 Nov – Thu 19 Nov');
    expect(neighbour.dataset.shownFrom).toBe('2026-11-20');
    expect(announcement().textContent).toBe(
      'Wed 18 Nov – Thu 19 Nov. Estimate 16h. 1 other allocation moves.',
    );
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
    );
    expect(fetchTable).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([expect.objectContaining({ kind: 'move', startsOn: '2026-11-18' })]);
  });

  it('E and an arrow change the estimate', async () => {
    const { button, sent } = setupLayer();
    const user = userEvent.setup();
    button.focus();
    await user.keyboard('e');
    expect(announcement().textContent).toMatch(/^Changing the end of /);
    await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
    await user.keyboard('{ArrowRight}');
    expect(preview().textContent).toContain('Estimate 16h → 24h');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(preview().textContent).toContain('Estimate 16h → 8h');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ kind: 'end', estimateMinutes: '480' });
  });

  it('Escape cancels, says nothing changed and keeps the focus on the bar', async () => {
    const { button, sent, report } = setupLayer();
    const user = userEvent.setup();
    button.focus();
    await user.keyboard('m');
    await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
    await user.keyboard('{ArrowRight}{Escape}');
    expect(screen.queryByRole('region', { name: 'Change preview' })).toBeNull();
    expect(announcement().textContent).toBe(
      `Cancelled. ${atlas.projectName} stays Mon 16 Nov – Tue 17 Nov.`,
    );
    expect(document.activeElement).toBe(button);
    expect(sent).toHaveLength(0);
    expect(report).not.toHaveBeenCalled();
  });

  it('Enter on an idle bar keeps opening its form', async () => {
    const { button, opened, fetchTable } = setupLayer();
    button.focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(opened).toHaveBeenCalledWith(atlas.allocationId);
    expect(fetchTable).not.toHaveBeenCalled();
  });

  it('says why E does nothing when the end is outside the days shown', async () => {
    const { button, fetchTable } = setupLayer({
      targets: [{ ...atlas, endInWindow: false }, cobalt],
    });
    expect(button.getAttribute('aria-keyshortcuts')).toBe('M');
    button.focus();
    await userEvent.setup().keyboard('e');
    expect(announcement().textContent).toBe(
      `The end of ${atlas.projectName} is outside the days shown. Show those days to change it.`,
    );
    expect(fetchTable).not.toHaveBeenCalled();
  });

  // planner-tracker T03 (D-03, AC-08): Atlas over Mon 16 and Tue 17 offers both days to detach.
  const atlasDays = {
    ...atlas,
    detachDays: [
      {
        date: '2026-11-16',
        span: { startsAt: at('2026-11-16', 540), endsAt: at('2026-11-16', 1020) },
        minutes: 480,
      },
      {
        date: '2026-11-17',
        span: { startsAt: at('2026-11-17', 540), endsAt: at('2026-11-17', 1020) },
        minutes: 480,
      },
    ],
  };
  const detachTable = {
    ...moveTable(),
    kind: 'detach' as const,
    positions: [step(1, at('2026-11-18', 540), at('2026-11-18', 1020), { estimateMinutes: 480 })],
  };

  it('D detaches the first day shown of a booking over several days, stepped with the arrows', async () => {
    const { button, fetchTable, sent } = setupLayer({
      targets: [atlasDays, cobalt],
      tables: { detach: detachTable },
    });
    expect(button.getAttribute('aria-keyshortcuts')).toBe('M E D');
    const user = userEvent.setup();
    button.focus();
    await user.keyboard('d');
    expect(announcement().textContent).toMatch(
      new RegExp(`^Detaching Mon 16 Nov of ${atlas.projectName}, Mon 16 Nov\\.`),
    );
    await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
    const url = new URL(String(fetchTable.mock.calls[0]![0]), 'http://web.test');
    expect(url.searchParams.get('date')).toBe('2026-11-16');
    await user.keyboard('{ArrowRight}{Enter}');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: 'detach',
      detachDay: '2026-11-16',
      startsOn: '2026-11-18',
    });
  });

  it('says why D does nothing on a booking of one day; Alt-drag does nothing there either', async () => {
    const { button, bar, fetchTable } = setupLayer();
    button.focus();
    await userEvent.setup().keyboard('d');
    expect(announcement().textContent).toBe(
      `${atlas.projectName} runs on one day: there is no day to detach.`,
    );
    press(bar, 0, { altKey: true });
    moveTo(bar, 2);
    expect(fetchTable).not.toHaveBeenCalled();
  });

  it('Alt-drags the day under the pointer; a plain drag still moves the whole booking (AC-04)', async () => {
    const { bar, fetchTable } = setupLayer({
      targets: [atlasDays, cobalt],
      tables: { detach: detachTable, move: moveTable() },
    });
    press(bar, 1, { altKey: true });
    moveTo(bar, 2);
    await waitFor(() => expect(preview().textContent).toContain('Detaching Tue 17 Nov of'));
    const url = new URL(String(fetchTable.mock.calls[0]![0]), 'http://web.test');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      gesture: 'detach',
      date: '2026-11-17',
    });
  });

  it('S no longer starts anything: the start moves only with the whole bar (D-14)', async () => {
    const { button, fetchTable } = setupLayer();
    button.focus();
    await userEvent.setup().keyboard('s');
    expect(fetchTable).not.toHaveBeenCalled();
  });

  it('tabbing away puts a keyboard gesture back', async () => {
    const { button, sent } = setupLayer();
    const user = userEvent.setup();
    button.focus();
    await user.keyboard('m');
    await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
    await user.keyboard('{ArrowRight}');
    await user.tab();
    expect(screen.queryByRole('region', { name: 'Change preview' })).toBeNull();
    expect(sent).toHaveLength(0);
  });
});
