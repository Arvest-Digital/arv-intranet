import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { timelineFixture, timelineHolidayFixture } from '../test-data';
import {
  TIMELINE_MARK_LABEL,
  TimelineGrid,
  TimelineLegend,
  type TimelineMark,
} from './timeline-grid';

afterEach(cleanup);

function renderAt(element: React.ReactNode) {
  const Stub = createRoutesStub([{ path: '/schedule/timeline', Component: () => element }]);
  render(<Stub initialEntries={['/schedule/timeline']} />);
}

/** The row of one resource: its name cell, timeline cell and day figure cell. */
const rowOf = (name: string) =>
  screen.getByRole('rowheader', { name: new RegExp(`^${name}`) }).closest('tr') as HTMLElement;

const marksIn = (element: HTMLElement, mark: TimelineMark) =>
  [...element.querySelectorAll(`[data-mark="${mark}"]`)] as HTMLElement[];

/** Every mark carries its text label and a lucide icon, never colour alone (sad §8). */
function expectLabelAndIcon(element: Element) {
  const mark = element.getAttribute('data-mark') as TimelineMark;
  expect(TIMELINE_MARK_LABEL[mark]).toBeTruthy();
  expect(element.textContent).toContain(TIMELINE_MARK_LABEL[mark]);
  expect(element.querySelector('svg.lucide')).not.toBeNull();
}

describe('timeline grid (AC-21)', () => {
  it('shows working hours, the blocks at their times with project and hours, «6/8» and free time', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    screen.getByRole('table', { name: 'Timeline for Tue 24 Nov 2026, one row per person' });
    const olena = rowOf('Olena Kovalenko');

    const [hours] = marksIn(olena, 'working-hours');
    expect(hours?.textContent).toBe('Working hours09:00–17:00');

    const atlas = within(olena).getByRole('button', { name: /^Atlas CRM, 4h, 09:00–13:00/ });
    expect(atlas.textContent).toContain('Atlas CRM');
    expect(atlas.textContent).toContain('4h');
    const cobalt = within(olena).getByRole('button', { name: /^Cobalt billing, 2h, 14:00–16:00/ });
    expect(cobalt).toBeTruthy();

    expect(marksIn(olena, 'free').map((m) => m.textContent)).toEqual([
      'Free 13:00–14:00',
      'Free 16:00–17:00',
    ]);
    expect(within(olena).getByText('6/8')).toBeTruthy();
    expect(within(olena).getByText('Partly booked')).toBeTruthy();
  });

  it('places each block on the axis, which covers 08:00–18:00 widened to fit', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    // Sofia's 17:00–19:00 block widens the end to 19:00.
    const axis = screen.getByRole('columnheader', { name: /^Time of day 08:00–19:00/ });
    expect(within(axis).getByText('08:00')).toBeTruthy();
    expect(within(axis).getByText('18:00')).toBeTruthy();
    const atlas = within(rowOf('Olena Kovalenko')).getByRole('button', { name: /^Atlas CRM/ });
    const box = atlas.closest('[data-block]') as HTMLElement;
    // 09:00–13:00 on an 08:00–19:00 axis: from 1/11 for 4/11 of the width.
    expect(Number.parseFloat(box.style.left)).toBeCloseTo((1 / 11) * 100, 5);
    expect(Number.parseFloat(box.style.width)).toBeCloseTo((4 / 11) * 100, 5);
  });

  it('keeps the day figure in view: sticky on the right from `sm` up, opaque', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    const header = screen.getByRole('columnheader', { name: 'Day' });
    expect(header.className).toMatch(/\bsm:right-0\b/);
    const figure = rowOf('Olena Kovalenko').querySelector('td[data-day-figure]') as HTMLElement;
    expect(figure.className).toMatch(/\bsm:sticky\b/);
    expect(figure.className).toMatch(/\bsm:right-0\b/);
    expect(figure.className).toContain('bg-background');
    expect(within(figure).getByText('6/8')).toBeTruthy();
  });

  it('lets the axis shrink to the space left, down to 48px an hour', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    // 08:00–19:00 is 11 hours: the table scrolls only below 11 × 48px of axis.
    expect(screen.getByRole('table').style.minWidth).toBe('calc(var(--namew) + 624px)');
  });

  it('keeps the minimum axis when everything fits', () => {
    renderAt(<TimelineGrid data={timelineHolidayFixture()} />);
    expect(screen.getByRole('columnheader', { name: /^Time of day 08:00–18:00/ })).toBeTruthy();
  });
});

describe('leave and holidays on the timeline (AC-22)', () => {
  it('fills the working hours with leave and draws work over it with the overbooked mark', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    const taras = rowOf('Taras Melnyk');
    const leave = within(taras).getByRole('button', { name: /^Sick leave, 8h, 09:00–17:00/ });
    expect(leave.closest('[data-block]')?.getAttribute('data-block')).toBe('away');
    expect(leave.querySelector('svg.lucide-plane')).not.toBeNull();

    const work = within(taras).getByRole('button', {
      name: /^Cobalt billing, 2h, 10:00–12:00, overbooked/,
    });
    expect(marksIn(work, 'overbooked')).toHaveLength(1);
    // Work on leave is never an overlap.
    expect(marksIn(taras, 'booked-twice')).toEqual([]);
    expect(within(taras).getByText('Away · 2h')).toBeTruthy();
  });

  it('labels leave «away» for a viewer who may not see its type (AC-29)', () => {
    renderAt(<TimelineGrid data={timelineFixture({ leaveReasons: false })} />);
    const taras = rowOf('Taras Melnyk');
    expect(within(taras).getByRole('button', { name: /^Away, 8h, 09:00–17:00/ })).toBeTruthy();
    expect(screen.queryByText(/Sick leave/)).toBeNull();
  });

  it('shows a resource non-working all day on a public holiday', () => {
    renderAt(<TimelineGrid data={timelineHolidayFixture()} />);
    const olena = rowOf('Olena Kovalenko');
    expect(marksIn(olena, 'non-working').map((m) => m.textContent)).toEqual([
      'Non-working all day',
    ]);
    expect(marksIn(olena, 'working-hours')).toEqual([]);
    expect(within(olena).queryAllByRole('button')).toEqual([]);
    expect(within(olena).getByText('—')).toBeTruthy();
  });
});

