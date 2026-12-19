import type { GestureStepTable, TimelineByPerson } from '@arv/contracts/scheduling';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRoutesStub, data } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATHS } from '~/shared/paths';
import {
  ANNUAL,
  ATLAS,
  COBALT,
  DAY_ATLAS,
  DAY_COBALT,
  effortTimeline,
  TIMELINE_DAY,
  timelineByPerson,
  timelineFixture,
  timelineHolidayFixture,
} from '../test-data';
import type { TimeSelection } from '../timeline';
import { type AllocationEditing, AllocationEditingContext } from './allocation-popover';
import { at, step, stubLayout } from './gesture-test-kit';
import {
  TIMELINE_MARK_LABEL,
  TimelineGrid,
  TimelineLegend,
  type TimelineMark,
  TimelineProjectGrid,
} from './timeline-grid';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderAt(element: React.ReactNode) {
  const Stub = createRoutesStub([{ path: '/schedule/timeline', Component: () => element }]);
  render(<Stub initialEntries={['/schedule/timeline']} />);
}

const fixture = (options?: { leaveReasons?: boolean }) =>
  timelineByPerson(timelineFixture(options));

/** One resource's rows (summary, projects, leave), by the summary row header that names them. */
const rowOf = (name: string) =>
  screen
    .getByRole('rowheader', { name: new RegExp(`^${name}(?! ·)`) })
    .closest('tbody') as HTMLElement;

/** One row under a person, «Olena Kovalenko · Atlas CRM». */
const subRow = (label: string) =>
  screen.getByRole('rowheader', { name: label }).closest('tr') as HTMLElement;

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
    renderAt(<TimelineGrid data={fixture()} />);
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
      'Free 1h 13:00–14:00',
      'Free 1h 16:00–17:00',
    ]);
    expect(marksIn(olena, 'free').map((m) => m.title)).toEqual([
      'Free 13:00–14:00',
      'Free 16:00–17:00',
    ]);
    // The day rail (owner ruling 2026-12-18): the window, the work on it, no fill over the window.
    const summary = olena.querySelector('tr') as HTMLElement;
    expect(summary.querySelector('[data-track] [data-rail-window]')).not.toBeNull();
    expect(summary.querySelectorAll('[data-track] [data-rail="in"]')).toHaveLength(2);
    expect(summary.querySelector('[data-track] [data-window-load]')).toBeNull();
    const figure = summary.querySelector('[data-day-figure]') as HTMLElement;
    expect(figure.textContent).toBe('Partly booked75%6/8');
  });

  it('places each block on the axis, which always covers 00:00–24:00 (AC-21 as amended, S-3)', () => {
    renderAt(<TimelineGrid data={fixture()} />);
    const axis = screen.getByRole('columnheader', { name: /^Time of day 00:00–24:00/ });
    // A tick per hour, 00:00 to 23:00; 24:00 is the end, unlabelled.
    expect(within(axis).getByText('00:00')).toBeTruthy();
    expect(within(axis).getByText('08:00')).toBeTruthy();
    expect(within(axis).getByText('23:00')).toBeTruthy();
    expect(within(axis).queryByText('24:00')).toBeNull();
    const atlas = within(rowOf('Olena Kovalenko')).getByRole('button', { name: /^Atlas CRM/ });
    const box = atlas.closest('[data-block]') as HTMLElement;
    // 09:00–13:00 on a 24-hour axis: from 9/24 for 4/24 of the width.
    expect(Number.parseFloat(box.style.left)).toBeCloseTo((9 / 24) * 100, 5);
    expect(Number.parseFloat(box.style.width)).toBeCloseTo((4 / 24) * 100, 5);
  });

  it('opens its scroller with 08:00 at the left edge of the axis, on the first render only (S-3)', () => {
    // jsdom has no layout: the axis is 24 × 60px wide.
    const real = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.matches('th[data-axis]')) {
        return { left: 248, right: 1688, width: 1440, top: 0, bottom: 40, height: 40 } as DOMRect;
      }
      return real.call(this);
    });
    const Stub = createRoutesStub([
      {
        path: '/schedule/timeline',
        Component: () => (
          <div data-testid="scroller" className="overflow-auto">
            <TimelineGrid data={fixture()} />
          </div>
        ),
      },
    ]);
    const { rerender } = render(<Stub initialEntries={['/schedule/timeline']} />);
    const scroller = screen.getByTestId('scroller');
    // The sticky name column stays put, so 8/24 of the axis is the offset: 08:00 right beside it.
    expect(scroller.scrollLeft).toBe(480);
    // Where the reader scrolls to stays on a later render.
    scroller.scrollLeft = 100;
    rerender(<Stub initialEntries={['/schedule/timeline']} />);
    expect(scroller.scrollLeft).toBe(100);
  });

  it('scrolls to 08:00 from the server-rendered page before hydration, which then keeps it (T35 follow-up)', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return {
        left: 0,
        width: this.matches('th[data-axis]') ? 1440 : 0,
        top: 0,
        height: 0,
      } as DOMRect;
    });
    const Stub = createRoutesStub([
      {
        path: '/schedule/timeline',
        Component: () => (
          <div data-testid="scroller" className="overflow-auto">
            <TimelineGrid data={fixture()} />
          </div>
        ),
      },
    ]);
    render(<Stub initialEntries={['/schedule/timeline']} />);
    const scroller = screen.getByTestId('scroller');
    // The inline script sits right after the table, inside the scroller.
    const script = scroller.querySelector('table + script');
    if (!script?.textContent) throw new Error('no inline script after the timeline table');
    // As the browser runs it while parsing the server's HTML (React never runs it on the client).
    scroller.scrollLeft = 0;
    new Function('document', script.textContent)({ currentScript: script });
    expect(scroller.scrollLeft).toBe(480);
  });

  it('leaves a scroller already scrolled before hydration where it is', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return {
        left: 0,
        width: this.matches('th[data-axis]') ? 1440 : 0,
        top: 0,
        height: 0,
      } as DOMRect;
    });
    const scroller = document.createElement('div');
    document.body.appendChild(scroller);
    Object.defineProperty(scroller, 'scrollLeft', { value: 300, writable: true });
    const Stub = createRoutesStub([
      { path: '/schedule/timeline', Component: () => <TimelineGrid data={fixture()} /> },
    ]);
    render(<Stub initialEntries={['/schedule/timeline']} />, { container: scroller });
    expect(scroller.scrollLeft).toBe(300);
    scroller.remove();
  });

  it('puts the day figure after the window, sticky in view, with no figure column', () => {
    renderAt(<TimelineGrid data={fixture()} />);
    expect(screen.queryByRole('columnheader', { name: 'Day' })).toBeNull();
    const cell = screen.getByRole('cell', {
      name: 'Olena Kovalenko, Tue 24 Nov 2026: Partly booked · 6h of 8h',
    });
    const figure = cell.querySelector('[data-day-figure]') as HTMLElement;
    expect(figure.className).toMatch(/\bsticky\b/);
    expect(figure.className).toMatch(/\bright-1\b/);
    // Late in the day there may be no room after the work: the space before the figure gives way,
    // the figure does not, so it stops at the row's right edge instead of leaving the table.
    expect(figure.className).toMatch(/\bshrink-0\b/);
    expect((figure.previousElementSibling as HTMLElement).className).toMatch(/\bshrink\b/);
    expect((figure.parentElement as HTMLElement).className).toMatch(/\binset-x-0\b/);
    // After the 17:00 window end, 8px on.
    expect((figure.previousElementSibling as HTMLElement).style.flexBasis).toMatch(
      /^calc\(70\.83\d*% \+ 8px\)$/,
    );
    // Sofia works 17:00–19:00 by the clock: the figure goes after it.
    const sofia = rowOf('Sofia Lys').querySelector('[data-day-figure]') as HTMLElement;
    expect((sofia.previousElementSibling as HTMLElement).style.flexBasis).toMatch(
      /^calc\(79\.16\d*% \+ 8px\)$/,
    );
    expect(rowOf('Sofia Lys').querySelector('[data-rail-run="out"]')?.textContent).toBe(
      '2h outside hours',
    );
    // Taras works on a leave day: all of it over, on a hatched rail.
    const taras = rowOf('Taras Melnyk');
    expect(taras.querySelector('[data-rail-window]')?.className).toContain('time-off-hatch');
    expect(taras.querySelectorAll('[data-rail="over"]')).toHaveLength(1);
  });

  it('colours the rail by project when the reader picks it in the legend, and keeps the pick', async () => {
    window.localStorage.removeItem('arv.schedule.rail-colour');
    renderAt(
      <>
        <TimelineGrid data={fixture()} />
        <TimelineLegend />
      </>,
    );
    const part = () => rowOf('Olena Kovalenko').querySelector('[data-rail="in"]') as HTMLElement;
    expect(part().className).toContain('text-chart-3');
    await userEvent.click(screen.getByRole('button', { name: 'Projects' }));
    expect(part().className).not.toContain('text-chart-3');
    expect(part().style.getPropertyValue('--project-hue')).not.toBe('');
    expect(window.localStorage.getItem('arv.schedule.rail-colour')).toBe('project');
    await userEvent.click(screen.getByRole('button', { name: 'Neutral' }));
    expect(part().className).toContain('text-chart-3');
  });

  it('lets the axis shrink to the space left, down to 80px an hour', () => {
    renderAt(<TimelineGrid data={fixture()} />);
    // 24 hours: the table scrolls below 24 × 80px of axis; the day figure rides on the rail.
    expect(screen.getByRole('table').style.minWidth).toBe('calc(var(--namew) + 1920px)');
  });

  it('keeps the whole day when nothing is booked', () => {
    renderAt(<TimelineGrid data={timelineByPerson(timelineHolidayFixture())} />);
    expect(screen.getByRole('columnheader', { name: /^Time of day 00:00–24:00/ })).toBeTruthy();
  });
});

