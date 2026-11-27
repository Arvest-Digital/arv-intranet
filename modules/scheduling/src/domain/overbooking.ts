import { Option } from 'effect';
import {
  addDays,
  allocatedOn,
  type EmploymentTerms,
  eachDay,
  type Holidays,
  type IsoDate,
  isFullDay,
  isoWeekStart,
  isoWeeksInRange,
} from './capacity';
import { subtractTicks, sumTicks, type Ticks, ZERO_TICKS } from './ticks';
import { overlapImpact, type TimeOverlap, timeOverlapsOf } from './time-overlap';
import {
  type DayFigures,
  dailyFigures,
  isLeaveDayOf,
  type ResourceSchedule,
  type ScheduledAllocation,
  summariseWeek,
  type WeekFigures,
} from './weekly-figures';

/**
 * Overbooking impact (resource-scheduling AC-10, AC-15, AC-19c; schedule-daily-view AC-06, AC-07,
 * AC-08): one rule for every view and warning (SAD §8 «Overbooking and overlap rule»). A day is
 * overbooked when its allocated ticks exceed its daily capacity; a week when its ticks exceed its
 * capacity or it has an overbooked day. Exact ticks, no rounding (resource-scheduling ADR-0009).
 */

/** An overbooked day with its exact figures (AC-06: «overbooked on Wednesday by 8 hours»). */
export interface DayOver {
  readonly date: IsoDate;
  readonly capacity: Ticks;
  readonly allocated: Ticks;
  /** Always above zero. */
  readonly over: Ticks;
}

/** An overbooked week with its exact figures (AC-10: «8 hours over in that week»). */
export interface WeekOver {
  readonly weekStart: IsoDate;
  readonly capacity: Ticks;
  readonly allocated: Ticks;
  /**
   * The week's own hours over its capacity; zero when only its days are overbooked (AC-06: a
   * «40/40» week overbooked on Wednesday has no hours over of its own).
   */
  readonly over: Ticks;
  /** Its overbooked days, in date order (AC-06: «naming Wednesday as the overbooked day»). */
  readonly overbookedDays: ReadonlyArray<IsoDate>;
}

/** The overbooked days and weeks of a range. */
export interface Overbooking {
  readonly overbookedDays: ReadonlyArray<DayOver>;
  readonly overbookedWeeks: ReadonlyArray<WeekOver>;
}

/**
 * The overbooked days among `days`. A day of an incomplete record (capacity unknown, AC-06) or
 * needing attention (hours outside the employment period, AC-21b) is never overbooked.
 */
export const overbookedDays = (days: ReadonlyArray<DayFigures>): ReadonlyArray<DayOver> =>
  days.flatMap((day) =>
    Option.isSome(day.capacity) && !day.needsAttention && day.allocated > day.capacity.value
      ? [
          {
            date: day.date,
            capacity: day.capacity.value,
            allocated: day.allocated,
            over: subtractTicks(day.allocated, day.capacity.value),
          },
        ]
      : [],
  );

/**
 * The overbooked weeks among `weeks`, each naming its overbooked days among `days`. A week needing
 * attention or of an incomplete record is never overbooked (AC-06, AC-21b). Without `days` only the
 * weekly total is judged (the rule before per-day judging, kept for callers not yet migrated).
 */
export const overbookedWeeks = (
  weeks: ReadonlyArray<WeekFigures>,
  days: ReadonlyArray<DayFigures> = [],
): ReadonlyArray<WeekOver> => {
  const daysOver = overbookedDays(days);
  return weeks.flatMap((week) => {
    if (Option.isNone(week.capacity) || week.needsAttention) return [];
    const capacity = week.capacity.value;
    const named = daysOver
      .filter((day) => day.date >= week.from && day.date <= week.to)
      .map((day) => day.date);
    if (week.allocated <= capacity && named.length === 0) return [];
    return [
      {
        weekStart: week.weekStart,
        capacity,
        allocated: week.allocated,
        over: week.allocated > capacity ? subtractTicks(week.allocated, capacity) : ZERO_TICKS,
        overbookedDays: named,
      },
    ];
  });
};

/**
 * Which rule judges: `per-day` is the rule of every view and warning (AC-06, AC-07) and the
 * default; `weekly-only` judges week totals alone and names no day (the rule before per-day
 * judging).
 */
export type OverbookingRule = 'per-day' | 'weekly-only';

/**
 * The overbooked days and weeks of `schedule` over `from`…`to`. Pass whole ISO weeks: edge weeks
 * are clipped to the range.
 */