describe('overlaps and work outside working hours (AC-25, AC-26)', () => {
  it('marks the time booked twice, naming both projects', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    const [twice] = marksIn(rowOf('Iryna Bondar'), 'booked-twice');
    expect(twice?.textContent).toBe('Booked twice 11:00–12:00');
    expect(twice?.getAttribute('title')).toBe(
      'Booked twice 11:00–12:00: Atlas CRM and Cobalt billing',
    );
  });

  it('draws the overlap hatch under the blocks, never over their labels', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    const iryna = rowOf('Iryna Bondar');
    const hatch = iryna.querySelector('[data-overlap-hatch]') as HTMLElement;
    expect(hatch.className).toContain('z-[1]');
    expect(hatch.className).not.toMatch(/\bopacity-/);
    const blocks = [...iryna.querySelectorAll<HTMLElement>('[data-block]')];
    expect(blocks.length).toBeGreaterThan(1);
    for (const block of blocks) {
      expect(Number(block.style.zIndex)).toBeGreaterThan(1);
      // Painted after the hatch too, so ties never put the hatch on top.
      expect(hatch.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // The overlap's time is carried in full by a band in the gap under the track.
    const band = iryna.querySelector('[data-overlap-band]') as HTMLElement;
    expect(band.style.left).toBe(hatch.style.left);
    expect(band.style.width).toBe(hatch.style.width);
    // The track is its own stacking context: blocks never rise over the sticky columns.
    expect(hatch.closest('td')?.className).toContain('isolate');
  });

  it('lets a short block drop its hours before it cuts the name, keeping both in its name', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    const atlas = within(rowOf('Olena Kovalenko')).getByRole('button', { name: /^Atlas CRM, 4h/ });
    expect(atlas.className).toContain('@container');
    const hours = atlas.querySelector('[data-block-hours]') as HTMLElement;
    expect(hours.textContent).toBe('4h');
    expect(hours.className).toContain('@max-[5rem]:hidden');
  });

  it('marks the part outside working hours, with no warning', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    const sofia = rowOf('Sofia Lys');
    const late = within(sofia).getByRole('button', {
      name: /^Atlas CRM, 2h, 17:00–19:00, outside working hours/,
    });
    expect(marksIn(late, 'outside-working-hours')).toHaveLength(1);
    expect(late.querySelector('svg.lucide-triangle-alert')).toBeNull();
    // The marked part is the whole block: it starts at the end of the working hours.
    const part = late.closest('[data-block]')?.querySelector('[data-outside]') as HTMLElement;
    expect(part.style.left).toBe('0%');
    expect(part.style.width).toBe('100%');
  });
});

describe('states and details', () => {
  it('gives every mark a text label and a lucide icon', () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    const table = screen.getByRole('table');
    const marks = [...table.querySelectorAll('[data-mark]')];
    expect(new Set(marks.map((m) => m.getAttribute('data-mark')))).toEqual(
      new Set([
        'working-hours',
        'free',
        'away',
        'overbooked',
        'booked-twice',
        'outside-working-hours',
      ]),
    );
    for (const mark of marks) expectLabelAndIcon(mark);
    // The day figures reuse the day view's states, each labelled too.
    for (const state of table.querySelectorAll('[data-state]')) {
      expect(state.querySelector('svg.lucide')).not.toBeNull();
    }
  });

  it('labels the holiday and the incomplete record', () => {
    const holiday = timelineHolidayFixture();
    const [row] = holiday.rows;
    if (!row) throw new Error('fixture');
    const incomplete = {
      ...row,
      employee: {
        ...row.employee,
        id: '01933b8e-0000-7000-8000-000000000399',
        fullName: 'Ivan Shevchuk',
      },
      incomplete: true,
      day: { ...row.day, state: 'incomplete-record' as const, capacityMinutes: null },
    };
    renderAt(<TimelineGrid data={{ ...holiday, rows: [row, incomplete] }} />);
    for (const mark of screen.getByRole('table').querySelectorAll('[data-mark]')) {
      expectLabelAndIcon(mark);
    }
    expect(marksIn(rowOf('Ivan Shevchuk'), 'incomplete-record')).toHaveLength(1);
  });

  it('opens a block’s details read only', async () => {
    renderAt(<TimelineGrid data={timelineFixture()} />);
    const user = userEvent.setup();
    await user.click(
      within(rowOf('Sofia Lys')).getByRole('button', { name: /^Atlas CRM, 2h, 17:00–19:00/ }),
    );
    const details = await screen.findByRole('dialog');
    expect(within(details).getByText('Atlas CRM')).toBeTruthy();
    expect(within(details).getByText('17:00–19:00')).toBeTruthy();
    expect(within(details).getByText(/outside Sofia’s working hours 09:00–17:00/)).toBeTruthy();
    expect(within(details).queryByRole('button', { name: /Edit|Remove/ })).toBeNull();
  });

  it('explains every mark in the legend', () => {
    renderAt(<TimelineLegend />);
    for (const label of Object.values(TIMELINE_MARK_LABEL)) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });
});