describe('project rows on the timeline (schedule-effort-allocations D-15, AC-14)', () => {
  it('draws per person the summary, one row per project with its bars, then a leave row only with leave (S-4)', () => {
    renderAt(<TimelineGrid data={fixture()} />);
    const olena = rowOf('Olena Kovalenko');
    expect(
      within(olena)
        .getAllByRole('rowheader')
        .map((h) => h.getAttribute('aria-label') ?? 'summary'),
    ).toEqual(['summary', 'Olena Kovalenko · Atlas CRM', 'Olena Kovalenko · Cobalt billing']);
    expect(screen.queryByRole('rowheader', { name: 'Olena Kovalenko · Leave' })).toBeNull();
    // Each bar sits in its own project's row; the summary row has none.
    const atlasRow = subRow('Olena Kovalenko · Atlas CRM');
    expect(within(atlasRow).getByRole('button', { name: /^Atlas CRM, 4h/ })).toBeTruthy();
    expect(within(atlasRow).queryByRole('button', { name: /^Cobalt/ })).toBeNull();
    const summary = olena.querySelector('tr') as HTMLElement;
    expect(summary.querySelectorAll('[data-block]')).toHaveLength(0);
    // Leave sits in the leave row, filling the working hours.
    const leave = subRow('Taras Melnyk · Leave');
    expect(
      within(leave).getByRole('button', { name: /^Sick leave, 8h, 09:00–17:00/ }),
    ).toBeTruthy();
  });

  it('names a bar by its title and marks the part of an allocation that runs on other days', () => {
    renderAt(<TimelineGrid data={effortTimeline()} />);
    const atlas = within(subRow('Olena Kovalenko · Atlas CRM')).getByRole('button', {
      name: 'CRM discovery, 3h, 09:00–12:00, continues from Mon 23 Nov. Open details',
    });
    expect(marksIn(atlas, 'continues')).toHaveLength(1);
    expect(atlas.querySelector('svg.lucide-chevrons-left')).not.toBeNull();
    const cobalt = within(subRow('Olena Kovalenko · Cobalt billing')).getByRole('button', {
      name: 'Cobalt billing, 4h, 13:00–17:00, continues to Wed 25 Nov. Open details',
    });
    expect(cobalt.querySelector('svg.lucide-chevrons-right')).not.toBeNull();
    for (const mark of marksIn(rowOf('Olena Kovalenko'), 'continues')) expectLabelAndIcon(mark);
  });
});

/** The bars with `loggedPieces` (planner-tracker D-09), keeping the row's non-empty list. */
const withLogged = <B extends object>(
  [first, ...rest]: readonly [B, ...B[]],
  loggedPieces: ReadonlyArray<{ date: string; startMinute: number; endMinute: number }>,
): readonly [B, ...B[]] => [
  { ...first, loggedPieces },
  ...rest.map((bar) => ({ ...bar, loggedPieces })),
];