export const overbookingOf = (
  schedule: ResourceSchedule,
  holidays: Holidays,
  from: IsoDate,
  to: IsoDate,
  rule: OverbookingRule = 'per-day',
): Overbooking => {
  const days = dailyFigures(schedule, holidays, from, to);
  const weeks = isoWeeksInRange(from, to).map((week) =>
    summariseWeek(
      week,
      days.filter((day) => day.date >= week.from && day.date <= week.to),
    ),
  );
  if (rule === 'weekly-only')
    return { overbookedDays: [], overbookedWeeks: overbookedWeeks(weeks) };
  return { overbookedDays: overbookedDays(days), overbookedWeeks: overbookedWeeks(weeks, days) };
};

/**
 * What `after` makes worse than `before` (AC-08): a day counts when its hours over its daily
 * capacity grow; a week when its hours over its capacity grow or it gains an overbooked day. Only
 * days from `today` on count (AC-09b), both for the days listed and for the days a week gains.
 */
export const madeWorse = (before: Overbooking, after: Overbooking, today: IsoDate): Overbooking => {
  const dayOverBefore = new Map(before.overbookedDays.map((day) => [day.date, day.over]));
  const weekBefore = new Map(before.overbookedWeeks.map((week) => [week.weekStart, week]));
  return {
    overbookedDays: after.overbookedDays.filter(
      (day) => day.date >= today && day.over > (dayOverBefore.get(day.date) ?? ZERO_TICKS),
    ),
    overbookedWeeks: after.overbookedWeeks.filter((week) => {
      const was = weekBefore.get(week.weekStart);
      const daysBefore = new Set(was?.overbookedDays ?? []);
      return (
        week.over > (was?.over ?? ZERO_TICKS) ||
        week.overbookedDays.some((day) => day >= today && !daysBefore.has(day))
      );
    }),
  };
};

/** First and last day `segments` cover from `from` on; `None` when nothing is left by then. */
const spanFrom = (
  segments: ScheduledAllocation['segments'],
  from: IsoDate,
): Option.Option<{ readonly from: IsoDate; readonly to: IsoDate }> => {
  const live = segments.filter((segment) => segment.endsOn >= from);
  const first = live.map((s) => s.startsOn).sort()[0];
  const last = live
    .map((s) => s.endsOn)
    .sort()
    .at(-1);
  if (first === undefined || last === undefined) return Option.none();
  return Option.some({ from: first < from ? from : first, to: last });
};

/** A work allocation whose hours fall on leave days (AC-15). */
export interface WorkOnLeave<A extends ScheduledAllocation> {
  readonly allocation: A;
  readonly days: ReadonlyArray<IsoDate>;
}

/**
 * The `work` allocations with hours on a day that one of the `leave` allocations books as leave,
 * over `from`…`to`, each with those days (AC-15). Named even when the week stays within capacity.
 * Leave on a non-working day or a public holiday takes no day, so nothing conflicts there.
 */
export const workOnLeaveDays = <A extends ScheduledAllocation>(
  work: ReadonlyArray<A>,
  leave: ReadonlyArray<ScheduledAllocation>,
  terms: EmploymentTerms,
  holidays: Holidays,
  from: IsoDate,
  to: IsoDate,
): ReadonlyArray<WorkOnLeave<A>> => {
  const leaveDays = eachDay(from, to).filter((date) =>
    leave.some((a) => a.segments.some((s) => isLeaveDayOf(s, terms, holidays, date))),
  );
  return work.flatMap((allocation) => {
    const days = leaveDays.filter((date) =>
      allocation.segments.some(
        (s) =>
          !isFullDay(s) && Option.getOrElse(allocatedOn(s, terms, holidays, date), () => 0) > 0,
      ),
    );
    return days.length > 0 ? [{ allocation, days }] : [];
  });
};

const isLeave = (allocation: ScheduledAllocation): boolean => allocation.segments.some(isFullDay);

/**
 * A week a save makes worse, with the part of its allocated ticks the saved allocation brings
 * (`change`); the rest is the resource's other allocations (design V3 availability chart).
 */
export interface WeekOverOfSave extends WeekOver {
  /** The saved allocation's own ticks in the whole week; at most `allocated`. */
  readonly change: Ticks;
}

/**
 * `weeks` with the ticks `proposed` alone allocates in each of them, judged over the whole week
 * like the weeks themselves, so `allocated − change` is what the other allocations hold.
 */
