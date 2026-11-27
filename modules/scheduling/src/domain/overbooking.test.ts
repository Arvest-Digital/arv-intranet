import { describe, expect, it } from 'vitest';
import type { BookedSegment, EmploymentTerms, Holidays } from './capacity';
import {
  allocationImpact,
  changeImpact,
  overbookedWeeks,
  overbookingOf,
  workOnLeaveDays,
} from './overbooking';
import { hoursToTicks, minutesToTicks } from './ticks';
import { weeklyFigures } from './weekly-figures';

const MON = '2026-11-16';
const TUE = '2026-11-17';
const WED = '2026-11-18';
const THU = '2026-11-19';
const FRI = '2026-11-20';
const SUN = '2026-11-22';
const MON2 = '2026-11-23';
const SUN2 = '2026-11-29';

const NO_HOLIDAYS: Holidays = new Set();
const h = hoursToTicks;

type Alloc = { readonly id: string; readonly segments: ReadonlyArray<BookedSegment> };

const fullTime: EmploymentTerms = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};
// AC-10: 32 hours of capacity a week, 8 hours a day Monday to Thursday.
const thirtyTwo: EmploymentTerms = {
  ...fullTime,
  contractMinutes: 32 * 60,
  workingDays: [1, 2, 3, 4],
};

const work = (
  id: string,
  period: 'day' | 'week',
  hours: number,
  startsOn: string,
  endsOn: string,
): Alloc => ({
  id,
  segments: [
    {
      startsOn,
      endsOn,
      startsAtMinute: 540,
      endsAtMinute: 540 + (period === 'week' ? (hours * 60) / 5 : hours * 60),
    },
  ],
});
const leave = (id: string, startsOn: string, endsOn: string): Alloc => ({
  id,
  segments: [{ startsOn, endsOn, startsAtMinute: null, endsAtMinute: null }],
});

describe('weekly-only rule', () => {
  it('judges week totals alone and names no day', () => {
    const twentyHours = work('w', 'week', 20, MON, SUN);
    const impact = allocationImpact(
      { terms: fullTime, allocations: [twentyHours] },
      leave('l', THU, FRI),
      NO_HOLIDAYS,
      MON,
      'weekly-only',
    );
    expect(impact.overbookedDays).toEqual([]);
    expect(impact.overbookedWeeks).toEqual([]);
    expect(impact.workOnLeaveDays).toEqual([{ allocation: twentyHours, days: [THU, FRI] }]);
  });
});

describe('AC-10: overbooking warning', () => {
  it('32 h capacity, 24 h allocated, a 16 h allocation → 8 h over in that week only', () => {
    const existing = work('a', 'day', 6, MON, SUN);
    const proposed = work('new', 'day', 4, MON, SUN2);
    const impact = allocationImpact(
      { terms: thirtyTwo, allocations: [existing] },
      proposed,
      NO_HOLIDAYS,
      MON,
    );
    // Per day (AC-07): 6 h + 4 h = 10 h on each of Monday to Thursday, 2 h over each day.
    expect(impact.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacity: h(32),
        allocated: h(40),
        over: h(8),
        overbookedDays: [MON, TUE, WED, THU],
        // The availability chart's split: 24 h existing + 16 h of this allocation (design V3).
        change: h(16),
      },
    ]);
    expect(impact.overbookedDays).toEqual(
      [MON, TUE, WED, THU].map((date) => ({
        date,
        capacity: h(8),
        allocated: h(10),
        over: h(2),
      })),
    );
    expect(impact.workOnLeaveDays).toEqual([]);
  });

  it('judges an allocation starting mid-week on its whole week', () => {
    const existing = work('a', 'day', 8, MON, SUN);
    const proposed = work('new', 'day', 2, WED, THU);
    const impact = allocationImpact(
      { terms: thirtyTwo, allocations: [existing] },
      proposed,
      NO_HOLIDAYS,
      MON,
    );
    expect(impact.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacity: h(32),
        allocated: h(36),
        over: h(4),
        overbookedDays: [WED, THU],
        change: h(4),
      },
    ]);
    expect(impact.overbookedDays.map((d) => [d.date, d.over])).toEqual([
      [WED, h(2)],
      [THU, h(2)],
    ]);
  });

  it('does not warn about weeks before today (AC-09b) or when it fits', () => {
    const existing = work('a', 'week', 24, MON, SUN);
    const proposed: Alloc = {
      id: 'x',
      segments: [
        { startsOn: MON, endsOn: SUN, startsAtMinute: 540, endsAtMinute: 540 + (16 * 60) / 5 },
        { startsOn: MON2, endsOn: SUN2, startsAtMinute: 540, endsAtMinute: 540 + (8 * 60) / 5 },
      ],
    };
    const impact = allocationImpact(
      { terms: thirtyTwo, allocations: [existing] },
      proposed,
      NO_HOLIDAYS,
      MON2,
    );
    expect(impact.overbookedWeeks).toEqual([]);
  });

  it('cannot overbook an incomplete record (AC-06)', () => {
    const incomplete = { ...fullTime, contractMinutes: null };
    const impact = allocationImpact(
      { terms: incomplete, allocations: [work('a', 'week', 40, MON, SUN)] },
      work('new', 'week', 40, MON, SUN),
      NO_HOLIDAYS,
      MON,
    );
    expect(impact.overbookedWeeks).toEqual([]);
  });

  it('lists only overbooked weeks, never weeks needing attention (AC-21b)', () => {
    const weeks = weeklyFigures(
      {
        terms: { ...fullTime, employmentEnd: WED },
        allocations: [work('a', 'week', 48, MON, SUN2)],
      },
      NO_HOLIDAYS,
      MON,
      SUN2,
    );
    expect(overbookedWeeks(weeks)).toEqual([]);
  });
});

