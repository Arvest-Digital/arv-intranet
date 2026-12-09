import { EmployeeId, ProjectId } from '@arv/kernel';
import { Either, Option } from 'effect';
import { describe, expect, it } from 'vitest';
import {
  Allocation,
  AllocationId,
  addDays,
  type BookingContext,
  bookLeave,
  changeFromToday,
  createAllocation,
  createWorkAllocation,
  type NewAllocationTerms,
  removeFromToday,
  Segment,
  trimAt,
} from './allocation';
import { AllocationRulesBroken, AllocationVersionConflict, ProjectClosed } from './errors';

const projectId = ProjectId.make('01933b8e-0000-7000-8000-000000000501');
const employeeId = EmployeeId.make('01933b8e-0000-7000-8000-000000000301');
const allocationId = AllocationId.make('01933b8e-0000-7000-8000-000000000601');

const H = 60; // minutes per hour
const today = '2026-10-28';

const ctx: BookingContext = {
  today,
  employment: { startsOn: '2025-01-01', endsOn: null },
  projectCloseDate: null,
};

/** A daily interval from 09:00; `hours` per week before stage 3 is its share of five working days. */
const daily = (hoursPerWeek: number) => ({
  startsAtMinute: 9 * H,
  endsAtMinute: 9 * H + (hoursPerWeek * H) / 5,
});

const seg = (startsOn: string, endsOn: string, hoursPerWeek: number) =>
  new Segment({ startsOn, endsOn, ...daily(hoursPerWeek) });

const allocation = (segments: readonly [Segment, ...Segment[]], version = 1) =>
  new Allocation({ id: allocationId, employeeId, projectId, version, segments });

/** AC-09b: 1 October–30 November at 20 hours per week. */
const octToNov = allocation([seg('2026-10-01', '2026-11-30', 20)]);

const weekly = (startsOn: string, endsOn: string, hoursPerWeek: number) => ({
  startsOn,
  endsOn,
  ...daily(hoursPerWeek),
});

const timed = (startsAtMinute: number, endsAtMinute: number, startsOn = today, endsOn = today) => ({
  startsOn,
  endsOn,
  startsAtMinute,
  endsAtMinute,
});

const rulesOf = <A>(result: Either.Either<A, unknown>) => {
  if (Either.isRight(result)) return [];
  const error = result.left;
  return error instanceof AllocationRulesBroken
    ? [...error.rules]
    : [(error as { _tag: string })._tag];
};

describe('Segment', () => {
  it.each([
    ['only a start', 540, null],
    ['only an end', null, 780],
  ])('refuses %s: the interval is both minutes or none (leave)', (_name, start, end) => {
    expect(
      () =>
        new Segment({
          startsOn: '2026-12-01',
          endsOn: '2026-12-04',
          startsAtMinute: start,
          endsAtMinute: end,
        }),
    ).toThrow(/both null \(leave\) or both set/);
  });

  it('takes a daily interval, or none for leave', () => {
    const at = { startsOn: '2026-12-01', endsOn: '2026-12-04' };
    expect(new Segment({ ...at, startsAtMinute: 540, endsAtMinute: 780 }).endsAtMinute).toBe(780);
    expect(new Segment({ ...at, startsAtMinute: null, endsAtMinute: null }).startsAtMinute).toBe(
      null,
    );
  });
});

describe('addDays', () => {
  it.each([
    ['2026-10-28', -1, '2026-10-27'],
    ['2026-11-01', -1, '2026-10-31'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2028-02-28', 1, '2028-02-29'],
  ])('%s %+d → %s', (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected);
  });
});