const withChange = (
  weeks: ReadonlyArray<WeekOver>,
  proposed: ScheduledAllocation,
  terms: EmploymentTerms,
  holidays: Holidays,
): ReadonlyArray<WeekOverOfSave> =>
  weeks.map((week) => ({
    ...week,
    change: sumTicks(
      dailyFigures(
        { terms, allocations: [proposed] },
        holidays,
        week.weekStart,
        addDays(week.weekStart, 6),
      ).map((day) => day.allocated),
    ),
  }));

/** What saving `proposed` would cause, as the overbooking warning lists it (AC-06, AC-10, AC-15). */
export interface AllocationImpact<A extends ScheduledAllocation> {
  /** The days the save makes worse (AC-06, AC-08). */
  readonly overbookedDays: ReadonlyArray<DayOver>;
  /**
   * The weeks the save makes worse, each naming all of its overbooked days (AC-06, AC-08) and the
   * saved allocation's share of the week's hours.
   */
  readonly overbookedWeeks: ReadonlyArray<WeekOverOfSave>;
  /** Leave proposed: the existing work on its days; work proposed: itself on existing leave days. */
  readonly workOnLeaveDays: ReadonlyArray<WorkOnLeave<A>>;
  /**
   * The time overlaps on every day the save makes worse (schedule-daily-view AC-25); always empty
   * for leave, which has no interval.
   */
  readonly timeOverlaps: ReadonlyArray<OverlapOfSave<A>>;
}

/** Two allocations booked at the same time on a day, both sides named (AC-25). */
export interface OverlapOfSave<A extends ScheduledAllocation> {
  readonly date: IsoDate;
  readonly startMinute: number;
  readonly endMinute: number;
  /** The other allocation first and the saved one second, or both others in schedule order. */
  readonly allocations: readonly [A, A];
}

const NO_IMPACT = {
  overbookedDays: [],
  overbookedWeeks: [],
  workOnLeaveDays: [],
  timeOverlaps: [],
} as const;

/**
 * The time overlaps `proposed` makes worse than `current` (or than nothing, for a new allocation)
 * next to the other allocations over `span` (AC-25, judged like `madeWorse`): a day that gains an
 * overlapping pair or whose overlapping time grows. Overlaps can only get worse on the days
 * `proposed` books, so its span is the only one to judge. Leave takes no part (AC-22).
 */
const worseOverlaps = <A extends ScheduledAllocation>(
  schedule: ResourceSchedule<A>,
  current: Option.Option<A>,
  proposed: A,
  holidays: Holidays,
  span: { readonly from: IsoDate; readonly to: IsoDate },
  today: IsoDate,
): ReadonlyArray<OverlapOfSave<A>> => {
  if (isLeave(proposed)) return [];
  // The overlap check pairs allocations by id; the saved one keeps one id before and after.
  type Keyed = { readonly id: string; readonly segments: A['segments']; readonly allocation: A };
  const others: ReadonlyArray<Keyed> = schedule.allocations.map((allocation, i) => ({
    id: `other:${i}`,
    segments: allocation.segments,
    allocation,
  }));
  const self = (allocation: A): Keyed => ({
    id: 'self',
    segments: allocation.segments,
    allocation,
  });
  const overlaps = (allocations: ReadonlyArray<Keyed>) =>
    timeOverlapsOf({ terms: schedule.terms, allocations }, holidays, span.from, span.to);
  const before = overlaps(
    Option.match(current, { onNone: () => others, onSome: (c) => [...others, self(c)] }),
  );
  const after = overlaps([...others, self(proposed)]);
  return overlapImpact(before, after, today).map(
    (overlap: TimeOverlap<Keyed>): OverlapOfSave<A> => ({
      date: overlap.date,
      startMinute: overlap.startMinute,
      endMinute: overlap.endMinute,
      allocations: [overlap.allocations[0].allocation, overlap.allocations[1].allocation],
    }),
  );
};

/**
 * The overbooking `proposed` makes worse than `current` (or than nothing, for a new allocation)
 * next to the other allocations, judged over the whole ISO weeks of `from`…`to`. Days and weeks
 * only get worse where `proposed` has hours, so its weeks are the only ones to judge.
 */
const worseOverbooking = <A extends ScheduledAllocation>(
  schedule: ResourceSchedule<A>,
  current: Option.Option<A>,
  proposed: A,
  holidays: Holidays,
  span: { readonly from: IsoDate; readonly to: IsoDate },
  today: IsoDate,
  rule: OverbookingRule,
): Overbooking => {
  const from = isoWeekStart(span.from);
  const to = addDays(isoWeekStart(span.to), 6);
  const others: ReadonlyArray<ScheduledAllocation> = schedule.allocations;
  const withCurrent = Option.match(current, {
    onNone: () => others,
    onSome: (c) => [...others, c],
  });
  const before = overbookingOf(
    { terms: schedule.terms, allocations: withCurrent },
    holidays,
    from,
    to,
    rule,
  );
  const after = overbookingOf(
    { terms: schedule.terms, allocations: [...others, proposed] },
    holidays,
    from,
    to,
    rule,
  );
  return madeWorse(before, after, today);
};

