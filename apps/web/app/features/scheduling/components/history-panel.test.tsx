import { cleanup, render, screen, within } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { HISTORY_MESSAGE, type HistoryResult } from '../history';
import {
  ATLAS,
  allocation,
  atlasHistory,
  atlasJoinedHistory,
  atlasRestHistory,
  atlasRestJoinedHistory,
  LEAVE_ALLOCATION,
  redactedLeaveHistory,
  W47,
} from '../test-data';
import { HistoryPanel, type HistoryTarget } from './history-panel';

afterEach(cleanup);

/** Renders the open panel on /schedule, its loader answering `answer`. */
function renderPanel(target: HistoryTarget, answer: HistoryResult) {
  const loaded: string[] = [];
  const Stub = createRoutesStub([
    {
      path: '/schedule',
      Component: () => <HistoryPanel target={target} onOpenChange={() => {}} />,
    },
    {
      path: '/schedule/allocations/:allocationId/history',
      loader: ({ params }) => {
        loaded.push(params.allocationId ?? '');
        return answer;
      },
    },
  ]);
  render(<Stub initialEntries={['/schedule']} />);
  return { loaded };
}

/** The panel's top-level entries, newest first. */
async function entries(panel: HTMLElement) {
  const list = await within(panel).findByRole('list', { name: 'Changes, newest first' });
  return within(list)
    .getAllByRole('listitem')
    .filter((li) => li.parentElement === list);
}

/** An entry's span table as [value, before, after] rows, as a screen reader reads them. */
const spanRows = (item: HTMLElement) =>
  within(within(item).getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      [within(row).getByRole('rowheader'), ...within(row).getAllByRole('cell')].map(
        (cell) => cell.textContent,
      ),
    );

const atlas = (): HistoryTarget => ({
  allocation: allocation(ATLAS, [[W47, 20]]),
  employeeName: 'Olena Kovalenko',
});

