import { Array as Arr, Either, Option } from 'effect';
import {
  Allocation,
  type BookingContext,
  changeFromToday,
  type IsoDate,
  type Segment,
} from './allocation';
import {
  addDays,
  allocatedOn,
  eachDay,
  type Holidays,
  isoWeekStart,
  isWorkingDay,
} from './capacity';
import type { AllocationRulesBroken, ProjectClosed } from './errors';
import { type AllocationImpact, changeImpact, overbookedWeeks } from './overbooking';
import { sumTicks, type Ticks, ZERO_TICKS } from './ticks';
import {
  dailyFigures,
  type ResourceSchedule,
  type ScheduledAllocation,
  summariseWeek,
} from './weekly-figures';

/**
 * Gesture outcomes (schedule-daily-view AC-13–AC-16, AC-19; ADR-0004): every position a move or an
 * edge drag of one allocation can reach in the visible window, each with what letting go there
 * would do, so the gesture island previews every step by a lookup. Each position runs the save's
 * own rules — `changeFromToday` for the dates and refusals, `changeImpact` for what it makes worse —
 * so the preview and the warning on drop come from one rule set (QG-1).
 *
 * Steps are whole working days of the resource (its working weekdays, minus public holidays): a
 * move keeps the allocation's number of working days and lands both ends on working days; an edge
 * drag moves one end and keeps the other. Interval-only (stage 3 ships first, SAD §2): a work
 * allocation keeps its daily interval and hours per day, leave takes the full daily capacity on
 * each working day it covers (AC-19).
 */

/** What the gesture drags: the whole bar, or its start or end edge. */
export type GestureKind = 'move' | 'start-edge' | 'end-edge';

/** One reachable position: `steps` working days from where the allocation is (negative = earlier). */
export interface GesturePosition {
  readonly steps: number;
  /** The allocation's first and last day if it is let go here. */
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate;
}

/**
 * A week whose hours the gesture changes, with the resource's totals after letting go (AC-13: «the
 * resource's total hours against capacity for each affected week»).
 */
export interface GestureWeek {
  /** The Monday of the week. */
  readonly weekStart: IsoDate;
  /** `None` for an incomplete record (AC-06). */
  readonly capacity: Option.Option<Ticks>;
  /** Every allocation of the resource in the week, the moved one at its new position. */
  readonly allocated: Ticks;
  /** The moved allocation's own hours in the week (AC-19: «the following week gets 8 hours»). */
  readonly change: Ticks;
  /** Overbooked by the per-day and per-week rule (AC-06, AC-07). */
  readonly overbooked: boolean;
  /** Its overbooked days, in date order. */
  readonly overbookedDays: ReadonlyArray<IsoDate>;
}

/** Letting go here saves: the stored segments, the affected weeks and what it makes worse. */
export interface GestureAllowed<A extends ScheduledAllocation> extends GesturePosition {
  readonly _tag: 'Allowed';
  readonly segments: ReadonlyArray<Segment>;
  /** The weeks whose hours of this allocation change, in date order. */
  readonly weeks: ReadonlyArray<GestureWeek>;
  /** Empty: saves without a confirmation (AC-08); otherwise the form's warning (AC-15). */
  readonly impact: AllocationImpact<A | Allocation>;
}

/** Letting go here is refused with the save's reason (AC-14, AC-16). */
export interface GestureRefused extends GesturePosition {
  readonly _tag: 'Refused';
  readonly reason: AllocationRulesBroken | ProjectClosed;
}

export type GestureOutcome<A extends ScheduledAllocation> = GestureAllowed<A> | GestureRefused;

/** The facts the outcomes are computed from, as the change use case reads them. */
export interface GestureInput<A extends ScheduledAllocation> {
  readonly allocation: Allocation;
  readonly kind: GestureKind;
  /** The visible window, both inclusive: only positions whose moved part shows in it are reachable. */
  readonly window: { readonly from: IsoDate; readonly to: IsoDate };
  /**
   * The resource's terms and its other allocations, without `allocation`. They must cover every
   * week a position touches, as `holidays` must cover every day: the window plus the allocation's
   * length on both sides.
   */
  readonly schedule: ResourceSchedule<A>;
  readonly holidays: Holidays;
  readonly ctx: BookingContext;
}

type Step = (date: IsoDate) => IsoDate;

/** The next (or previous) working day after `date`; the resource works at least one weekday. */
const stepper =
  (isWorking: (date: IsoDate) => boolean, direction: 1 | -1): Step =>
  (date) => {
    let next = addDays(date, direction);
    while (!isWorking(next)) next = addDays(next, direction);
    return next;
  };

/** The first working day from `from` on, up to `to`; `None` when there is none. */
const firstWorkingDay = (
  isWorking: (date: IsoDate) => boolean,
  from: IsoDate,
  to: IsoDate,
): Option.Option<IsoDate> => Option.fromNullable(eachDay(from, to).find(isWorking));

/**
 * The reachable positions of `kind`, by working days, in step order. A move reaches every position
 * whose bar shows in the window; an edge every working day in the window that keeps at least one
 * working day between the edges. The current position (zero steps) is not listed.
 */