describe('createAllocation', () => {
  it('creates one segment and a «created» history entry (AC-07)', () => {
    const result = Either.getOrThrow(
      createAllocation(projectId, weekly('2026-11-02', '2026-11-27', 20), ctx),
    );
    expect(result.segments).toEqual([seg('2026-11-02', '2026-11-27', 20)]);
    expect(result.history.changeKind).toBe('created');
    expect(result.history.effectiveFrom).toBeNull();
    expect(result.history.before).toBeNull();
    expect(result.history.after).toEqual(result.segments);
  });

  it('accepts a full-day (leave) segment with no interval (AC-15)', () => {
    const result = createAllocation(
      projectId,
      { startsOn: today, endsOn: '2026-11-03', startsAtMinute: null, endsAtMinute: null },
      ctx,
    );
    expect(Either.getOrThrow(result).segments[0]?.startsAtMinute).toBeNull();
  });

  // AC-09, schedule-daily-view AC-24: every input rule, one row each.
  it.each<[string, NewAllocationTerms, string[]]>([
    ['end before start', weekly('2026-11-10', '2026-11-09', 20), ['end_before_start']],
    ['an empty interval', timed(10 * H, 10 * H), ['interval_end_not_after_start']],
    ['an interval ending before it starts', timed(13 * H, 9 * H), ['interval_end_not_after_start']],
    ['a start off the quarter hour', timed(9 * H + 10, 13 * H), ['interval_off_quarter_hour']],
    ['an end off the quarter hour', timed(9 * H, 13 * H + 5), ['interval_off_quarter_hour']],
    ['an end past 24:00', timed(23 * H, 24 * H + 15), ['hours_over_24_per_day']],
    ['a start before 00:00', timed(-15, 2 * H), ['hours_over_24_per_day']],
    [
      'starts before today (AC-09b)',
      weekly('2026-10-27', '2026-11-30', 20),
      ['starts_before_today'],
    ],
    [
      'several rules at once',
      timed(13 * H, 9 * H + 10, '2026-11-10', '2026-11-09'),
      ['end_before_start', 'interval_off_quarter_hour', 'interval_end_not_after_start'],
    ],
  ])('refuses %s', (_name, terms, rules) => {
    expect(rulesOf(createAllocation(projectId, terms, ctx))).toEqual(rules);
  });

  it.each<[string, NewAllocationTerms]>([
    ['a quarter hour', timed(9 * H, 9 * H + 15)],
    ['the whole day, 00:00–24:00', timed(0, 24 * H)],
    ['an interval ending at 24:00', timed(23 * H, 24 * H)],
    ['a one-day allocation starting today', weekly(today, today, 10)],
  ])('accepts %s (AC-09, AC-24 limits)', (_name, terms) => {
    expect(Either.isRight(createAllocation(projectId, terms, ctx))).toBe(true);
  });

  describe('employment period (AC-13)', () => {
    const endsOn15th = { ...ctx, employment: { startsOn: '2025-01-01', endsOn: '2026-11-15' } };

    it('refuses a range past the 15th and names the 15th as the last bookable date', () => {
      const result = createAllocation(projectId, weekly(today, '2026-11-30', 20), endsOn15th);
      expect(result).toEqual(
        Either.left(
          new AllocationRulesBroken({
            rules: ['outside_employment_period'],
            lastBookableDate: '2026-11-15',
          }),
        ),
      );
    });

    it('accepts a range ending on the 15th', () => {
      const result = createAllocation(projectId, weekly(today, '2026-11-15', 20), endsOn15th);
      expect(Either.isRight(result)).toBe(true);
    });

    it('refuses a range before the employment start', () => {
      const joiner = { ...ctx, employment: { startsOn: '2026-11-02', endsOn: null } };
      const result = createAllocation(projectId, weekly(today, '2026-11-30', 20), joiner);
      expect(result).toEqual(
        Either.left(
          new AllocationRulesBroken({
            rules: ['outside_employment_period'],
            lastBookableDate: null,
          }),
        ),
      );
    });
  });

  describe('project close date (AC-11, AC-25)', () => {
    it('refuses a closed project (close date passed)', () => {
      const closed = { ...ctx, projectCloseDate: '2026-10-27' };
      expect(createAllocation(projectId, weekly(today, '2026-11-30', 20), closed)).toEqual(
        Either.left(new ProjectClosed({ projectId, closeDate: '2026-10-27' })),
      );
    });

    it('keeps the project open on its close date, but not past it', () => {
      const closingToday = { ...ctx, projectCloseDate: today };
      expect(
        Either.isRight(createAllocation(projectId, weekly(today, today, 10), closingToday)),
      ).toBe(true);
      expect(createAllocation(projectId, weekly(today, '2026-10-29', 10), closingToday)).toEqual(
        Either.left(
          new AllocationRulesBroken({
            rules: ['past_project_close_date'],
            lastBookableDate: today,
          }),
        ),
      );
    });

    it('names the earlier of the employment end and the close date', () => {
      const both = {
        ...ctx,
        employment: { startsOn: null, endsOn: '2026-11-15' },
        projectCloseDate: '2026-11-10',
      };
      const result = createAllocation(projectId, weekly(today, '2026-11-30', 20), both);
      expect(result).toEqual(
        Either.left(
          new AllocationRulesBroken({
            rules: ['outside_employment_period', 'past_project_close_date'],
            lastBookableDate: '2026-11-10',
          }),
        ),
      );
    });
  });
});

