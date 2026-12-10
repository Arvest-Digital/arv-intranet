import { Option } from 'effect';
import { addDays, type IsoDate } from './capacity';
import {
  canEverWork,
  isOpenByClock,
  type WorkCalendar,
  withoutEmploymentEnd,
  workingSlotOn,
} from './work-calendar';

/**
 * The layout (schedule-effort-allocations ADR-0001, BRIEF D-01, D-02, D-13, D-14): where an
 * estimate lands, laid out back-to-back over a work calendar from a start. Pure, whole minutes.
 * The 15-minute grid of starts and estimates is the aggregate's rule, not checked here, because
 * a part-timer's day end may fall off it (schedule-daily-view AC-27b).
 *
 * By the clock (overtime BRIEF D-01–D-03, defaults): an allocation laid out by the clock
 * (`byClock`) takes its start day whole, 00:00–24:00, from its start, ignoring the working window,
 * on any day but leave (`isOpenByClock`). Every later day it reaches is the ordinary working window.
 * A start day that is not open (leave, outside the employment) lays it out like ordinary work from
 * the next working time. That one rule covers a booking (which must end by 24:00, D-03,
 * `fitsBeforeMidnight`) and a ripple that pushes it into the evening (D-02).
 */

/** A point in time: a business date and minutes from midnight, 0–1440 (1440 = 24:00). */
export interface Instant {
  readonly date: IsoDate;
  readonly minute: number;
}

/** One day's piece of a layout, stored as one `allocation_segments` row (D-03). */
export interface DayPiece {
  readonly date: IsoDate;
  readonly startsAtMinute: number;
  readonly endsAtMinute: number;
}

export interface Layout {
  /**
   * In time order, at most one per day, never outside the calendar's working time (a by-clock
   * layout's start day excepted: open 00:00–24:00).
   */
  readonly pieces: ReadonlyArray<DayPiece>;
  /** The end of the last piece; the start when nothing was laid out. */
  readonly end: Instant;
  /**
   * Minutes of the estimate the calendar had no working time for: past the employment end, or
   * for a calendar that can never work (incomplete record, no working days). Zero when the
   * estimate fits. Where those minutes go (D-17 needs attention) is left to the caller.
   */
  readonly overflowMinutes: number;
}

const MINUTES_PER_DAY = 1440;