describe('logged time next to the plan (planner-tracker D-09)', () => {
  it('draws the day’s logged time as a strip under the project row’s blocks', () => {
    const view = fixture();
    const withFact = {
      ...view,
      rows: view.rows.map((row) => ({
        ...row,
        projects: row.projects.map((p) =>
          p.project.id !== ATLAS.id
            ? p
            : {
                ...p,
                allocations: withLogged(p.allocations, [
                  { date: '2026-01-01', startMinute: 540, endMinute: 600 },
                  { date: TIMELINE_DAY, startMinute: 540, endMinute: 600 },
                ]),
              },
        ),
      })),
    };
    renderAt(<TimelineGrid data={withFact} />);
    // Only the piece on the day shown.
    expect(subRow('Olena Kovalenko · Atlas CRM').querySelectorAll('[data-fact]')).toHaveLength(1);
    expect(subRow('Olena Kovalenko · Cobalt billing').querySelector('[data-fact]')).toBeNull();
  });
});

describe('folding a person’s rows on the timeline (2026-12-17)', () => {
  it('hides the project rows under the name, keeping the summary row', async () => {
    renderAt(<TimelineGrid data={fixture()} />);
    const user = userEvent.setup();
    const olena = rowOf('Olena Kovalenko');
    expect(within(olena).getAllByRole('row')).toHaveLength(3);
    await user.click(
      within(olena).getByRole('button', { name: /^Olena Kovalenko/, expanded: true }),
    );
    expect(within(rowOf('Olena Kovalenko')).getAllByRole('row')).toHaveLength(1);
  });

  it('folds and unfolds everyone from the People header, the count beside its label', async () => {
    renderAt(<TimelineGrid data={fixture()} />);
    const user = userEvent.setup();
    const header = screen.getByRole('columnheader', { name: /^People/ });
    expect(header.textContent).toBe('People4');
    const rows = () =>
      ['Olena Kovalenko', 'Sofia Lys'].map((n) => within(rowOf(n)).getAllByRole('row').length);
    expect(rows()).toEqual([3, 2]);
    await user.click(within(header).getByRole('button', { name: 'Collapse all' }));
    expect(rows()).toEqual([1, 1]);
    // One person unfolded: the button still folds everyone.
    await user.click(
      within(rowOf('Olena Kovalenko')).getByRole('button', {
        name: /^Olena Kovalenko/,
        expanded: false,
      }),
    );
    expect(rows()).toEqual([3, 1]);
    await user.click(within(header).getByRole('button', { name: 'Collapse all' }));
    expect(rows()).toEqual([1, 1]);
    await user.click(within(header).getByRole('button', { name: 'Expand all' }));
    expect(rows()).toEqual([3, 2]);
  });
});

describe('leave and holidays on the timeline (AC-22)', () => {
  it('fills the working hours with leave and draws work over it with the overbooked mark', () => {
    renderAt(<TimelineGrid data={fixture()} />);
    const taras = rowOf('Taras Melnyk');
    const leave = within(taras).getByRole('button', { name: /^Sick leave, 8h, 09:00–17:00/ });
    expect(leave.closest('[data-block]')?.getAttribute('data-block')).toBe('away');
    expect(leave.querySelector('svg.lucide-plane')).not.toBeNull();

    const work = within(taras).getByRole('button', {
      name: /^Cobalt billing, 2h, 10:00–12:00, overtime/,
    });
    expect(marksIn(work, 'overbooked')).toHaveLength(1);
    // Work on leave is never an overlap.
    expect(marksIn(taras, 'booked-twice')).toEqual([]);
    expect(within(taras).getAllByText(/^Away · 2h/).length).toBeGreaterThan(0);
  });

  it('labels leave «away» for a viewer who may not see its type (AC-29)', () => {
    renderAt(<TimelineGrid data={fixture({ leaveReasons: false })} />);
    const taras = rowOf('Taras Melnyk');
    expect(within(taras).getByRole('button', { name: /^Away, 8h, 09:00–17:00/ })).toBeTruthy();
    expect(screen.queryByText(/Sick leave/)).toBeNull();
  });

  it('shows a resource non-working all day on a public holiday', () => {
    renderAt(<TimelineGrid data={timelineByPerson(timelineHolidayFixture())} />);
    const olena = rowOf('Olena Kovalenko');
    expect(marksIn(olena, 'non-working').map((m) => m.textContent)).toEqual([
      'Non-working all day',
    ]);
    expect(marksIn(olena, 'working-hours')).toEqual([]);
    // Where the working hours would be, under the name, not over the track (owner, 2026-12-17).
    const [mark] = marksIn(olena, 'non-working');
    expect(mark?.closest('th')).not.toBeNull();
    expect(mark?.closest('[data-track]')).toBeNull();
    expect(within(olena).queryAllByRole('button')).toEqual([]);
    // Nothing booked and no window: no rail and no figure, the state under the name says it.
    expect(olena.querySelector('[data-rail-window], [data-day-figure]')).toBeNull();
  });
});