describe('AC-15: work on leave days', () => {
  const twentyHours = work('w', 'week', 20, MON, SUN2);

  it('names the work on the leave days even when the week total stays within capacity', () => {
    const impact = allocationImpact(
      { terms: fullTime, allocations: [twentyHours] },
      leave('l', THU, FRI),
      NO_HOLIDAYS,
      MON,
    );
    // 20 h work + 2 leave days × 8 h = 36 h ≤ 40 h, but Thursday and Friday each carry 4 h work
    // plus an 8 h leave day: 4 h over per day, so the week is overbooked (PRD AC-07 amends AC-15).
    expect(impact.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacity: h(40),
        allocated: h(36),
        over: h(0),
        overbookedDays: [THU, FRI],
        change: h(16),
      },
    ]);
    expect(impact.overbookedDays.map((d) => [d.date, d.allocated, d.over])).toEqual([
      [THU, h(12), h(4)],
      [FRI, h(12), h(4)],
    ]);
    expect(impact.workOnLeaveDays).toEqual([{ allocation: twentyHours, days: [THU, FRI] }]);
  });

  it('a leave day takes the full daily share, so a full week of work overbooks', () => {
    const impact = allocationImpact(
      { terms: fullTime, allocations: [work('w', 'week', 40, MON, SUN)] },
      leave('l', THU, FRI),
      NO_HOLIDAYS,
      MON,
    );
    expect(impact.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacity: h(40),
        allocated: h(56),
        over: h(16),
        overbookedDays: [THU, FRI],
        change: h(16),
      },
    ]);
    expect(impact.workOnLeaveDays.map((c) => [c.allocation.id, c.days])).toEqual([
      ['w', [THU, FRI]],
    ]);
  });

  it('does not count a public holiday inside the leave as a conflict', () => {
    const impact = allocationImpact(
      { terms: fullTime, allocations: [twentyHours] },
      leave('l', THU, FRI),
      new Set([FRI]),
      MON,
    );
    expect(impact.workOnLeaveDays).toEqual([{ allocation: twentyHours, days: [THU] }]);
  });

  it('names a new work allocation that falls on existing leave', () => {
    const impact = allocationImpact(
      { terms: fullTime, allocations: [leave('l', THU, FRI), work('other', 'week', 8, MON, SUN)] },
      twentyHours,
      NO_HOLIDAYS,
      MON,
    );
    expect(impact.workOnLeaveDays).toEqual([{ allocation: twentyHours, days: [THU, FRI] }]);
  });

  it('ignores work outside the range and leave-only overlaps', () => {
    expect(
      workOnLeaveDays(
        [work('w', 'day', 4, MON, WED), leave('l2', THU, FRI)],
        [leave('l', THU, FRI)],
        fullTime,
        NO_HOLIDAYS,
        MON,
        SUN,
      ),
    ).toEqual([]);
  });
});