describe('createWorkAllocation (schedule-daily-view AC-23, AC-24)', () => {
  const terms = timed(9 * H, 13 * H, '2026-11-09', '2026-11-13');

  it('creates a work allocation with its daily interval on a work project', () => {
    const update = Either.getOrThrow(createWorkAllocation(projectId, false, terms, ctx));
    expect(update.segments).toEqual([new Segment(terms)]);
  });

  it('refuses a daily interval on a leave-type project: leave takes no time (interval_on_leave)', () => {
    expect(rulesOf(createWorkAllocation(projectId, true, terms, ctx))).toEqual([
      'interval_on_leave',
    ]);
  });

  it('lists interval_on_leave with the other broken rules', () => {
    const broken = timed(13 * H, 9 * H, '2026-10-27', '2026-11-13');
    expect(rulesOf(createWorkAllocation(projectId, true, broken, ctx))).toEqual([
      'starts_before_today',
      'interval_end_not_after_start',
      'interval_on_leave',
    ]);
  });

  it('keeps a closed project ProjectClosed (AC-11)', () => {
    const closed = { ...ctx, projectCloseDate: '2026-10-27' };
    expect(rulesOf(createWorkAllocation(projectId, true, terms, closed))).toEqual([
      'ProjectClosed',
    ]);
  });
});

describe('bookLeave (AC-15)', () => {
  const period = { startsOn: '2026-11-09', endsOn: '2026-11-13' };

  it('books one full-day segment with a created entry', () => {
    const update = Either.getOrThrow(bookLeave(projectId, true, period, ctx));
    const leave = new Segment({ ...period, startsAtMinute: null, endsAtMinute: null });
    expect(update.segments).toEqual([leave]);
    expect(update.history).toMatchObject({ changeKind: 'created', before: null, after: [leave] });
  });

  it('refuses a project that is not of the leave type', () => {
    const result = bookLeave(projectId, false, period, ctx);
    expect(Either.getLeft(result)).toEqual(
      Option.some(
        new AllocationRulesBroken({ rules: ['not_a_leave_project'], lastBookableDate: null }),
      ),
    );
  });

  it('lists the leave-type rule with the other broken rules', () => {
    const result = bookLeave(
      projectId,
      false,
      { startsOn: '2026-10-27', endsOn: '2026-10-26' },
      ctx,
    );
    expect(
      Either.getLeft(result).pipe(Option.map((e) => (e as AllocationRulesBroken).rules)),
    ).toEqual(Option.some(['not_a_leave_project', 'starts_before_today', 'end_before_start']));
  });
});