const assertMinutes = (name: string, value: number, max: number): void => {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${name} must be whole minutes in 0…${max}, got ${value}`);
  }
};

const assertInstant = (name: string, instant: Instant): void =>
  assertMinutes(`${name}.minute`, instant.minute, MINUTES_PER_DAY);

/** The working part of `date` at or after `fromMinute`, `None` when there is none. */
const workingPartFrom = (
  calendar: WorkCalendar,
  date: IsoDate,
  fromMinute: number,
): Option.Option<{ readonly startMinute: number; readonly endMinute: number }> =>
  workingSlotOn(calendar, date).pipe(
    Option.map((slot) => ({
      startMinute: Math.max(slot.startMinute, fromMinute),
      endMinute: slot.endMinute,
    })),
    Option.filter((part) => part.endMinute > part.startMinute),
  );

/**
 * The clock part of `start`'s day for a by-clock layout: from the start to 24:00, `None` when the
 * layout is not by the clock, the day is not open (leave, outside the employment) or nothing is left
 * of it.
 */
const clockPartOf = (
  calendar: WorkCalendar,
  start: Instant,
  byClock: boolean,
): Option.Option<{ readonly startMinute: number; readonly endMinute: number }> =>
  byClock && isOpenByClock(calendar, start.date) && start.minute < MINUTES_PER_DAY
    ? Option.some({ startMinute: start.minute, endMinute: MINUTES_PER_DAY })
    : Option.none();

/**
 * Lays `estimateMinutes` out from `start` over `calendar` (AC-01, AC-02): from the start, or the
 * next working time after it, back-to-back over working slots, skipping non-working time,
 * non-working days, public holidays, leave days and days before the employment start. Stops at the
 * employment end and reports what is left as `overflowMinutes` instead of placing it.
 *
 * `byClock` (overtime D-01): the start day is open from the start to 24:00 unless it is leave or
 * outside the employment; what is left goes on over the working window from the next day.
 */
export const layout = (
  start: Instant,
  estimateMinutes: number,
  calendar: WorkCalendar,
  byClock = false,
): Layout => {
  assertInstant('start', start);
  assertMinutes('estimateMinutes', estimateMinutes, Number.MAX_SAFE_INTEGER);

  const pieces: DayPiece[] = [];
  let end = start;
  let remaining = estimateMinutes;
  const clockPart = clockPartOf(calendar, start, byClock);
  if (remaining > 0 && Option.isSome(clockPart)) {
    const taken = Math.min(remaining, clockPart.value.endMinute - clockPart.value.startMinute);
    const endsAtMinute = clockPart.value.startMinute + taken;
    pieces.push({ date: start.date, startsAtMinute: clockPart.value.startMinute, endsAtMinute });
    end = { date: start.date, minute: endsAtMinute };
    remaining -= taken;
  }
  if (remaining > 0 && canEverWork(calendar)) {
    const lastDate = calendar.terms.employmentEnd;
    // Terminates: a calendar that can work has a working day in every week outside its finite
    // holiday and leave sets, and `lastDate` bounds the rest.
    for (
      let date = Option.isSome(clockPart) ? addDays(start.date, 1) : start.date,
        fromMinute = Option.isSome(clockPart) ? 0 : start.minute;
      remaining > 0 && (lastDate === null || date <= lastDate);
      date = addDays(date, 1), fromMinute = 0
    ) {
      const part = workingPartFrom(calendar, date, fromMinute);
      if (Option.isNone(part)) continue;
      const taken = Math.min(remaining, part.value.endMinute - part.value.startMinute);
      const endsAtMinute = part.value.startMinute + taken;
      pieces.push({ date, startsAtMinute: part.value.startMinute, endsAtMinute });
      end = { date, minute: endsAtMinute };
      remaining -= taken;
    }
  }
  return { pieces, end, overflowMinutes: remaining };
};

/**
 * Whether a by-clock allocation from `start` with `estimateMinutes` ends by 24:00 of its start day
 * (overtime D-03, AC-04): the save refuses one that does not (`ends_after_midnight`). Calendar-free,
 * so a form can say so before saving; the save asks only when the start day is open by the clock
 * (`isOpenByClock`), since on any other day the estimate is laid out like ordinary work.
 */
export const fitsBeforeMidnight = (start: Instant, estimateMinutes: number): boolean =>
  start.minute + estimateMinutes <= MINUTES_PER_DAY;

/** The D-17 limits a piece can run past; null means no limit. Both dates are the last allowed. */
export interface Limits {
  readonly employmentEnd: IsoDate | null;
  readonly projectCloseDate: IsoDate | null;
}

/** A piece and the limits it runs past (D-17, AC-08: needs attention, never dropped). */
export interface FlaggedPiece extends DayPiece {
  readonly pastEmploymentEnd: boolean;
  readonly pastProjectClose: boolean;
}

export const flagPiece = (piece: DayPiece, limits: Limits): FlaggedPiece => ({
  date: piece.date,
  startsAtMinute: piece.startsAtMinute,
  endsAtMinute: piece.endsAtMinute,
  pastEmploymentEnd: limits.employmentEnd !== null && piece.date > limits.employmentEnd,
  pastProjectClose: limits.projectCloseDate !== null && piece.date > limits.projectCloseDate,
});

export interface FlaggedLayout {
  readonly pieces: ReadonlyArray<FlaggedPiece>;
  readonly end: Instant;
  /**
   * Minutes no working time can take even past the limits: only for a calendar that can never
   * work (incomplete record, no working days). Zero otherwise.
   */
  readonly unplacedMinutes: number;
}

/**
 * Lays `estimateMinutes` out like `layout`, but keeps going past the employment end over the
 * person's usual working pattern, as if employment continued (holidays and leave still skipped),
 * and flags every piece past the employment end or `projectCloseDate` (ruling 2026-11-28 on D-17,
 * option B; ADR-0001 «Rulings after acceptance»). This is the layout reflow stores. `byClock`
 * as for `layout` (overtime AC-13: by-clock pieces past a limit are flagged the same).
 */
export const layoutPastLimits = (
  start: Instant,
  estimateMinutes: number,
  calendar: WorkCalendar,
  projectCloseDate: IsoDate | null = null,
  byClock = false,
): FlaggedLayout => {
  const laid = layout(start, estimateMinutes, withoutEmploymentEnd(calendar), byClock);
  const limits = { employmentEnd: calendar.terms.employmentEnd, projectCloseDate };
  return {
    pieces: laid.pieces.map((p) => flagPiece(p, limits)),
    end: laid.end,
    unplacedMinutes: laid.overflowMinutes,
  };
};

/**
 * The working minutes of `calendar` from `start` up to (not including) `end` (D-14, right-edge
 * resize): the estimate whose layout from `start` ends at `end`. Zero when `end` is not after
 * `start`. The inverse of `layout`: `estimateUntil(s, layout(s, e, c).end, c) === e` whenever
 * nothing overflows. Exact minutes: rounding to the 15-minute grid is the caller's.
 *
 * `byClock` (overtime AC-11): the start day counts by the clock as `layout` lays it out, so
 * `estimateUntil(s, layout(s, e, c, true).end, c, true) === e` too.
 */
export const estimateUntil = (
  start: Instant,
  end: Instant,
  calendar: WorkCalendar,
  byClock = false,
): number => {
  assertInstant('start', start);
  assertInstant('end', end);
  const clockPart = clockPartOf(calendar, start, byClock);
  let total = 0;
  for (
    let date = start.date, fromMinute = start.minute;
    date <= end.date;
    date = addDays(date, 1), fromMinute = 0
  ) {
    const untilMinute = date === end.date ? end.minute : MINUTES_PER_DAY;
    const part =
      date === start.date && Option.isSome(clockPart)
        ? clockPart
        : workingPartFrom(calendar, date, fromMinute);
    if (Option.isSome(part)) {
      total += Math.max(0, Math.min(part.value.endMinute, untilMinute) - part.value.startMinute);
    }
  }
  return total;
};

/** The view scales and their steps (D-13): weeks → a day, week → an hour, day → 15 minutes. */
export type Scale = 'week' | 'day' | 'quarter';

const STEP_MINUTES: Record<Scale, number> = { week: MINUTES_PER_DAY, day: 60, quarter: 15 };

/**
 * `instant` rounded down to its scale's step, on its own date: the start of the day, the hour or
 * the quarter hour. Calendar-free; the layout moves a snapped start to the next working time.
 */
export const snap = (instant: Instant, scale: Scale): Instant => {
  assertInstant('instant', instant);
  const step = STEP_MINUTES[scale];
  const minute = Math.floor(instant.minute / step) * step;
  return { date: instant.date, minute: scale === 'week' ? 0 : minute };
};