describe('schedule-daily-view AC-06: a day over its daily capacity is overbooked', () => {
  // 8 h of daily capacity Monday to Friday, 8 h per day booked Monday to Wednesday.
  const monToWed = work('a', 'day', 8, MON, WED);

  it('adding 8 h/day on Wednesday and Thursday → Wednesday 8 h over, week 40/40 named on Wednesday', () => {
    const impact = allocationImpact(
      { terms: fullTime, allocations: [monToWed] },
      work('new', 'day', 8, WED, THU),
      NO_HOLIDAYS,
      MON,
    );
    expect(impact.overbookedDays).toEqual([
      { date: WED, capacity: h(8), allocated: h(16), over: h(8) },
    ]);
    // A week's own hours over are named only when its total exceeds its capacity.
    expect(impact.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacity: h(40),
        allocated: h(40),
        over: h(0),
        overbookedDays: [WED],
        change: h(16),
      },
    ]);
    expect(impact.workOnLeaveDays).toEqual([]);
  });

  it('the same rule reads a saved schedule: Wednesday over, week overbooked at 40/40', () => {
    const judged = overbookingOf(
      { terms: fullTime, allocations: [monToWed, work('b', 'day', 8, WED, THU)] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays.map((d) => [d.date, d.over])).toEqual([[WED, h(8)]]);
    expect(judged.overbookedWeeks).toEqual([
      { weekStart: MON, capacity: h(40), allocated: h(40), over: h(0), overbookedDays: [WED] },
    ]);
  });

  it('judges exact ticks: a sliver over a day is overbooked, a day exactly full is not', () => {
    const sliver: Alloc = {
      id: 's',
      segments: [{ startsOn: THU, endsOn: THU, startsAtMinute: 540, endsAtMinute: 540 + 1 }],
    };
    const judged = overbookingOf(
      { terms: fullTime, allocations: [work('a', 'day', 8, MON, FRI), sliver] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays).toEqual([
      { date: THU, capacity: h(8), allocated: minutesToTicks(8 * 60 + 1), over: minutesToTicks(1) },
    ]);
    expect(judged.overbookedWeeks.map((w) => [w.over, w.overbookedDays])).toEqual([
      [minutesToTicks(1), [THU]],
    ]);
  });

  it('an incomplete record has no overbooked days (capacity unknown)', () => {
    const judged = overbookingOf(
      {
        terms: { ...fullTime, contractMinutes: null },
        allocations: [monToWed, work('b', 'day', 8, WED, THU)],
      },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged).toEqual({ overbookedDays: [], overbookedWeeks: [] });
  });

  it('a week needing attention is not overbooked, nor are its days past the employment end', () => {
    const judged = overbookingOf(
      {
        terms: { ...fullTime, employmentEnd: WED },
        allocations: [work('a', 'day', 16, MON, FRI)],
      },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    // Monday to Wednesday are within employment and over; Thursday and Friday need attention.
    expect(judged.overbookedDays.map((d) => d.date)).toEqual([MON, TUE, WED]);
    expect(judged.overbookedWeeks).toEqual([]);
  });
});

describe('schedule-daily-view AC-08: only what a change makes worse is named', () => {
  // Wednesday already 8 h over: 8 h/day Monday to Wednesday plus 8 h on Wednesday (32/40).
  const monToWed = work('a', 'day', 8, MON, WED);
  const onWed = work('b', 'day', 8, WED, WED);
  const schedule = { terms: fullTime, allocations: [monToWed] };
  const none = { overbookedDays: [], overbookedWeeks: [], workOnLeaveDays: [], timeOverlaps: [] };

  it('shortening the allocation off Wednesday asks for nothing', () => {
    const current = work('b', 'day', 8, WED, THU);
    const proposed = work('b', 'day', 8, THU, THU);
    expect(changeImpact(schedule, current, proposed, NO_HOLIDAYS, MON)).toEqual(none);
  });

  it('moving the allocation off Wednesday asks for nothing', () => {
    const current = work('b', 'day', 8, WED, THU);
    const proposed = work('b', 'day', 8, THU, FRI);
    expect(changeImpact(schedule, current, proposed, NO_HOLIDAYS, MON)).toEqual(none);
  });

  it('adding 2 h on Friday, within Friday’s 8 h, asks for nothing', () => {
    expect(
      allocationImpact(
        { terms: fullTime, allocations: [monToWed, onWed] },
        work('new', 'day', 2, FRI, FRI),
        NO_HOLIDAYS,
        MON,
      ),
    ).toEqual(none);
  });

  it('growing Wednesday’s hours over names Wednesday only (week gains no day, no hours over)', () => {
    const impact = changeImpact(schedule, onWed, work('b', 'day', 10, WED, WED), NO_HOLIDAYS, MON);
    expect(impact.overbookedDays).toEqual([
      { date: WED, capacity: h(8), allocated: h(18), over: h(10) },
    ]);
    expect(impact.overbookedWeeks).toEqual([]);
  });

  it('a newly overbooked day makes its week worse, naming all its overbooked days', () => {
    const impact = allocationImpact(
      { terms: fullTime, allocations: [monToWed, onWed] },
      work('new', 'day', 10, FRI, FRI),
      NO_HOLIDAYS,
      MON,
    );
    expect(impact.overbookedDays.map((d) => [d.date, d.over])).toEqual([[FRI, h(2)]]);
    expect(impact.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacity: h(40),
        allocated: h(42),
        over: h(2),
        overbookedDays: [WED, FRI],
        change: h(10),
      },
    ]);
  });

  it('growing a week’s own hours over makes it worse though no day is new', () => {
    // Monday to Friday full plus 8 h on Wednesday (48/40); Wednesday grows to +10 h → 50/40.
    const impact = changeImpact(
      { terms: fullTime, allocations: [work('a', 'day', 8, MON, FRI)] },
      work('b', 'day', 8, WED, WED),
      work('b', 'day', 10, WED, WED),
      NO_HOLIDAYS,
      MON,
    );
    expect(impact.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacity: h(40),
        allocated: h(50),
        over: h(10),
        overbookedDays: [WED],
        // Only the changed allocation's new hours are «this change»; the rest is existing.
        change: h(10),
      },
    ]);
    expect(impact.overbookedDays.map((d) => [d.date, d.over])).toEqual([[WED, h(10)]]);
  });

  it('does not name days before today (AC-09b)', () => {
    // Today is Thursday; the proposal also has hours on the past Wednesday.
    const impact = allocationImpact(
      { terms: fullTime, allocations: [monToWed] },
      work('new', 'day', 8, WED, THU),
      NO_HOLIDAYS,
      THU,
    );
    expect(impact.overbookedDays).toEqual([]);
    expect(impact.overbookedWeeks).toEqual([]);
  });
});