describe('overlaps and work outside working hours (AC-25, AC-26)', () => {
  it('marks the time booked twice, naming both projects, on both blocks', () => {
    renderAt(<TimelineGrid data={fixture()} />);
    const iryna = rowOf('Iryna Bondar');
    const [twice] = marksIn(iryna, 'booked-twice');
    expect(twice?.textContent).toBe('Booked twice 11:00–12:00');
    expect(twice?.getAttribute('title')).toBe(
      'Booked twice 11:00–12:00: Atlas CRM and Cobalt billing',
    );
    expect(
      within(iryna).getByRole('button', { name: /^Atlas CRM, 4h, 09:00–13:00, booked twice/ }),
    );
    expect(
      within(iryna).getByRole('button', { name: /^Cobalt billing, 1h, 11:00–12:00, booked twice/ }),
    );
  });

  it('draws the overlap hatch on the summary track, with its band in full beneath', () => {
    renderAt(<TimelineGrid data={fixture()} />);
    const summary = rowOf('Iryna Bondar').querySelector('tr') as HTMLElement;
    const hatch = summary.querySelector('[data-overlap-hatch]') as HTMLElement;
    expect(hatch.className).not.toMatch(/\bopacity-/);
    const band = summary.querySelector('[data-overlap-band]') as HTMLElement;
    expect(band.style.left).toBe(hatch.style.left);
    expect(band.style.width).toBe(hatch.style.width);
    // The track is its own stacking context: nothing rises over the sticky columns.
    expect(hatch.closest('td')?.className).toContain('isolate');
  });

  it('lets a short block drop its hours before it cuts the name, keeping both in its name', () => {
    renderAt(<TimelineGrid data={fixture()} />);
    const atlas = within(rowOf('Olena Kovalenko')).getByRole('button', { name: /^Atlas CRM, 4h/ });
    expect(atlas.className).toContain('@container');
    const hours = atlas.querySelector('[data-block-hours]') as HTMLElement;
    expect(hours.textContent).toBe('4h');
    expect(hours.className).toContain('@max-[5rem]:hidden');
  });

  it('marks the part outside working hours, with no warning', () => {
    renderAt(<TimelineGrid data={fixture()} />);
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
    renderAt(<TimelineGrid data={fixture()} />);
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
    const holiday = timelineByPerson(timelineHolidayFixture());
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

  it('opens a block’s details read only without the board’s editing context', async () => {
    renderAt(<TimelineGrid data={fixture()} />);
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
    for (const [mark, label] of Object.entries(TIMELINE_MARK_LABEL)) {
      if (mark === 'booked-twice') continue;
      expect(screen.getByText(label)).toBeTruthy();
    }
    // Saves no longer produce overlaps (owner ruling 2026-12-04), as on the days legend.
    expect(screen.queryByText('Booked twice')).toBeNull();
  });
});

// ---------- the timeline as an editor sees it (schedule-effort-allocations T18) ----------

/** 100 px an hour from 00:00 at x = 0: the axis is 00:00–24:00. */
const HOUR_PX = 100;
const xAt = (hour: number, minute = 0) => (hour * 60 + minute) * (HOUR_PX / 60);

/** jsdom has no layout: the axis header and every track span the axis at 100 px an hour. */
function stubTracks(hours: number) {
  const real = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('[data-track], th[data-axis]')) {
      const width = hours * HOUR_PX;
      return {
        left: 0,
        right: width,
        width,
        top: 0,
        bottom: 28,
        height: 28,
        x: 0,
        y: 0,
      } as DOMRect;
    }
    return real.call(this);
  });
}

const quarterTable = (
  allocationId: string,
  kind: GestureStepTable['kind'],
  positions: GestureStepTable['positions'],
): GestureStepTable => ({
  allocationId,
  version: 1,
  kind,
  scale: 'quarter',
  from: TIMELINE_DAY as never,
  to: TIMELINE_DAY as never,
  positions,
});

/** The grid inside the board's editing context, with the allocation action and a table read. */
function renderEditor({
  timeline = effortTimeline(),
  tables = {} as Record<string, GestureStepTable>,
  onSelect = undefined as ((s: TimeSelection) => void) | undefined,
  canEdit = true,
} = {}) {
  stubLayout();
  stubTracks(24);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (href: string) => {
      const query = new URL(href, 'http://web.test').searchParams;
      const table = tables[`${query.get('allocationId')}:${query.get('gesture')}`];
      expect(query.get('scale')).toBe('quarter');
      expect(query.get('from')).toBe(TIMELINE_DAY);
      expect(query.get('weeks')).toBe('1');
      return Response.json({ ok: true, table });
    }),
  );
  const sent: Array<Record<string, FormDataEntryValue>> = [];
  const report = vi.fn();
  const editing: AllocationEditing = {
    canEdit,
    today: '2026-11-16',
    open: vi.fn(),
    openHistory: vi.fn(),
    gestures: { report },
  };
  const Stub = createRoutesStub([
    {
      path: '/schedule/timeline',
      Component: () => (
        <AllocationEditingContext.Provider value={editing}>
          <TimelineGrid data={timeline as TimelineByPerson} onSelect={onSelect} />
        </AllocationEditingContext.Provider>
      ),
    },
    {
      path: PATHS.allocations,
      action: async ({ request }) => {
        sent.push(Object.fromEntries(await request.formData()));
        return data({ ok: true, intent: 'change', allocationId: DAY_COBALT });
      },
    },
  ]);
  render(<Stub initialEntries={['/schedule/timeline']} />);
  return { sent, report };
}

const barRoot = (name: RegExp) =>
  screen.getByRole('button', { name }).closest('[data-gesture-bar]') as HTMLElement;

const pointer = (type: 'down' | 'move' | 'up', el: Element, clientX: number) => {
  const init = { clientX, pointerId: 1, button: 0, isPrimary: true };
  if (type === 'down') fireEvent.pointerDown(el, init);
  else if (type === 'move') fireEvent.pointerMove(el, init);
  else fireEvent.pointerUp(el, init);
};

describe('dragging on the timeline at 15 minutes (AC-09, AC-10; ADR-0003)', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it('moves a bar by 15 minutes, keeping its estimate, and saves without a dialog (AC-09)', async () => {
    const { sent, report } = renderEditor({
      tables: {
        [`${DAY_COBALT}:move`]: quarterTable(DAY_COBALT, 'move', [
          step(-1, at(TIMELINE_DAY, 765), at('2026-11-25', 645), { estimateMinutes: 360 }),
          step(1, at(TIMELINE_DAY, 795), at('2026-11-25', 675), { estimateMinutes: 360 }),
          step(2, at(TIMELINE_DAY, 810), at('2026-11-25', 690), { estimateMinutes: 360 }),
        ]),
      },
    });
    const bar = barRoot(/^Cobalt billing, 4h/);
    // Grabbed at 14:00, let go at 14:15: one step of 15 working minutes later.
    pointer('down', bar, xAt(14));
    pointer('move', bar, xAt(14, 10));
    pointer('move', bar, xAt(14, 15));
    await screen.findByRole('region', { name: 'Change preview' });
    // The frame and the shadow hug the 36 px face, not the 48 px button.
    for (const lifted of bar.querySelectorAll<HTMLElement>('.shadow-md, .border-dashed')) {
      expect([lifted.style.top, lifted.style.bottom]).toEqual(['6px', '6px']);
    }
    expect(bar.querySelector('.shadow-md')).not.toBeNull();
    pointer('up', bar, xAt(14, 15));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      intent: 'gesture',
      kind: 'move',
      allocationId: DAY_COBALT,
      version: '2',
      startsOn: TIMELINE_DAY,
      startsAtMinute: '795',
    });
    expect(sent[0]).not.toHaveProperty('estimateMinutes');
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(expect.objectContaining({ tone: 'done' })),
    );
  });

  it('drags the right edge of a bar that ends this day to change its estimate (AC-10)', async () => {
    const { sent } = renderEditor({
      tables: {
        [`${DAY_ATLAS}:end`]: quarterTable(DAY_ATLAS, 'end', [
          // The run of the day shown, Tue 09:00–12:00 (planner-tracker D-11).
          step(1, at(TIMELINE_DAY, 540), at(TIMELINE_DAY, 735), { estimateMinutes: 195 }),
          step(2, at(TIMELINE_DAY, 540), at(TIMELINE_DAY, 750), { estimateMinutes: 210 }),
          step(4, at(TIMELINE_DAY, 540), at(TIMELINE_DAY, 780), { estimateMinutes: 240 }),
        ]),
      },
    });
    const bar = barRoot(/^CRM discovery/);
    const handle = bar.querySelector('[data-gesture-handle="end"]') as HTMLElement;
    expect(handle).not.toBeNull();
    // Every run that ends this day has a right edge to drag: Cobalt's Tuesday too, though the
    // booking goes on on Wednesday (planner-tracker D-11).
    expect(barRoot(/^Cobalt billing/).querySelector('[data-gesture-handle="end"]')).not.toBeNull();
    pointer('down', handle, xAt(12));
    pointer('move', handle, xAt(12, 30));
    pointer('move', handle, xAt(13));
    const preview = await screen.findByRole('region', { name: 'Change preview' });
    await waitFor(() => expect(preview.textContent).toContain('Estimate 3h → 4h'));
    pointer('up', handle, xAt(13));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: 'end',
      allocationId: DAY_ATLAS,
      version: '3',
      detachDay: TIMELINE_DAY,
      startsOn: TIMELINE_DAY,
      startsAtMinute: '540',
      estimateMinutes: '240',
      byClock: 'false',
    });
  });
});