/**
 * The impact of saving `proposed` (its segments after the change) next to the resource's other
 * allocations in `schedule` (without the one being changed). Only days from `today` on count: the
 * past is not rewritten (AC-09b). Every whole ISO week the proposal touches from today is judged,
 * so an allocation starting mid-week is judged on its week's total. Only what the save makes worse
 * is named (AC-08): hours that keep a day within its capacity, in a week that stays within its own,
 * ask for nothing even next to an already overbooked day. Nothing is overbooked for an incomplete
 * record, whose capacity is unknown (AC-06). An empty impact means it fits.
 */
export const allocationImpact = <A extends ScheduledAllocation>(
  schedule: ResourceSchedule<A>,
  proposed: A,
  holidays: Holidays,
  today: IsoDate,
  rule: OverbookingRule = 'per-day',
): AllocationImpact<A> => {
  const span = spanFrom(proposed.segments, today);
  if (Option.isNone(span)) return NO_IMPACT;
  const { from, to } = span.value;
  const worse = worseOverbooking(
    schedule,
    Option.none(),
    proposed,
    holidays,
    span.value,
    today,
    rule,
  );
  const conflicts = isLeave(proposed)
    ? workOnLeaveDays(
        schedule.allocations.filter((a) => !isLeave(a)),
        [proposed],
        schedule.terms,
        holidays,
        from,
        to,
      )
    : workOnLeaveDays(
        [proposed],
        schedule.allocations.filter(isLeave),
        schedule.terms,
        holidays,
        from,
        to,
      );
  return {
    overbookedDays: worse.overbookedDays,
    overbookedWeeks: withChange(worse.overbookedWeeks, proposed, schedule.terms, holidays),
    workOnLeaveDays: conflicts,
    timeOverlaps: worseOverlaps(schedule, Option.none(), proposed, holidays, span.value, today),
  };
};

/**
 * The impact of replacing `current` with `proposed` (flow 5): only what the change makes worse, so
 * shrinking or moving hours never asks for a confirmation (AC-08, AC-10 «growing hours»). A day
 * counts when its hours over grow; a week when its hours over grow or it gains an overbooked day; a
 * work-on-leave day when it was not one before; a day's overlaps when it gains an overlapping pair
 * or its overlapping time grows (schedule-daily-view AC-25). `schedule` holds the resource's other allocations,
 * without `current`.
 */
export const changeImpact = <A extends ScheduledAllocation>(
  schedule: ResourceSchedule<A>,
  current: A,
  proposed: A,
  holidays: Holidays,
  today: IsoDate,
  rule: OverbookingRule = 'per-day',
): AllocationImpact<A> => {
  const after = allocationImpact(schedule, proposed, holidays, today, rule);
  const before = allocationImpact(schedule, current, holidays, today, rule);
  const span = spanFrom(proposed.segments, today);
  const worse = Option.match(span, {
    onNone: (): Overbooking => ({ overbookedDays: [], overbookedWeeks: [] }),
    onSome: (span) =>
      worseOverbooking(schedule, Option.some(current), proposed, holidays, span, today, rule),
  });

  // `current` and `proposed` are the same allocation: match their conflicts with one key.
  const self = Symbol('self');
  const keyOf = (a: A): unknown => (a === current || a === proposed ? self : a);
  const daysBefore = new Map(before.workOnLeaveDays.map((c) => [keyOf(c.allocation), c.days]));

  return {
    overbookedDays: worse.overbookedDays,
    overbookedWeeks: withChange(worse.overbookedWeeks, proposed, schedule.terms, holidays),
    workOnLeaveDays: after.workOnLeaveDays.flatMap((conflict) => {
      const known = new Set(daysBefore.get(keyOf(conflict.allocation)) ?? []);
      const days = conflict.days.filter((day) => !known.has(day));
      return days.length > 0 ? [{ allocation: conflict.allocation, days }] : [];
    }),
    timeOverlaps: Option.match(span, {
      onNone: () => [],
      onSome: (span) =>
        worseOverlaps(schedule, Option.some(current), proposed, holidays, span, today),
    }),
  };
};
