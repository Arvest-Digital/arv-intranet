import { Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { EDIT_ALLOCATIONS } from '../permissions';
import type { BookedSegment, Holidays, ScheduleTerms } from './capacity';
import { allocationBars, dayCells, dayRow } from './daily-figures';
import { hoursToTicks } from './ticks';
import { employmentEndView, type Viewer } from './visibility';
import type { CellState, ScheduledAllocation } from './weekly-figures';

// The current week starts Monday 16 November 2026; the window is that week and the next.
const MON = '2026-11-16';
const TUE = '2026-11-17';
const WED = '2026-11-18';
const THU = '2026-11-19';
const FRI = '2026-11-20';
const SAT = '2026-11-21';
const SUN = '2026-11-22';
const MON2 = '2026-11-23';
const TUE2 = '2026-11-24';
const WED2 = '2026-11-25';
const THU2 = '2026-11-26';
const FRI2 = '2026-11-27';
const SAT2 = '2026-11-28';
const SUN2 = '2026-11-29';

const NO_HOLIDAYS: Holidays = new Set();
const h = hoursToTicks;

const terms = (overrides: Partial<ScheduleTerms> = {}): ScheduleTerms => ({
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
  reserveMinutes: 60,
  ...overrides,
});

const work = (
  period: 'day' | 'week',
  hours: number,
  startsOn: string,
  endsOn: string,
): ScheduledAllocation => ({
  segments: [
    {
      startsOn,
      endsOn,
      startsAtMinute: 540,
      endsAtMinute: 540 + (period === 'week' ? (hours * 60) / 5 : hours * 60),
    },
  ],
});

const leave = (startsOn: string, endsOn: string): ScheduledAllocation => ({
  segments: [{ startsOn, endsOn, startsAtMinute: null, endsAtMinute: null } as BookedSegment],
});

type Row = {
  date: string;
  capacity: number | null;
  allocated: number;
  away: boolean;
  state: CellState;
  overbooked: boolean;
};

const shape = (cells: ReturnType<typeof dayCells>): Row[] =>
  cells.map((cell) => ({
    date: cell.date,
    capacity: Option.getOrNull(cell.capacity),
    allocated: cell.allocated,
    away: cell.away,
    state: cell.state,
    overbooked: cell.overbooked,
  }));

const row = (
  date: string,
  capacity: number | null,
  allocated: number,
  state: CellState,
  extra: Partial<Pick<Row, 'away' | 'overbooked'>> = {},
): Row => ({
  date,
  capacity: capacity === null ? null : h(capacity),
  allocated: h(allocated),
  away: false,
  overbooked: false,
  state,
  ...extra,
});

describe('AC-01: day cells and bars over two weeks', () => {
  const allocation = work('week', 20, MON, WED2);
  const annualLeave = leave(THU2, THU2);
  const schedule = { terms: terms(), allocations: [allocation, annualLeave] };
  const holidays: Holidays = new Set([MON2]);
  const view = dayRow(schedule, holidays, MON, SUN2);

  it('shows allocated against daily capacity, away on leave, holiday and weekend non-working', () => {
    expect(shape(view.days)).toEqual([
      row(MON, 8, 4, 'partly-booked'),
      row(TUE, 8, 4, 'partly-booked'),
      row(WED, 8, 4, 'partly-booked'),
      row(THU, 8, 4, 'partly-booked'),
      row(FRI, 8, 4, 'partly-booked'),
      row(SAT, 0, 0, 'non-working'),
      row(SUN, 0, 0, 'non-working'),
      row(MON2, 0, 0, 'non-working'), // public holiday
      row(TUE2, 8, 4, 'partly-booked'),
      row(WED2, 8, 4, 'partly-booked'),
      row(THU2, 8, 8, 'partly-booked', { away: true }),
      row(FRI2, 8, 0, 'free'),
      row(SAT2, 0, 0, 'non-working'),
      row(SUN2, 0, 0, 'non-working'),
    ]);
  });

  it('draws the allocation as one bar across the covered days and the leave as its own bar', () => {
    expect(view.bars).toEqual([
      { allocation, from: MON, to: WED2, away: false },
      { allocation: annualLeave, from: THU2, to: THU2, away: true },
    ]);
  });

  it('marks a leave day that also carries work as away with its hours and overbooked', () => {
    const cells = dayCells(
      { terms: terms(), allocations: [work('day', 4, THU2, THU2), leave(THU2, THU2)] },
      NO_HOLIDAYS,
      THU2,
      THU2,
    );
    expect(shape(cells)).toEqual([
      row(THU2, 8, 12, 'overbooked', { away: true, overbooked: true }),
    ]);
  });

  it('keeps figures exact: a 37.5 h week over five days is 7.5 h a day', () => {
    const cells = dayCells(
      {
        terms: terms({ contractMinutes: 37 * 60 + 30 }),
        allocations: [work('week', 10, MON, FRI)],
      },
      NO_HOLIDAYS,
      MON,
      MON,
    );
    expect(cells[0]?.capacity).toEqual(Option.some(h(7.5)));
    expect(cells[0]?.allocated).toBe(h(2));
  });
});

describe('AC-07: 8, 8, 16, 8, 0 over a 40-hour week', () => {
  const cells = dayCells(
    { terms: terms(), allocations: [work('day', 8, MON, THU), work('day', 8, WED, WED)] },
    NO_HOLIDAYS,
    MON,
    FRI,
  );

  it('overbooks Wednesday only, on exact ticks', () => {
    expect(shape(cells)).toEqual([
      row(MON, 8, 8, 'partly-booked'),
      row(TUE, 8, 8, 'partly-booked'),
      row(WED, 8, 16, 'overbooked', { overbooked: true }),
      row(THU, 8, 8, 'partly-booked'),
      row(FRI, 8, 0, 'free'),
    ]);
  });
});

describe('AC-06: an incomplete record has unknown daily capacity', () => {
  it('is incomplete-record and never overbooked', () => {
    const cells = dayCells(
      { terms: terms({ contractMinutes: null }), allocations: [work('day', 10, MON, MON)] },
      NO_HOLIDAYS,
      MON,
      MON,
    );
    expect(shape(cells)).toEqual([row(MON, null, 10, 'incomplete-record')]);
  });
});

describe('AC-05 input: employment ends mid-window (Wednesday of next week)', () => {
  const allocation = work('week', 20, MON, SUN2);
  const schedule = { terms: terms({ employmentEnd: WED2 }), allocations: [allocation] };
  const maySee: Viewer = { permissions: new Set([EDIT_ALLOCATIONS]), ownEmployeeId: null };
  const mayNotSee: Viewer = { permissions: new Set(), ownEmployeeId: null };

  it('gives a viewer who may not see the end zero capacity, nothing allocated and no mark after it', () => {
    const view = dayRow(schedule, NO_HOLIDAYS, MON2, SUN2, employmentEndView(mayNotSee, WED2));
    expect(shape(view.days)).toEqual([
      row(MON2, 8, 4, 'partly-booked'),
      row(TUE2, 8, 4, 'partly-booked'),
      row(WED2, 8, 4, 'partly-booked'),
      row(THU2, 0, 0, 'non-working'),
      row(FRI2, 0, 0, 'non-working'),
      row(SAT2, 0, 0, 'non-working'),
      row(SUN2, 0, 0, 'non-working'),
    ]);
    expect(view.days.some((day) => day.needsAttention)).toBe(false);
    expect(view.bars).toEqual([{ allocation, from: MON2, to: WED2, away: false }]);
  });

  it('shows an entitled viewer zero capacity after the end and the hours as needing attention', () => {
    const view = dayRow(schedule, NO_HOLIDAYS, WED2, FRI2, employmentEndView(maySee, WED2));
    expect(shape(view.days)).toEqual([
      row(WED2, 8, 4, 'partly-booked'),
      row(THU2, 0, 4, 'needs-attention'),
      row(FRI2, 0, 4, 'needs-attention'),
    ]);
    expect(view.bars).toEqual([{ allocation, from: WED2, to: FRI2, away: false }]);
  });

  it('draws no bar for an allocation wholly after a hidden end', () => {
    expect(
      allocationBars([work('day', 8, THU2, FRI2)], MON, SUN2, employmentEndView(mayNotSee, WED2)),
    ).toEqual([]);
  });
});

describe('bars outside the window', () => {
  it('clips to the window and leaves out allocations with no day in it', () => {
    const across = work('day', 2, '2026-11-01', '2026-12-31');
    expect(allocationBars([across, work('day', 2, '2026-12-01', '2026-12-02')], MON, SUN)).toEqual([
      { allocation: across, from: MON, to: SUN, away: false },
    ]);
  });
});

describe('working-day-lunch AC-04: a day is overbooked above its window (ADR-0001 C2)', () => {
  it('a 9-hour day against 8 of capacity reads 9/8, partly booked, not overbooked', () => {
    const cells = dayCells(
      { terms: terms(), allocations: [work('day', 9, MON, MON)] },
      NO_HOLIDAYS,
      MON,
      MON,
    );
    expect(shape(cells)).toEqual([row(MON, 8, 9, 'partly-booked')]);
    expect(cells[0]?.reserve).toBe(h(1));
  });

  it('9 h 15 against 8 of capacity is overbooked', () => {
    const cells = dayCells(
      { terms: terms(), allocations: [work('day', 9.25, MON, MON)] },
      NO_HOLIDAYS,
      MON,
      MON,
    );
    expect(shape(cells)).toEqual([row(MON, 8, 9.25, 'overbooked', { overbooked: true })]);
  });

  it('a leave day carries no reserve: one hour of work on it overbooks', () => {
    const cells = dayCells(
      { terms: terms(), allocations: [work('day', 1, TUE, TUE), leave(TUE, TUE)] },
      NO_HOLIDAYS,
      TUE,
      TUE,
    );
    expect(shape(cells)).toEqual([row(TUE, 8, 9, 'overbooked', { away: true, overbooked: true })]);
    expect(cells[0]?.reserve).toBe(h(0));
  });

  it('takes the reserve from the terms', () => {
    const cells = dayCells(
      { terms: terms({ reserveMinutes: 0 }), allocations: [work('day', 9, MON, MON)] },
      NO_HOLIDAYS,
      MON,
      MON,
    );
    expect(shape(cells)).toEqual([row(MON, 8, 9, 'overbooked', { overbooked: true })]);
  });
});