// planner-tracker D-11, T04 (AC-09, AC-27): CRM discovery runs Mon 23 09:00 – Tue 24 12:00; the
// timeline shows Tuesday, so a drag takes Tuesday's piece and Monday stays.
describe('dragging the day shown, with the step outlined (planner-tracker D-11, AC-09)', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it('drags the day’s piece alone, outlining what it pushes', async () => {
    const { sent } = renderEditor({
      tables: {
        [`${DAY_ATLAS}:move`]: quarterTable(DAY_ATLAS, 'move', [
          step(7, at(TIMELINE_DAY, 645), at(TIMELINE_DAY, 825), {
            estimateMinutes: 180,
            shifted: [
              {
                allocationId: DAY_COBALT,
                kind: 'shifted',
                project: COBALT,
                title: null,
                before: { startsAt: at(TIMELINE_DAY, 780), endsAt: at('2026-11-25', 660) } as never,
                after: { startsAt: at(TIMELINE_DAY, 825), endsAt: at('2026-11-25', 705) } as never,
                touchesPast: false,
                overflow: { pastEmploymentEnd: false, pastProjectClose: false },
              },
            ],
          }),
        ]),
      },
    });
    const bar = barRoot(/^CRM discovery/);
    const init = { pointerId: 1, button: 0, isPrimary: true };
    // Grabbed at 10:00, let go at 11:45: Tuesday's 3 h then run 10:45–13:45.
    fireEvent.pointerDown(bar, { ...init, clientX: xAt(10) });
    fireEvent.pointerMove(bar, { ...init, clientX: xAt(11, 45) });
    const preview = await screen.findByRole('region', { name: 'Change preview' });
    await waitFor(() => expect(preview.textContent).toContain('10:45'));
    expect(preview.textContent).toContain('Moving Atlas CRM');
    const calls = vi.mocked(fetch).mock.calls.map(([href]) => new URL(String(href), 'http://w'));
    expect(calls[0]?.searchParams.get('gesture')).toBe('move');
    expect(calls[0]?.searchParams.get('date')).toBe(TIMELINE_DAY);
    // The block itself shows where the day goes; Cobalt is outlined where it is pushed, 45
    // minutes on (AC-09).
    const outlineIn = (row: string) =>
      document.querySelector<HTMLElement>(`[data-row="${row}"] [data-step-outline="moved"]`);
    expect(outlineIn('Olena Kovalenko · Atlas CRM')).toBeNull();
    const cobalt = outlineIn('Olena Kovalenko · Cobalt billing');
    expect(cobalt?.textContent).toBe('+45m');
    expect(cobalt?.style.left).toBe(`${(825 / 1440) * 100}%`);
    fireEvent.pointerUp(bar, { ...init, clientX: xAt(11, 45) });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      kind: 'move',
      allocationId: DAY_ATLAS,
      detachDay: TIMELINE_DAY,
      startsOn: TIMELINE_DAY,
      startsAtMinute: '645',
      byClock: 'false',
    });
  });
});