describe('schedule-daily-view AC-25: time overlaps in the impact', () => {
  const at = (id: string, startsOn: string, endsOn: string, from: number, to: number): Alloc => ({
    id,
    segments: [{ startsOn, endsOn, startsAtMinute: from * 60, endsAtMinute: to * 60 }],
  });
  // 09:00–13:00 every working day of the week: 4 h a day, well within capacity.
  const mornings = at('a', MON, FRI, 9, 13);
  const schedule = { terms: fullTime, allocations: [mornings] };

  it('names the overlap of a new allocation with both sides, the new one second', () => {
    const added = at('new', TUE, TUE, 11, 12);
    const impact = allocationImpact(schedule, added, NO_HOLIDAYS, MON);
    expect(impact.overbookedDays).toEqual([]);
    expect(impact.overbookedWeeks).toEqual([]);
    expect(impact.timeOverlaps).toEqual([
      { date: TUE, startMinute: 660, endMinute: 720, allocations: [mornings, added] },
    ]);
  });

  it('names nothing for intervals that only touch or lie apart (AC-26 17:00–19:00)', () => {
    const touching = allocationImpact(schedule, at('new', TUE, TUE, 13, 15), NO_HOLIDAYS, MON);
    expect(touching.timeOverlaps).toEqual([]);
    const evening = allocationImpact(schedule, at('new', TUE, TUE, 17, 19), NO_HOLIDAYS, MON);
    expect(evening.timeOverlaps).toEqual([]);
  });

  it('leave takes no part: booking leave over work names no overlap', () => {
    const impact = allocationImpact(schedule, leave('l', TUE, TUE), NO_HOLIDAYS, MON);
    expect(impact.timeOverlaps).toEqual([]);
    expect(impact.workOnLeaveDays).toHaveLength(1);
  });

  it('work on a leave day names no overlap with the leave', () => {
    const impact = allocationImpact(
      { terms: fullTime, allocations: [leave('l', TUE, TUE)] },
      at('new', TUE, TUE, 9, 13),
      NO_HOLIDAYS,
      MON,
    );
    expect(impact.timeOverlaps).toEqual([]);
  });

  it('extending an overlapping allocation onto new days names only the new days', () => {
    const current = at('b', TUE, TUE, 11, 12);
    const proposed = at('b', TUE, THU, 11, 12);
    const impact = changeImpact(schedule, current, proposed, NO_HOLIDAYS, MON);
    expect(impact.timeOverlaps.map((o) => o.date)).toEqual([WED, THU]);
    expect(impact.timeOverlaps[0]?.allocations).toEqual([mornings, proposed]);
  });

  it('lengthening the overlap on a day names that day; shrinking it names nothing', () => {
    const current = at('b', TUE, TUE, 11, 12);
    const longer = at('b', TUE, TUE, 10, 12);
    expect(changeImpact(schedule, current, longer, NO_HOLIDAYS, MON).timeOverlaps).toEqual([
      { date: TUE, startMinute: 600, endMinute: 720, allocations: [mornings, longer] },
    ]);
    const shorter = at('b', TUE, TUE, 12, 13);
    expect(changeImpact(schedule, current, shorter, NO_HOLIDAYS, MON).timeOverlaps).toEqual([]);
  });

  it('does not name overlaps before today (AC-09b)', () => {
    const impact = allocationImpact(schedule, at('new', MON, WED, 11, 12), NO_HOLIDAYS, WED);
    expect(impact.timeOverlaps.map((o) => o.date)).toEqual([WED]);
  });
});
