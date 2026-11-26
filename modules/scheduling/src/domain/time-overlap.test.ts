import { describe, expect, it } from 'vitest';
import type { EmploymentTerms, Holidays } from './capacity';
import {
  overlapImpact,
  overlapOf,
  type TimedAllocation,
  type TimedSchedule,
  timeOverlapsOf,
} from './time-overlap';
import type { TimeSpan } from './working-hours';

const MON = '2026-11-16';
const TUE = '2026-11-17';
const WED = '2026-11-18';
const THU = '2026-11-19';
const FRI = '2026-11-20';
const SAT = '2026-11-21';
const SUN = '2026-11-22';
const NO_HOLIDAYS: Holidays = new Set();

const minute = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const at = (start: string, end: string): TimeSpan => ({
  startMinute: minute(start),
  endMinute: minute(end),
});

type Alloc = TimedAllocation;

const work = (id: string, startsOn: string, endsOn: string, start: string, end: string): Alloc => ({
  id,
  segments: [{ startsOn, endsOn, startsAtMinute: minute(start), endsAtMinute: minute(end) }],
});
const leave = (id: string, startsOn: string, endsOn: string): Alloc => ({
  id,
  segments: [{ startsOn, endsOn, startsAtMinute: null, endsAtMinute: null }],
});

const fullTime: EmploymentTerms = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};
const schedule = (...allocations: Alloc[]): TimedSchedule<Alloc> => ({
  terms: fullTime,
  allocations,
});

