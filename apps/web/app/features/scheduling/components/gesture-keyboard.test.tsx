import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  at,
  atlas,
  cobalt,
  hourScale,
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
      'Press M to move or E to change the end. Then the left and right arrow keys step one working day, Enter saves, Escape cancels.',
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

  // planner-tracker D-11: on the views with hours Atlas over Mon 16 and Tue 17 is two runs, and a
  // gesture takes one of them; its other day stays.
  const run = (date: string) => ({
    days: [date],
    span: { startsAt: at(date, 540), endsAt: at(date, 1020) },
    minutes: 480,
    endAt: date === '2026-11-16' ? 0.45 : 1,
  });
  const atlasRuns = { ...atlas, runs: [run('2026-11-16'), run('2026-11-17')] };
  const hourMove = {
    ...moveTable(),
    scale: 'day' as const,
    positions: [step(1, at('2026-11-16', 600), at('2026-11-16', 1080), { estimateMinutes: 480 })],
  };
  const hourEnd = {
    ...moveTable(),
    kind: 'end' as const,
    scale: 'day' as const,
    positions: [
      step(1, at('2026-11-17', 540), at('2026-11-17', 1080), {
        estimateMinutes: 540,
        byClock: true,
      }),
    ],
  };

  it('M on a view with hours takes the first day shown; its run is named to the table and the drop (planner-tracker D-11)', async () => {
    const { button, fetchTable, sent } = setupLayer({
      targets: [atlasRuns, cobalt],
      tables: { move: hourMove, end: hourEnd },
      scale: hourScale,
    });
    expect(button.getAttribute('aria-keyshortcuts')).toBe('M E');
    const help = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toMatch(/they take its first day shown, and its other days stay/);
    const user = userEvent.setup();
    button.focus();
    await user.keyboard('m');
    expect(announcement().textContent).toMatch(
      new RegExp(`^Moving Mon 16 Nov of ${atlas.projectName}, Mon 16 Nov 09:00`),
    );
    await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
    const url = new URL(String(fetchTable.mock.calls[0]![0]), 'http://web.test');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      gesture: 'move',
      scale: 'day',
      date: '2026-11-16',
    });
    await user.keyboard('{ArrowRight}{Enter}');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: 'move',
      detachDay: '2026-11-16',
      startsOn: '2026-11-16',
      startsAtMinute: '600',
      byClock: 'false',
    });
  });

  it('E on a view with hours takes the last run whose end shows, and says the mode it turns to (D-11, D-12)', async () => {
    const { button, fetchTable, sent } = setupLayer({
      targets: [atlasRuns, cobalt],
      tables: { move: hourMove, end: hourEnd },
      scale: hourScale,
    });
    const user = userEvent.setup();
    button.focus();
    await user.keyboard('e');
    expect(announcement().textContent).toMatch(
      new RegExp(`^Changing the end of Tue 17 Nov of ${atlas.projectName}`),
    );
    await waitFor(() => expect(preview().textContent).not.toContain('Calculating'));
    const url = new URL(String(fetchTable.mock.calls[0]![0]), 'http://web.test');
    expect(url.searchParams.get('date')).toBe('2026-11-17');
    await user.keyboard('{ArrowRight}');
    expect(preview().textContent).toContain('turns by the clock');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: 'end',
      detachDay: '2026-11-17',
      startsOn: '2026-11-17',
      startsAtMinute: '540',
      estimateMinutes: '540',
      byClock: 'true',
    });
  });

  it('draws a right-edge handle at the end of every run on a view with hours (D-11)', () => {
    const { bar } = setupLayer({ targets: [atlasRuns, cobalt], scale: hourScale });
    const handles = [...bar.querySelectorAll<HTMLElement>('[data-gesture-handle="end"]')];
    expect(handles.map((h) => h.dataset.run)).toEqual(['2026-11-16', '2026-11-17']);
    expect(handles[0]?.style.left).toBe('calc(45% - 0.375rem)');
  });

  it('a press on a view with hours takes the day under the pointer (D-11)', async () => {
    const tuesday = {
      ...hourMove,
      positions: [step(1, at('2026-11-18', 540), at('2026-11-18', 1020), { estimateMinutes: 480 })],
    };
    const { bar, fetchTable } = setupLayer({
      targets: [atlasRuns, cobalt],
      tables: { move: tuesday },
      scale: hourScale,
    });
    press(bar, 1);
    moveTo(bar, 2);
    await waitFor(() => expect(preview().textContent).toContain('Moving Tue 17 Nov of'));
    const url = new URL(String(fetchTable.mock.calls[0]![0]), 'http://web.test');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      gesture: 'move',
      date: '2026-11-17',
    });
  });

  it('D and Alt detach nothing any more: D does nothing, an Alt-drag is a plain drag (AC-32)', async () => {
    const { button, bar, fetchTable } = setupLayer();
    button.focus();
    await userEvent.setup().keyboard('d');
    expect(fetchTable).not.toHaveBeenCalled();
    press(bar, 0, { altKey: true });
    moveTo(bar, 2);
    await waitFor(() => expect(fetchTable).toHaveBeenCalled());
    const url = new URL(String(fetchTable.mock.calls[0]![0]), 'http://web.test');
    expect(url.searchParams.get('gesture')).toBe('move');
    expect(url.searchParams.has('date')).toBe(false);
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