describe('changeFromToday (AC-09b)', () => {
  it('keeps 1–27 October at 20 h and applies 10 h from today', () => {
    const result = Either.getOrThrow(changeFromToday(octToNov, 1, { time: daily(10) }, ctx));
    expect(result.segments).toEqual([
      seg('2026-10-01', '2026-10-27', 20),
      seg('2026-10-28', '2026-11-30', 10),
    ]);
    expect(result.history).toMatchObject({
      changeKind: 'changed',
      effectiveFrom: today,
      before: octToNov.segments,
      after: result.segments,
    });
  });

  it('applies a new interval from today on a started allocation, the past keeping its own (AC-23)', () => {
    const afternoons = { startsAtMinute: 14 * H, endsAtMinute: 16 * H };
    const result = Either.getOrThrow(changeFromToday(octToNov, 1, { time: afternoons }, ctx));
    expect(result.segments).toEqual([
      seg('2026-10-01', '2026-10-27', 20),
      new Segment({ startsOn: today, endsOn: '2026-11-30', ...afternoons }),
    ]);
  });

  it.each([
    [
      'an end not after the start',
      { startsAtMinute: 13 * H, endsAtMinute: 13 * H },
      'interval_end_not_after_start',
    ],
    [
      'a time off the quarter hour',
      { startsAtMinute: 9 * H + 5, endsAtMinute: 13 * H },
      'interval_off_quarter_hour',
    ],
  ])('refuses %s (AC-24)', (_name, time, rule) => {
    expect(rulesOf(changeFromToday(octToNov, 1, { time }, ctx))).toEqual([rule]);
  });

  describe('leave (no time of day)', () => {
    const leave = allocation([
      new Segment({
        startsOn: '2026-11-09',
        endsOn: '2026-11-13',
        startsAtMinute: null,
        endsAtMinute: null,
      }),
    ]);

    it('refuses a daily interval for leave (interval_on_leave)', () => {
      const time = { startsAtMinute: 9 * H, endsAtMinute: 13 * H };
      expect(rulesOf(changeFromToday(leave, 1, { time }, ctx))).toEqual(['interval_on_leave']);
    });

    it('changes its dates and keeps it without an interval', () => {
      const result = Either.getOrThrow(changeFromToday(leave, 1, { endsOn: '2026-11-20' }, ctx));
      expect(result.segments).toEqual([
        new Segment({
          startsOn: '2026-11-09',
          endsOn: '2026-11-20',
          startsAtMinute: null,
          endsAtMinute: null,
        }),
      ]);
    });
  });

  it('extends the current segment when only the end date changes', () => {
    const result = Either.getOrThrow(changeFromToday(octToNov, 1, { endsOn: '2026-12-18' }, ctx));
    expect(result.segments).toEqual([seg('2026-10-01', '2026-12-18', 20)]);
  });

  it('never changes segments that ended before today', () => {
    const changedBefore = allocation([
      seg('2026-10-01', '2026-10-13', 20),
      seg('2026-10-14', '2026-11-30', 30),
    ]);
    const result = Either.getOrThrow(changeFromToday(changedBefore, 1, { time: daily(10) }, ctx));
    expect(result.segments).toEqual([
      seg('2026-10-01', '2026-10-13', 20),
      seg('2026-10-14', '2026-10-27', 30),
      seg('2026-10-28', '2026-11-30', 10),
    ]);
  });

  it('replaces a segment that started today rather than leaving an empty one', () => {
    const changedToday = allocation([
      seg('2026-10-01', '2026-10-27', 20),
      seg('2026-10-28', '2026-11-30', 10),
    ]);
    const result = Either.getOrThrow(changeFromToday(changedToday, 1, { time: daily(15) }, ctx));
    expect(result.segments).toEqual([
      seg('2026-10-01', '2026-10-27', 20),
      seg('2026-10-28', '2026-11-30', 15),
    ]);
  });

  it('replaces an allocation that has not started yet and may move its start', () => {
    const future = allocation([seg('2026-11-02', '2026-11-27', 20)]);
    const result = Either.getOrThrow(
      changeFromToday(future, 1, { startsOn: today, endsOn: '2026-11-13' }, ctx),
    );
    expect(result.segments).toEqual([seg(today, '2026-11-13', 20)]);
  });

  it.each<[string, Allocation, Parameters<typeof changeFromToday>[2], string[]]>([
    [
      'a changed start date before today',
      octToNov,
      { startsOn: '2026-10-05' },
      ['starts_before_today'],
    ],
    [
      'moving a future start before today',
      allocation([seg('2026-11-02', '2026-11-27', 20)]),
      { startsOn: '2026-10-27' },
      ['starts_before_today'],
    ],
    ['a new end before today', octToNov, { endsOn: '2026-10-20' }, ['ends_before_today']],
    [
      'an allocation that already ended',
      allocation([seg('2026-10-01', '2026-10-27', 20)]),
      { endsOn: '2026-11-30' },
      ['ends_before_today'],
    ],
    [
      'an interval that breaks AC-24',
      octToNov,
      { time: { startsAtMinute: 9 * H, endsAtMinute: 11 * H + 5 } },
      ['interval_off_quarter_hour'],
    ],
    [
      'an end before a future start',
      allocation([seg('2026-11-02', '2026-11-27', 20)]),
      { endsOn: '2026-11-01' },
      ['end_before_start'],
    ],
  ])('refuses %s', (_name, current, change, rules) => {
    expect(rulesOf(changeFromToday(current, current.version, change, ctx))).toEqual(rules);
  });

  it('accepts the unchanged start date of a running allocation', () => {
    const result = changeFromToday(
      octToNov,
      1,
      { startsOn: '2026-10-01', endsOn: '2026-11-20' },
      ctx,
    );
    expect(Either.getOrThrow(result).segments).toEqual([seg('2026-10-01', '2026-11-20', 20)]);
  });

  it('refuses a stale version (AC-07b)', () => {
    const changed = allocation(octToNov.segments, 3);
    expect(changeFromToday(changed, 2, { endsOn: '2026-11-20' }, ctx)).toEqual(
      Either.left(
        new AllocationVersionConflict({ allocationId, expectedVersion: 2, currentVersion: 3 }),
      ),
    );
  });

  it('refuses any change on a closed project (AC-11)', () => {
    const closed = { ...ctx, projectCloseDate: '2026-10-27' };
    expect(rulesOf(changeFromToday(octToNov, 1, { endsOn: '2026-11-20' }, closed))).toEqual([
      'ProjectClosed',
    ]);
  });

  // AC-21b: employment ends on the 15th, the allocation (marked as needing attention) runs to the 30th.
  describe('past the employment end date (AC-21b)', () => {
    const endsOn15th = { ...ctx, employment: { startsOn: '2025-01-01', endsOn: '2026-11-15' } };

    it.each([
      ['shortening to the 15th', { endsOn: '2026-11-15' }],
      ['shortening to before the 15th', { endsOn: '2026-11-06' }],
    ])('saves %s', (_name, change) => {
      expect(Either.isRight(changeFromToday(octToNov, 1, change, endsOn15th))).toBe(true);
    });

    it.each<[string, Parameters<typeof changeFromToday>[2]]>([
      ['an interval change that keeps it past the 15th', { time: daily(10) }],
      ['shortening that still runs past the 15th', { endsOn: '2026-11-20' }],
    ])('refuses %s as in AC-13, naming the 15th', (_name, change) => {
      expect(changeFromToday(octToNov, 1, change, endsOn15th)).toEqual(
        Either.left(
          new AllocationRulesBroken({
            rules: ['outside_employment_period'],
            lastBookableDate: '2026-11-15',
          }),
        ),
      );
    });

    it('saves a removal', () => {
      expect(Either.isRight(removeFromToday(octToNov, 1, endsOn15th))).toBe(true);
    });
  });
});