describe('timeline fixes before release (open questions 4–6, 2026-12-03)', () => {
  const LEAVE_ID = '01933b8e-0000-7000-8000-000000001399';
  /** The effort timeline with Olena on leave today only. */
  const withLeave = (): TimelineByPerson => {
    const timeline = effortTimeline();
    const [row] = timeline.rows;
    if (!row) throw new Error('no row');
    return {
      ...timeline,
      rows: [
        {
          ...row,
          leave: [
            {
              id: LEAVE_ID,
              project: ANNUAL,
              startsOn: TIMELINE_DAY,
              endsOn: TIMELINE_DAY,
              minutesPerWeek: [],
              needsAttention: null,
              version: 4,
              lastChangedBy: { id: '01933b8e-0000-7000-8000-000000000201', name: 'Marko Ivanov' },
              lastChangedAt: new Date('2026-11-10T09:00:00Z'),
            },
          ],
        },
      ] as TimelineByPerson['rows'],
    };
  };
  const leaveStep = (steps: number, date: string) =>
    step(steps, at(date, 0), at(date, 1440), { estimateMinutes: null });

  beforeEach(() => {
    vi.useRealTimers();
  });

  it('previews a bar that continues from an earlier day from where it is drawn (question 4)', async () => {
    renderEditor({
      tables: {
        [`${DAY_ATLAS}:move`]: quarterTable(DAY_ATLAS, 'move', [
          step(1, at(TIMELINE_DAY, 540), at(TIMELINE_DAY, 1020), { estimateMinutes: 660 }),
        ]),
      },
    });
    const user = userEvent.setup();
    const control = screen.getByRole('button', { name: /^CRM discovery/ });
    control.focus();
    await user.keyboard('m');
    await user.keyboard('{ArrowRight}');
    const preview = await screen.findByRole('region', { name: 'Change preview' });
    await waitFor(() => expect(preview.textContent).toContain('Tue 24 Nov 09:00'));
    // Drawn today at 09:00–12:00; now 09:00–17:00 today: it stays at 09:00 and grows by 5 hours.
    const moved = barRoot(/^CRM discovery/).querySelector<HTMLElement>('div[style]');
    expect(moved?.style.transform).toBe('translateX(0px)');
    expect(moved?.style.width).toBe(`${100 + 5 * HOUR_PX}px`);
    await user.keyboard('{Escape}');
  });

  it('drags leave past the end of the day to the next working day (question 5)', async () => {
    const { sent } = renderEditor({
      timeline: withLeave(),
      tables: {
        [`${LEAVE_ID}:move`]: quarterTable(LEAVE_ID, 'move', [
          leaveStep(-1, '2026-11-23'),
          leaveStep(1, '2026-11-25'),
          leaveStep(2, '2026-11-26'),
        ]),
      },
    });
    const bar = barRoot(/^Annual leave/);
    pointer('down', bar, xAt(12));
    pointer('move', bar, xAt(14));
    const preview = await screen.findByRole('region', { name: 'Change preview' });
    // Still inside the day: where it was.
    await waitFor(() => expect(preview.textContent).toContain('nothing changes'));
    pointer('move', bar, xAt(24, 30));
    await waitFor(() => expect(preview.textContent).toContain('Wed 25 Nov'));
    pointer('up', bar, xAt(24, 30));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      intent: 'gesture',
      kind: 'move',
      leave: 'true',
      allocationId: LEAVE_ID,
      version: '4',
      startsOn: '2026-11-25',
      endsOn: '2026-11-25',
    });
  });

  it('moves leave by working days from the keyboard too (question 5, AC-19)', async () => {
    const { sent } = renderEditor({
      timeline: withLeave(),
      tables: {
        [`${LEAVE_ID}:move`]: quarterTable(LEAVE_ID, 'move', [
          leaveStep(-1, '2026-11-23'),
          leaveStep(1, '2026-11-25'),
          leaveStep(2, '2026-11-26'),
        ]),
      },
    });
    const user = userEvent.setup();
    screen.getByRole('button', { name: /^Annual leave/ }).focus();
    await user.keyboard('m');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    const preview = await screen.findByRole('region', { name: 'Change preview' });
    await waitFor(() => expect(preview.textContent).toContain('Thu 26 Nov'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ leave: 'true', startsOn: '2026-11-26', endsOn: '2026-11-26' });
  });

  it('marks a bar booked by the clock, in its name and its details (overtime BRIEF «Bar marker»)', async () => {
    const timeline = effortTimeline();
    const byClock = {
      ...timeline,
      rows: timeline.rows.map((row) => ({
        ...row,
        projects: row.projects.map((p) => ({
          ...p,
          allocations: p.allocations.map((bar) => ({ ...bar, byClock: true })),
        })),
      })),
    } as unknown as TimelineByPerson;
    renderEditor({ timeline: byClock, canEdit: false });
    const trigger = screen.getByRole('button', { name: /^CRM discovery.*booked by the clock/ });
    expect(trigger.querySelector('[data-mark="by-clock"]')?.textContent).toBe('By the clock');
    const user = userEvent.setup();
    await user.click(trigger);
    const details = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    expect(within(details).getByText(/^Booked by the clock/)).toBeTruthy();
  });

  it('opens a bar’s History for a viewer, with no Edit and no drag (question 6)', async () => {
    renderEditor({ canEdit: false });
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: /^CRM discovery.*Open details$/ });
    expect(trigger.closest('[data-gesture-bar]')).toBeNull();
    await user.click(trigger);
    const details = await screen.findByRole('dialog', { name: 'Atlas CRM' });
    expect(within(details).getByRole('button', { name: 'History' })).toBeTruthy();
    expect(within(details).queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

describe('selecting a time range on empty space (AC-12)', () => {
  it('hands on 13:00–16:30 selected on a project row, on the 15-minute grid', () => {
    const onSelect = vi.fn();
    renderEditor({ onSelect });
    const track = subRow('Olena Kovalenko · Atlas CRM').querySelector(
      '[data-track]',
    ) as HTMLElement;
    pointer('down', track, xAt(13, 2));
    pointer('move', track, xAt(15));
    expect(track.querySelector('[data-selection]')?.textContent).toBe('13:00–15:00');
    pointer('move', track, xAt(16, 28));
    pointer('up', track, xAt(16, 28));
    expect(onSelect).toHaveBeenCalledWith({
      employeeId: '01933b8e-0000-7000-8000-000000000301',
      projectId: ATLAS.id,
      date: TIMELINE_DAY,
      startMinute: 780,
      endMinute: 990,
    });
    expect(track.querySelector('[data-selection]')).toBeNull();
  });

  it('hands on a range reaching into the evening as any other (the form ticks «Any time», D-07)', () => {
    const onSelect = vi.fn();
    renderEditor({ onSelect });
    const track = subRow('Olena Kovalenko · Atlas CRM').querySelector(
      '[data-track]',
    ) as HTMLElement;
    pointer('down', track, xAt(18));
    pointer('move', track, xAt(21));
    pointer('up', track, xAt(21));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ startMinute: 1080, endMinute: 1260 }),
    );
  });

  it('takes no click or selection on the summary row: it is the day’s status (owner, 2026-12-18)', () => {
    const onSelect = vi.fn();
    renderEditor({ onSelect });
    const track = rowOf('Olena Kovalenko').querySelector('[data-track]') as HTMLElement;
    expect(track.className).not.toContain('cursor-cell');
    pointer('move', track, xAt(13, 20));
    expect(track.querySelector('[data-hover-cell]')).toBeNull();
    pointer('down', track, xAt(13));
    pointer('up', track, xAt(13));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('gives every person an empty row to book in, after the project rows, for editors only', () => {
    const onSelect = vi.fn();
    renderEditor({ onSelect });
    const olena = rowOf('Olena Kovalenko');
    expect(within(olena).getAllByRole('rowheader').at(-1)?.getAttribute('aria-label')).toBe(
      'Olena Kovalenko · New allocation',
    );
    const timeline = effortTimeline();
    const bare = {
      ...timeline,
      rows: timeline.rows.map((row) => ({ ...row, projects: [] })),
    } as unknown as TimelineByPerson;
    cleanup();
    renderEditor({ timeline: bare, onSelect });
    const track = subRow('Olena Kovalenko · New allocation').querySelector(
      '[data-track]',
    ) as HTMLElement;
    pointer('down', track, xAt(9));
    pointer('up', track, xAt(9));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: null, startMinute: 540, endMinute: 600 }),
    );
    cleanup();
    renderEditor({ timeline: bare, canEdit: false });
    expect(
      screen.queryByRole('rowheader', { name: 'Olena Kovalenko · New allocation' }),
    ).toBeNull();
  });

  it('takes the hour cell under a click without a drag, as a day cell’s click does', () => {
    const onSelect = vi.fn();
    renderEditor({ onSelect });
    const track = subRow('Olena Kovalenko · Atlas CRM').querySelector(
      '[data-track]',
    ) as HTMLElement;
    pointer('down', track, xAt(13, 20));
    pointer('up', track, xAt(13, 20));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: ATLAS.id, startMinute: 780, endMinute: 840 }),
    );
  });

  it('shows the hour cell a click would take, with a plus, while hovering empty space', () => {
    renderEditor({ onSelect: vi.fn() });
    const track = subRow('Olena Kovalenko · Atlas CRM').querySelector(
      '[data-track]',
    ) as HTMLElement;
    pointer('move', track, xAt(13, 20));
    const cell = track.querySelector<HTMLElement>('[data-hover-cell]');
    expect(cell).not.toBeNull();
    expect(cell?.querySelector('svg.lucide-plus')).not.toBeNull();
    // As tall as a booking's face, 6px in, with its corners.
    expect(cell?.style.top).toBe('6px');
    expect(cell?.style.height).toBe('36px');
    expect(cell?.className).toContain('rounded-sm');
    fireEvent.pointerLeave(track);
    expect(track.querySelector('[data-hover-cell]')).toBeNull();
  });

  it('draws a time cursor down the whole table at the mouse, with its time on the axis', () => {
    renderEditor({ onSelect: vi.fn() });
    const table = screen.getByRole('table');
    fireEvent.pointerMove(table, { clientX: xAt(13, 30), pointerType: 'mouse' });
    expect(table.hasAttribute('data-cursor')).toBe(true);
    expect(Number.parseFloat(table.style.getPropertyValue('--cursor-x'))).toBeCloseTo(
      (13.5 / 24) * 100,
      1,
    );
    expect(table.querySelector('[data-cursor-label]')?.textContent).toBe('13:30');
    // A line in the axis and in every track, the summary rows' too.
    expect(table.querySelectorAll('[data-cursor-line]').length).toBe(
      table.querySelectorAll('[data-track]').length + 1,
    );
    fireEvent.pointerLeave(table);
    expect(table.hasAttribute('data-cursor')).toBe(false);
    // Not for touch.
    fireEvent.pointerMove(table, { clientX: xAt(13, 30), pointerType: 'touch' });
    expect(table.hasAttribute('data-cursor')).toBe(false);
  });

  it('shades the name column’s right edge only while the axis is scrolled under it', () => {
    const scroller = document.createElement('div');
    document.body.appendChild(scroller);
    let left = 0;
    Object.defineProperty(scroller, 'scrollLeft', {
      get: () => left,
      set: (v: number) => {
        left = v;
      },
    });
    const Stub = createRoutesStub([
      { path: '/schedule/timeline', Component: () => <TimelineGrid data={fixture()} /> },
    ]);
    render(<Stub initialEntries={['/schedule/timeline']} />, { container: scroller });
    const table = screen.getByRole('table');
    left = 0;
    fireEvent.scroll(scroller);
    expect(table.hasAttribute('data-scrolled-x')).toBe(false);
    left = 480;
    fireEvent.scroll(scroller);
    expect(table.hasAttribute('data-scrolled-x')).toBe(true);
    const name = screen.getByRole('rowheader', { name: /^Olena Kovalenko(?! ·)/ });
    expect(name.className).toContain('group-data-[scrolled-x]/sticky:after:block');
    scroller.remove();
  });

  it('shows no hover on an hour cell a booking touches (owner, 2026-12-18)', () => {
    renderEditor({ onSelect: vi.fn() });
    const track = subRow('Olena Kovalenko · Atlas CRM').querySelector(
      '[data-track]',
    ) as HTMLElement;
    const atlas = track.querySelector('[data-block]') as HTMLElement;
    const [start, end] = [
      Number.parseFloat(atlas.style.left),
      Number.parseFloat(atlas.style.width),
    ];
    // The hour just before the booking is free: hovered.
    const free = Math.floor((start / 100) * 24) - 1;
    pointer('move', track, xAt(free, 20));
    expect(track.querySelector('[data-hover-cell]')).not.toBeNull();
    // The booking's last hour, where it may end inside the cell: no hover.
    const last = Math.ceil(((start + end) / 100) * 24) - 1;
    pointer('move', track, xAt(last, 50));
    expect(track.querySelector('[data-hover-cell]')).toBeNull();
  });

  it('keeps a project row’s project, and selects right to left too', () => {
    const onSelect = vi.fn();
    renderEditor({ onSelect });
    const track = subRow('Olena Kovalenko · Atlas CRM').querySelector(
      '[data-track]',
    ) as HTMLElement;
    pointer('down', track, xAt(16));
    pointer('move', track, xAt(14));
    pointer('up', track, xAt(14));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: ATLAS.id, startMinute: 840, endMinute: 960 }),
    );
  });

  it('never starts a selection from a press on a bar: that is the bar’s gesture', async () => {
    const onSelect = vi.fn();
    renderEditor({
      onSelect,
      tables: {
        [`${DAY_COBALT}:move`]: quarterTable(DAY_COBALT, 'move', [
          step(1, at(TIMELINE_DAY, 795), at('2026-11-25', 675), { estimateMinutes: 360 }),
        ]),
      },
    });
    const bar = barRoot(/^Cobalt billing, 4h/);
    pointer('down', bar, xAt(14));
    pointer('move', bar, xAt(14, 15));
    await screen.findByRole('region', { name: 'Change preview' });
    expect(screen.getByRole('table').querySelector('[data-selection]')).toBeNull();
    pointer('up', bar, xAt(14, 15));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('offers no selection without `onSelect` (view-only users)', () => {
    renderEditor({ canEdit: false });
    const track = rowOf('Olena Kovalenko').querySelector('[data-track]') as HTMLElement;
    expect(track.className).not.toContain('cursor-cell');
    pointer('down', track, xAt(13));
    pointer('move', track, xAt(16));
    expect(track.querySelector('[data-selection]')).toBeNull();
    expect(track.querySelector('[data-hover-cell]')).toBeNull();
    // Nor any dragging: viewers get no gesture layer.
    expect(screen.getByRole('table').querySelector('[data-gesture-bar]')).toBeNull();
  });
});