describe('HistoryPanel', () => {
  it('lists changes newest first with who, when, and before → after (AC-16)', async () => {
    const target = atlas();
    const { loaded } = renderPanel(target, {
      kind: 'list',
      entries: [...atlasHistory].reverse(),
    });
    const panel = await screen.findByRole('dialog', { name: 'History' });
    expect(within(panel).getByText('Atlas CRM')).toBeTruthy();
    expect(within(panel).getByText('Olena Kovalenko')).toBeTruthy();

    const items = await entries(panel);
    expect(items.map((li) => li.querySelector('[data-slot="badge"]')?.textContent)).toEqual([
      'Changed',
      'Trimmed',
      'Reflowed',
      'Moved',
      'Split',
      'Imported',
    ]);
    expect(loaded).toEqual([target.allocation.id]);

    const imported = items[5]!;
    expect(within(imported).getByText('Imported by Andrii in the one-time import')).toBeTruthy();
    expect(within(imported).getByText('Andrii Melnyk')).toBeTruthy();
    expect(within(imported).getByText('28 Sep 2026, 16:40')).toBeTruthy();
    expect(spanRows(imported)).toEqual([
      ['Start', '—', 'Mon 16 Nov, 10:00'],
      ['End', '—', 'Wed 18 Nov, 14:00'],
      ['Estimate', '—', '20h'],
      ['Title', '—', 'Discovery'],
    ]);

    // A title edit: only the title reads as changed, the old one struck through.
    const changed = items[0]!;
    expect(within(changed).getByText('Marko Ivanov')).toBeTruthy();
    expect(spanRows(changed).at(-1)).toEqual(['Title', 'Was Discovery', 'Discovery workshop']);
    expect(within(changed).getByText('Discovery workshop').className).toContain('font-medium');

    expect(within(panel).getByText(HISTORY_MESSAGE.covers)).toBeTruthy();
    expect(within(panel).queryByText(HISTORY_MESSAGE.redacted)).toBeNull();
  });

  it('says why each new kind moved the work, with its span before and after (AC-03, AC-04, AC-07, AC-08)', async () => {
    renderPanel(atlas(), { kind: 'list', entries: [...atlasHistory].reverse() });
    const [, trimmed, reflowed, moved, split] = await entries(
      await screen.findByRole('dialog', { name: 'History' }),
    );

    expect(within(split!).getByText('Split by an allocation Marko placed inside it')).toBeTruthy();
    expect(spanRows(split!)).toEqual([
      ['Start', 'Mon 16 Nov, 10:00', 'Mon 16 Nov, 10:00'],
      ['End', 'Was Wed 18 Nov, 14:00', 'Mon 16 Nov, 17:00'],
      ['Estimate', 'Was 20h', '7h'],
      ['Title', 'Discovery', 'Discovery'],
    ]);

    expect(within(moved!).getByText("Moved by Marko's change to another allocation")).toBeTruthy();
    expect(spanRows(moved!).slice(0, 3)).toEqual([
      ['Start', 'Was Mon 16 Nov, 10:00', 'Tue 17 Nov, 10:00'],
      ['End', 'Was Mon 16 Nov, 17:00', 'Tue 17 Nov, 17:00'],
      ['Estimate', '7h', '7h'],
    ]);

    expect(
      within(reflowed!).getByText('Moved by a holiday, leave or working hours change by Andrii'),
    ).toBeTruthy();
    expect(spanRows(reflowed!).slice(0, 3)).toEqual([
      ['Start', 'Was Tue 17 Nov, 10:00', 'Wed 18 Nov, 10:00'],
      ['End', 'Was Tue 17 Nov, 17:00', 'Wed 18 Nov, 17:00'],
      ['Estimate', '7h', '7h'],
    ]);

    expect(
      within(trimmed!).getByText(
        "Trimmed at Atlas CRM's close or the employment end, set by Andrii",
      ),
    ).toBeTruthy();
    expect(spanRows(trimmed!).slice(1, 3)).toEqual([
      ['End', 'Was Wed 18 Nov, 17:00', 'Wed 18 Nov, 14:00'],
      ['Estimate', 'Was 7h', '4h'],
    ]);
  });

  it('reads a split part’s creation as «Split off from …», naming where it came from (D-06)', async () => {
    renderPanel(atlas(), { kind: 'list', entries: atlasRestHistory });
    const [created] = await entries(await screen.findByRole('dialog', { name: 'History' }));

    expect(created!.querySelector('[data-slot="badge"]')?.textContent).toBe('Split off');
    expect(
      within(created!).getByText(
        'Split off from Atlas CRM · Discovery by an allocation Marko placed inside it',
      ),
    ).toBeTruthy();
    expect(within(created!).queryByText('Created')).toBeNull();
    expect(spanRows(created!)).toEqual([
      ['Start', '—', 'Tue 17 Nov, 09:00'],
      ['End', '—', 'Wed 18 Nov, 14:00'],
      ['Estimate', '—', '13h'],
      ['Title', '—', 'Discovery'],
    ]);
  });

  it('reads a join as «Joined»: the kept part grows, the later part is removed via join (D-20, AC-23)', async () => {
    renderPanel(atlas(), { kind: 'list', entries: atlasJoinedHistory });
    const [kept] = await entries(await screen.findByRole('dialog', { name: 'History' }));
    expect(kept!.querySelector('[data-slot="badge"]')?.textContent).toBe('Joined');
    expect(
      within(kept!).getByText("Joined with the next part of the same split after Marko's change"),
    ).toBeTruthy();
    expect(spanRows(kept!).slice(1, 3)).toEqual([
      ['End', 'Was Mon 16 Nov, 17:00', 'Wed 18 Nov, 14:00'],
      ['Estimate', 'Was 7h', '20h'],
    ]);
    cleanup();

    renderPanel(atlas(), { kind: 'list', entries: atlasRestJoinedHistory });
    const [gone] = await entries(await screen.findByRole('dialog', { name: 'History' }));
    expect(gone!.querySelector('[data-slot="badge"]')?.textContent).toBe('Joined');
    expect(within(gone!).queryByText('Removed')).toBeNull();
    expect(
      within(gone!).getByText(
        "Joined into the part of Atlas CRM · Discovery before it, after Marko's change",
      ),
    ).toBeTruthy();
  });

  it('shows hidden leave as «away» only (AC-29)', async () => {
    renderPanel(
      {
        allocation: { ...allocation(null, [[W47, 8]], true), id: LEAVE_ALLOCATION },
        employeeName: 'Sofia Lys',
      },
      { kind: 'list', entries: [...redactedLeaveHistory].reverse() },
    );
    const panel = await screen.findByRole('dialog', { name: 'History' });
    expect(await within(panel).findByText(HISTORY_MESSAGE.redacted)).toBeTruthy();
    expect(within(panel).getByText('Away')).toBeTruthy();
    expect(within(panel).getByText('12 Nov–13 Nov · Away')).toBeTruthy();
    expect(within(panel).queryByText(/Sick leave|Leave$/)).toBeNull();
  });

  it('says so when there is nothing to show, or it could not load', async () => {
    renderPanel(atlas(), { kind: 'list', entries: [] });
    expect(await screen.findByText(HISTORY_MESSAGE.empty)).toBeTruthy();
    cleanup();
    renderPanel(atlas(), { kind: 'error', message: HISTORY_MESSAGE.forbidden });
    expect(await screen.findByText(HISTORY_MESSAGE.forbidden)).toBeTruthy();
  });
});