describe('removeFromToday (AC-07a, AC-09b)', () => {
  it('keeps 1–27 October booked and ends the allocation yesterday', () => {
    const result = Either.getOrThrow(removeFromToday(octToNov, 1, ctx));
    expect(result.outcome).toBe('ended');
    expect(result.segments).toEqual([seg('2026-10-01', '2026-10-27', 20)]);
    expect(result.history).toMatchObject({
      changeKind: 'removed',
      effectiveFrom: today,
      before: octToNov.segments,
      after: null,
    });
  });

  it.each([
    ['starts today', allocation([seg(today, '2026-11-30', 20)])],
    ['starts later', allocation([seg('2026-11-02', '2026-11-30', 20)])],
  ])('deletes an allocation that %s', (_name, current) => {
    const result = Either.getOrThrow(removeFromToday(current, 1, ctx));
    expect(result.outcome).toBe('deleted');
    expect(result.segments).toEqual([]);
  });

  it.each<[string, Allocation, number, Partial<BookingContext>, string]>([
    [
      'an allocation that already ended',
      allocation([seg('2026-10-01', '2026-10-27', 20)]),
      1,
      {},
      'ends_before_today',
    ],
    [
      'on a closed project (AC-11)',
      octToNov,
      1,
      { projectCloseDate: '2026-10-27' },
      'ProjectClosed',
    ],
    ['a stale version (AC-07b)', octToNov, 2, {}, 'AllocationVersionConflict'],
  ])('refuses %s', (_name, current, version, overrides, rule) => {
    expect(rulesOf(removeFromToday(current, version, { ...ctx, ...overrides }))).toEqual([rule]);
  });
});

describe('trimAt (AC-25)', () => {
  it('ends the allocation on the close date and drops later segments', () => {
    const split = allocation([
      seg('2026-10-01', '2026-10-27', 20),
      seg('2026-10-28', '2026-11-30', 10),
    ]);
    const result = Option.getOrThrow(Either.getOrThrow(trimAt(split, '2026-11-13', today)));
    expect(result.segments).toEqual([
      seg('2026-10-01', '2026-10-27', 20),
      seg('2026-10-28', '2026-11-13', 10),
    ]);
    expect(result.history).toMatchObject({
      changeKind: 'trimmed',
      effectiveFrom: '2026-11-14',
      after: result.segments,
    });
  });

  it('removes an allocation that starts after the close date', () => {
    const later = allocation([seg('2026-11-16', '2026-11-30', 20)]);
    const result = Option.getOrThrow(Either.getOrThrow(trimAt(later, '2026-11-13', today)));
    expect(result.segments).toEqual([]);
    expect(result.history).toMatchObject({ changeKind: 'removed', after: null });
  });

  it('leaves an allocation that already ends by the close date', () => {
    expect(trimAt(octToNov, '2026-11-30', today)).toEqual(Either.right(Option.none()));
  });

  it('refuses a close date before today, so the past is never rewritten', () => {
    expect(rulesOf(trimAt(octToNov, '2026-10-27', today))).toEqual(['close_date_before_today']);
  });
});