// ---------- by project (owner, 2026-12-19) ----------

/** A project's rows on the timeline by project, by the group header that names it. */
const groupOf = (name: string) => {
  const group = [...document.querySelectorAll<HTMLElement>('tbody[data-project]')].find((body) =>
    body.querySelector('th')?.textContent?.startsWith(name),
  );
  if (!group) throw new Error(`No project group ${name}`);
  return group;
};

describe('the timeline by project (owner, 2026-12-19)', () => {
  it('lists each project with its people, their bars on it alone, with no day rail', () => {
    renderAt(<TimelineProjectGrid data={fixture()} />);
    screen.getByRole('table', { name: 'Timeline for Tue 24 Nov 2026 by project' });
    expect(screen.getByRole('columnheader', { name: /^Projects/ }).textContent).toMatch(
      /^Projects\d+/,
    );
    const atlas = groupOf('Atlas CRM');
    const olena = within(atlas).getByRole('rowheader', { name: 'Atlas CRM · Olena Kovalenko' });
    expect(
      within(subRow('Atlas CRM · Olena Kovalenko')).getByRole('button', {
        name: /^Atlas CRM, 4h, 09:00–13:00/,
      }),
    ).toBeTruthy();
    expect(within(atlas).queryByRole('button', { name: /^Cobalt/ })).toBeNull();
    // The name with the team and the day's working hours; no rail, free time or day figure.
    expect(olena.textContent).toContain('09:00–17:00');
    expect(marksIn(olena, 'working-hours')).toHaveLength(1);
    expect(document.querySelector('[data-day-figure]')).toBeNull();
    expect(marksIn(document.body, 'free')).toHaveLength(0);
  });

  it('draws on the project row when anyone works on it, joined, with its hours', () => {
    renderAt(<TimelineProjectGrid data={fixture()} />);
    const header = groupOf('Cobalt billing').querySelector('tr') as HTMLElement;
    const spans = [...header.querySelectorAll('[data-project-span]')].map((s) =>
      s.getAttribute('title'),
    );
    // Taras 10–12 and Iryna 11–12 join; Olena 14–16 stands apart: 5h in all.
    expect(spans).toEqual(['10:00–12:00', '14:00–16:00']);
    expect(header.querySelector('[data-project-figure]')?.textContent).toBe('5h');
    expect(within(header).getByRole('cell').getAttribute('aria-label')).toBe(
      'Cobalt billing, Tue 24 Nov 2026: 5h booked',
    );
  });

  it('runs the project row’s track down its whole cell, so the «now» line has no break', () => {
    renderAt(<TimelineProjectGrid data={fixture()} />);
    const header = groupOf('Cobalt billing').querySelector('tr') as HTMLElement;
    const track = header.querySelector('[data-track]') as HTMLElement;
    expect(track.className.split(' ')).toEqual(expect.arrayContaining(['absolute', 'inset-0']));
    expect(track.style.height).toBe('');
  });

  it('puts leave in its own group after the projects, its row showing who is away', () => {
    renderAt(<TimelineProjectGrid data={fixture({ leaveReasons: true })} />);
    const leave = subRow('Sick leave · Taras Melnyk');
    expect(
      within(leave).getByRole('button', { name: /^Sick leave, 8h, 09:00–17:00/ }),
    ).toBeTruthy();
    const header = groupOf('Sick leave').querySelector('tr') as HTMLElement;
    expect(header.querySelector('[data-project-figure]')?.textContent).toBe('1 away');
    const names = [...document.querySelectorAll('tbody[data-project]')].map(
      (b) => b.querySelector('th')?.textContent ?? '',
    );
    expect(names.at(-1)).toContain('Sick leave');
  });

  it('folds a project, and every project from the header', async () => {
    renderAt(<TimelineProjectGrid data={fixture()} />);
    const user = userEvent.setup();
    const rows = () => within(groupOf('Atlas CRM')).getAllByRole('row').length;
    const open = rows();
    expect(open).toBeGreaterThan(1);
    await user.click(within(groupOf('Atlas CRM')).getByRole('button', { expanded: true }));
    expect(rows()).toBe(1);
    const header = screen.getByRole('columnheader', { name: /^Projects/ });
    await user.click(within(header).getByRole('button', { name: 'Collapse all' }));
    expect(within(groupOf('Cobalt billing')).getAllByRole('row')).toHaveLength(1);
    await user.click(within(header).getByRole('button', { name: 'Expand all' }));
    expect(rows()).toBe(open);
  });

  it('books on the project of the row selected, for that person; leave rows take none', () => {
    stubTracks(24);
    const onSelect = vi.fn();
    renderAt(<TimelineProjectGrid data={fixture({ leaveReasons: true })} onSelect={onSelect} />);
    const track = subRow('Atlas CRM · Olena Kovalenko').querySelector(
      '[data-track]',
    ) as HTMLElement;
    pointer('down', track, xAt(14));
    pointer('move', track, xAt(16));
    pointer('up', track, xAt(16));
    expect(onSelect).toHaveBeenCalledWith({
      employeeId: '01933b8e-0000-7000-8000-000000000301',
      projectId: ATLAS.id,
      date: TIMELINE_DAY,
      startMinute: 840,
      endMinute: 960,
    });
    const leave = subRow('Sick leave · Taras Melnyk').querySelector('[data-track]') as HTMLElement;
    expect(leave.className).not.toContain('cursor-cell');
  });

  it('lists a member of an open project with no work on it that day, on an empty row', () => {
    const view = fixture();
    const taras = view.rows.find((r) => r.employee.fullName === 'Taras Melnyk');
    renderAt(
      <TimelineProjectGrid
        data={view}
        membership={{
          projects: [
            { ...ATLAS, type: 'client', closeDate: null, memberIds: [taras?.employee.id ?? ''] },
          ],
          project: null,
        }}
      />,
    );
    const row = subRow('Atlas CRM · Taras Melnyk');
    expect(row.querySelectorAll('[data-block]')).toHaveLength(0);
  });

  it('shows what it is given for no group at all', () => {
    renderAt(
      <TimelineProjectGrid
        data={{ ...fixture(), rows: [] }}
        empty={<p>No projects match these filters.</p>}
      />,
    );
    expect(screen.getByText('No projects match these filters.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('a project’s hours on the day (owner, 2026-12-19, after the first design)', () => {
  it('shows the day’s hours in the project block, none for leave', () => {
    renderAt(<TimelineProjectGrid data={fixture({ leaveReasons: true })} />);
    expect(groupOf('Cobalt billing').querySelector('[data-project-total]')?.textContent).toBe('5h');
    expect(groupOf('Sick leave').querySelector('[data-project-total]')).toBeNull();
  });
});