/** Overlaps as `date start–end a+b` for readable assertions. */
const show = (
  overlaps: ReadonlyArray<{
    date: string;
    startMinute: number;
    endMinute: number;
    allocations: readonly [Alloc, Alloc];
  }>,
) =>
  overlaps.map((o) => {
    const hhmm = (m: number) =>
      `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    return `${o.date} ${hhmm(o.startMinute)}–${hhmm(o.endMinute)} ${o.allocations[0].id}+${o.allocations[1].id}`;
  });

describe('overlapOf', () => {
  it.each([
    [
      'AC-25: 09:00–13:00 and 11:00–12:00',
      at('09:00', '13:00'),
      at('11:00', '12:00'),
      at('11:00', '12:00'),
    ],
    ['partly overlapping', at('09:00', '13:00'), at('12:00', '15:00'), at('12:00', '13:00')],
    ['touching (end == start) is no overlap', at('09:00', '13:00'), at('13:00', '15:00'), null],
    ['apart', at('09:00', '10:00'), at('14:00', '15:00'), null],
  ])('%s', (_, a, b, expected) => {
    expect(overlapOf(a, b)).toEqual(expected);
    expect(overlapOf(b, a)).toEqual(expected);
  });
});

describe('timeOverlapsOf', () => {
  it('AC-25: a 09:00–13:00 week and 11:00–12:00 on Tuesday overlap on Tuesday 11:00–12:00', () => {
    const week = work('a', MON, FRI, '09:00', '13:00');
    const tuesday = work('b', TUE, TUE, '11:00', '12:00');
    const overlaps = timeOverlapsOf(schedule(week, tuesday), NO_HOLIDAYS, MON, SUN);
    expect(show(overlaps)).toEqual([`${TUE} 11:00–12:00 a+b`]);
    expect(overlaps[0]?.allocations).toEqual([week, tuesday]);
  });

  it('does not count touching intervals', () => {
    const overlaps = timeOverlapsOf(
      schedule(work('a', MON, FRI, '09:00', '13:00'), work('b', MON, FRI, '13:00', '17:00')),
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(overlaps).toEqual([]);
  });

  it('names every pair when several allocations overlap on one day, in time order', () => {
    const overlaps = timeOverlapsOf(
      schedule(
        work('a', TUE, TUE, '09:00', '13:00'),
        work('b', TUE, TUE, '11:00', '12:00'),
        work('c', TUE, TUE, '08:00', '09:30'),
        work('d', TUE, TUE, '12:00', '14:00'),
      ),
      NO_HOLIDAYS,
      TUE,
      TUE,
    );
    expect(show(overlaps)).toEqual([
      `${TUE} 09:00–09:30 a+c`,
      `${TUE} 11:00–12:00 a+b`,
      `${TUE} 12:00–13:00 a+d`,
    ]);
  });

  it('counts three allocations at the same time as three pairs', () => {
    const overlaps = timeOverlapsOf(
      schedule(
        work('a', TUE, TUE, '09:00', '10:00'),
        work('b', TUE, TUE, '09:00', '10:00'),
        work('c', TUE, TUE, '09:00', '10:00'),
      ),
      NO_HOLIDAYS,
      TUE,
      TUE,
    );
    expect(show(overlaps)).toEqual([
      `${TUE} 09:00–10:00 a+b`,
      `${TUE} 09:00–10:00 a+c`,
      `${TUE} 09:00–10:00 b+c`,
    ]);
  });

  it('leaves out days outside the range', () => {
    const overlaps = timeOverlapsOf(
      schedule(work('a', MON, FRI, '09:00', '13:00'), work('b', MON, FRI, '12:00', '14:00')),
      NO_HOLIDAYS,
      WED,
      THU,
    );
    expect(show(overlaps)).toEqual([`${WED} 12:00–13:00 a+b`, `${THU} 12:00–13:00 a+b`]);
  });

  it('skips non-working days and public holidays, where nothing is booked', () => {
    const overlaps = timeOverlapsOf(
      schedule(work('a', THU, SUN, '09:00', '13:00'), work('b', THU, SUN, '12:00', '14:00')),
      new Set([FRI]),
      MON,
      SUN,
    );
    expect(show(overlaps)).toEqual([`${THU} 12:00–13:00 a+b`]);
    expect(overlaps.some((o) => o.date === SAT)).toBe(false);
  });

  it('never involves leave, even with work on the leave day (AC-22, AC-25)', () => {
    const overlaps = timeOverlapsOf(
      schedule(leave('l', MON, FRI), work('a', TUE, TUE, '09:00', '17:00')),
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(overlaps).toEqual([]);
  });

  it('uses the interval of the segment covering each day', () => {
    const changed: Alloc = {
      id: 'a',
      segments: [
        {
          startsOn: MON,
          endsOn: TUE,
          startsAtMinute: minute('09:00'),
          endsAtMinute: minute('13:00'),
        },
        {
          startsOn: WED,
          endsOn: FRI,
          startsAtMinute: minute('14:00'),
          endsAtMinute: minute('16:00'),
        },
      ],
    };
    const overlaps = timeOverlapsOf(
      schedule(changed, work('b', MON, FRI, '12:00', '15:00')),
      NO_HOLIDAYS,
      MON,
      FRI,
    );
    expect(show(overlaps)).toEqual([
      `${MON} 12:00–13:00 a+b`,
      `${TUE} 12:00–13:00 a+b`,
      `${WED} 14:00–15:00 a+b`,
      `${THU} 14:00–15:00 a+b`,
      `${FRI} 14:00–15:00 a+b`,
    ]);
  });
});

describe('overlapImpact («made worse», AC-25)', () => {
  const week = work('a', MON, FRI, '09:00', '13:00');
  const overlapsWith = (...allocations: Alloc[]) =>
    timeOverlapsOf(schedule(...allocations), NO_HOLIDAYS, MON, SUN);

  it('AC-25: a new overlap is named', () => {
    const before = overlapsWith(week);
    const after = overlapsWith(week, work('b', TUE, TUE, '11:00', '12:00'));
    expect(show(overlapImpact(before, after, MON))).toEqual([`${TUE} 11:00–12:00 a+b`]);
  });

  it('a growing overlap is named', () => {
    const before = overlapsWith(week, work('b', TUE, TUE, '11:00', '12:00'));
    const after = overlapsWith(week, work('b', TUE, TUE, '10:00', '12:00'));
    expect(show(overlapImpact(before, after, MON))).toEqual([`${TUE} 10:00–12:00 a+b`]);
  });

  it('an unchanged overlap is not named', () => {
    const both = overlapsWith(week, work('b', TUE, TUE, '11:00', '12:00'));
    expect(overlapImpact(both, both, MON)).toEqual([]);
  });

  it('an overlap moved within the day at the same length is not named', () => {
    const before = overlapsWith(week, work('b', TUE, TUE, '11:00', '12:00'));
    const after = overlapsWith(week, work('b', TUE, TUE, '12:00', '13:00'));
    expect(overlapImpact(before, after, MON)).toEqual([]);
  });

  it('AC-25: a new pair replacing an old one of the same length is named', () => {
    const a = work('a', TUE, TUE, '09:00', '10:00');
    const c = work('c', TUE, TUE, '14:00', '15:00');
    const before = overlapsWith(a, work('b', TUE, TUE, '09:00', '10:00'), c);
    const after = overlapsWith(a, work('b', TUE, TUE, '14:00', '15:00'), c);
    expect(show(overlapImpact(before, after, MON))).toEqual([`${TUE} 14:00–15:00 b+c`]);
  });

  it('a pair is the same in either order', () => {
    const b = work('b', TUE, TUE, '11:00', '12:00');
    const before = overlapsWith(week, b);
    const after = overlapsWith(b, week);
    expect(overlapImpact(before, after, MON)).toEqual([]);
  });

  it('a new pair before today is not named', () => {
    const a = work('a', MON, MON, '09:00', '10:00');
    const c = work('c', MON, MON, '14:00', '15:00');
    const before = overlapsWith(a, work('b', MON, MON, '09:00', '10:00'), c);
    const after = overlapsWith(a, work('b', MON, MON, '14:00', '15:00'), c);
    expect(overlapImpact(before, after, TUE)).toEqual([]);
  });

  it('a shrinking or removed overlap is not named', () => {
    const before = overlapsWith(week, work('b', TUE, TUE, '10:00', '12:00'));
    expect(
      overlapImpact(before, overlapsWith(week, work('b', TUE, TUE, '11:00', '12:00')), MON),
    ).toEqual([]);
    expect(overlapImpact(before, overlapsWith(week), MON)).toEqual([]);
  });

  it('extending an overlapping allocation onto new days names only the new days', () => {
    const before = overlapsWith(week, work('b', TUE, TUE, '11:00', '12:00'));
    const after = overlapsWith(week, work('b', TUE, THU, '11:00', '12:00'));
    expect(show(overlapImpact(before, after, MON))).toEqual([
      `${WED} 11:00–12:00 a+b`,
      `${THU} 11:00–12:00 a+b`,
    ]);
  });

  it('a third allocation at an already double-booked time makes the day worse, naming all its overlaps', () => {
    const b = work('b', TUE, TUE, '11:00', '12:00');
    const before = overlapsWith(week, b);
    const after = overlapsWith(week, b, work('c', TUE, TUE, '11:00', '12:00'));
    expect(show(overlapImpact(before, after, MON))).toEqual([
      `${TUE} 11:00–12:00 a+b`,
      `${TUE} 11:00–12:00 a+c`,
      `${TUE} 11:00–12:00 b+c`,
    ]);
  });

  it('only days from today on count (AC-09b)', () => {
    const before = overlapsWith(week);
    const after = overlapsWith(week, work('b', MON, FRI, '11:00', '12:00'));
    expect(show(overlapImpact(before, after, WED))).toEqual([
      `${WED} 11:00–12:00 a+b`,
      `${THU} 11:00–12:00 a+b`,
      `${FRI} 11:00–12:00 a+b`,
    ]);
  });

  it('AC-26: an allocation outside working hours that overlaps nothing is not named', () => {
    const before = overlapsWith(week);
    const after = overlapsWith(week, work('b', TUE, TUE, '17:00', '19:00'));
    expect(overlapImpact(before, after, MON)).toEqual([]);
  });

  it('leave added over work is never an overlap (AC-25)', () => {
    const before = overlapsWith(week);
    const after = overlapsWith(week, leave('l', TUE, TUE));
    expect(overlapImpact(before, after, MON)).toEqual([]);
  });
});