const reachablePositions = (
  kind: GestureKind,
  span: {
    readonly startsOn: IsoDate;
    readonly endsOn: IsoDate;
    readonly first: IsoDate;
    readonly last: IsoDate;
  },
  window: { readonly from: IsoDate; readonly to: IsoDate },
  next: Step,
  prev: Step,
): ReadonlyArray<GesturePosition> => {
  const earlier: GesturePosition[] = [];
  const later: GesturePosition[] = [];
  const inWindow = (date: IsoDate) => date >= window.from && date <= window.to;

  if (kind === 'move') {
    // Both ends step together over the working days, so the count of working days is kept.
    for (let s = span.first, e = span.last, steps = -1; ; steps--) {
      s = prev(s);
      e = prev(e);
      if (e < window.from) break;
      if (s <= window.to) earlier.push({ steps, startsOn: s, endsOn: e });
    }
    for (let s = span.first, e = span.last, steps = 1; ; steps++) {
      s = next(s);
      e = next(e);
      if (s > window.to) break;
      if (e >= window.from) later.push({ steps, startsOn: s, endsOn: e });
    }
  } else if (kind === 'start-edge') {
    for (let s = span.first, steps = -1; ; steps--) {
      s = prev(s);
      if (s < window.from) break;
      if (inWindow(s)) earlier.push({ steps, startsOn: s, endsOn: span.endsOn });
    }
    for (let s = span.first, steps = 1; ; steps++) {
      s = next(s);
      if (s > span.last || s > window.to) break;
      if (inWindow(s)) later.push({ steps, startsOn: s, endsOn: span.endsOn });
    }
  } else {
    for (let e = span.last, steps = -1; ; steps--) {
      e = prev(e);
      if (e < span.first || e < window.from) break;
      if (inWindow(e)) earlier.push({ steps, startsOn: span.startsOn, endsOn: e });
    }
    for (let e = span.last, steps = 1; ; steps++) {
      e = next(e);
      if (e > window.to) break;
      if (inWindow(e)) later.push({ steps, startsOn: span.startsOn, endsOn: e });
    }
  }
  return [...earlier.reverse(), ...later];
};

/**
 * The weeks where the allocation's hours differ between `current` and `proposed`, each with the
 * resource's figures after the change. Past days never differ: the change runs from today.
 */
const affectedWeeks = <A extends ScheduledAllocation>(
  schedule: ResourceSchedule<A>,
  current: ScheduledAllocation,
  proposed: ScheduledAllocation,
  holidays: Holidays,
): ReadonlyArray<GestureWeek> => {
  const { terms } = schedule;
  const hoursOn = (allocation: ScheduledAllocation, date: IsoDate): Ticks =>
    sumTicks(
      allocation.segments.map((segment) =>
        Option.getOrElse(allocatedOn(segment, terms, holidays, date), () => ZERO_TICKS),
      ),
    );
  const bounds = [...current.segments, ...proposed.segments];
  const from = bounds.map((s) => s.startsOn).sort()[0] as IsoDate;
  const to = bounds
    .map((s) => s.endsOn)
    .sort()
    .at(-1) as IsoDate;
  const weekStarts = new Set(
    eachDay(from, to)
      .filter((date) => hoursOn(current, date) !== hoursOn(proposed, date))
      .map(isoWeekStart),
  );
  const after: ResourceSchedule = { terms, allocations: [...schedule.allocations, proposed] };
  return [...weekStarts].sort().map((weekStart) => {
    const slice = { weekStart, from: weekStart, to: addDays(weekStart, 6) };
    const days = dailyFigures(after, holidays, slice.from, slice.to);
    const week = summariseWeek(slice, days);
    const over = overbookedWeeks([week], days)[0];
    return {
      weekStart,
      capacity: week.capacity,
      allocated: week.allocated,
      change: sumTicks(eachDay(slice.from, slice.to).map((date) => hoursOn(proposed, date))),
      overbooked: over !== undefined,
      overbookedDays: over?.overbookedDays ?? [],
    };
  });
};

/**
 * Every reachable position of `kind` for `allocation` in the window, in step order (ADR-0004),
 * each either allowed — with its segments, affected weeks and impact — or refused with the reason
 * the save would give: a started allocation cannot move or have its start edge dragged, and no
 * edge goes before today (AC-14); a position past the employment end or the project's close date,
 * or any position of a closed project, is refused (AC-16). Empty when the allocation covers no
 * working day or the resource has none.
 */
export const gestureOutcomes = <A extends ScheduledAllocation>(
  input: GestureInput<A>,
): ReadonlyArray<GestureOutcome<A>> => {
  const { allocation, kind, window, schedule, holidays, ctx } = input;
  if (window.to < window.from) return [];
  const isWorking = (date: IsoDate) => isWorkingDay(schedule.terms, holidays, date);
  if (!schedule.terms.workingDays.some((day) => day >= 1 && day <= 7)) return [];

  const startsOn = allocation.segments[0].startsOn;
  const endsOn = Arr.lastNonEmpty(allocation.segments).endsOn;
  const next = stepper(isWorking, 1);
  const prev = stepper(isWorking, -1);
  const first = firstWorkingDay(isWorking, startsOn, endsOn);
  if (Option.isNone(first)) return [];
  // The last working day: stepping back from the day after the end lands on it.
  const last = prev(addDays(endsOn, 1));

  return reachablePositions(
    kind,
    { startsOn, endsOn, first: first.value, last },
    window,
    next,
    prev,
  ).map((position): GestureOutcome<A> => {
    const changed = changeFromToday(
      allocation,
      allocation.version,
      { startsOn: position.startsOn, endsOn: position.endsOn },
      ctx,
    );
    if (Either.isLeft(changed)) {
      const reason = changed.left;
      // The allocation's own version is passed, so it never conflicts.
      if (reason._tag === 'AllocationVersionConflict') throw reason;
      return { _tag: 'Refused', ...position, reason };
    }
    const segments = changed.right.segments as [Segment, ...Segment[]];
    const proposed = new Allocation({ ...allocation, segments });
    return {
      _tag: 'Allowed',
      ...position,
      segments,
      weeks: affectedWeeks(schedule, allocation, proposed, holidays),
      impact: changeImpact<A | Allocation>(schedule, allocation, proposed, holidays, ctx.today),
    };
  });
};
