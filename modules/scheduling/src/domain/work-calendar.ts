import { Option } from 'effect';
import {
  dailyCapacity,
  dailyShare,
  type EmploymentTerms,
  type Holidays,
  type IsoDate,
  isIncompleteRecord,
} from './capacity';
import { TICKS_PER_MINUTE, type Ticks } from './ticks';
import type { TimeSpan } from './working-hours';

/**
 * A resource's work calendar (schedule-effort-allocations ADR-0001, BRIEF D-02, AC-02): the
 * working time an estimate can be laid out over. A day's working time is one slot from the
 * working-day start for the day's capacity plus the reserve (schedule-daily-view AC-27,
 * working-day-lunch ADR-0001), and none on a non-working day, a public holiday, a leave day or
 * outside the employment period.
 *
 * Leave is whole days (D-11), so it is handed over as the set of dates it covers.
 */
export interface WorkCalendar {
  readonly terms: EmploymentTerms;
  readonly holidays: Holidays;
  readonly leaveDays: ReadonlySet<IsoDate>;
  /** Minutes from midnight (schedule-daily-view AC-27). */
  readonly workingDayStartMinute: number;
  /**
   * The reserve on top of the day's capacity that widens the slot (org's `ResourceTerms`, 60 for
   * everyone, working-day-lunch ADR-0001 B1). Capacity itself is unchanged.
   */
  readonly reserveMinutes: number;
}

const MINUTES_PER_DAY = 1440;

/** Whole minutes in `ticks`, rounded down: a layout books whole minutes only (ADR-0009). */
const wholeMinutes = (ticks: Ticks): number => Math.floor(ticks / TICKS_PER_MINUTE);

/**
 * The working slot on `date` in whole minutes, `None` when the day has no working time: from the
 * working-day start for the day's capacity plus the reserve. A capacity off a whole minute (e.g.
 * 38 h over 7 days) is cut to the minute before it, and an end past 24:00 is cut at 24:00, so the
 * slot never reaches outside the working hours or the day.
 */
export const workingSlotOn = (calendar: WorkCalendar, date: IsoDate): Option.Option<TimeSpan> => {
  if (calendar.leaveDays.has(date)) return Option.none();
  return dailyCapacity(calendar.terms, calendar.holidays, date).pipe(
    // A day without a whole minute of capacity has no working time, reserve or not.
    Option.map(wholeMinutes),
    Option.filter((capacity) => capacity > 0),
    Option.map((capacity) => ({
      startMinute: calendar.workingDayStartMinute,
      endMinute: Math.min(
        calendar.workingDayStartMinute + capacity + calendar.reserveMinutes,
        MINUTES_PER_DAY,
      ),
    })),
    Option.filter((slot) => slot.endMinute > slot.startMinute),
  );
};

/**
 * Whether any day can have working time: false for an incomplete record (unknown capacity,
 * AC-06), no working days, or a daily share under one whole minute. Bounds the layout's search.
 */
export const canEverWork = (calendar: WorkCalendar): boolean =>
  !isIncompleteRecord(calendar.terms) &&
  calendar.workingDayStartMinute < MINUTES_PER_DAY &&
  Option.match(dailyShare(calendar.terms), {
    onNone: () => false,
    onSome: (share) => wholeMinutes(share) > 0,
  });

/**
 * The same calendar as if employment never ended: same terms and weekly pattern, holidays and
 * leave still skipped. Work pushed past the employment end is laid out over it and flagged
 * (ruling 2026-11-28 on D-17, ADR-0001 «Rulings after acceptance»).
 */
export const withoutEmploymentEnd = (calendar: WorkCalendar): WorkCalendar =>
  calendar.terms.employmentEnd === null
    ? calendar
    : { ...calendar, terms: { ...calendar.terms, employmentEnd: null } };

/**
 * Whether `date` is open by the clock (overtime BRIEF D-01, D-03, defaults): the start day of an
 * allocation laid out by the clock takes the whole day, 00:00–24:00, ignoring the working window,
 * on any day but leave — non-working days and public holidays included — inside the employment
 * period. A day before the employment start or after its end is not open (the layout past the
 * limits drops the end first, so work pushed past it is still laid out and flagged).
 */
export const isOpenByClock = (calendar: WorkCalendar, date: IsoDate): boolean => {
  const { employmentStart, employmentEnd } = calendar.terms;
  return (
    !calendar.leaveDays.has(date) &&
    (employmentStart === null || date >= employmentStart) &&
    (employmentEnd === null || date <= employmentEnd)
  );
};

/**
 * The person's usual working window in whole minutes (planner-tracker D-06): their daily share of
 * the contract hours plus the reserve (9 h at 40 h / 5), whatever the day. `None` for an incomplete
 * record or a share under one whole minute.
 */
export const usualWindowMinutes = (calendar: WorkCalendar): Option.Option<number> =>
  isIncompleteRecord(calendar.terms)
    ? Option.none()
    : dailyShare(calendar.terms).pipe(
        Option.map(wholeMinutes),
        Option.filter((share) => share > 0),
        Option.map((share) => share + calendar.reserveMinutes),
      );

/**
 * The layout mode of new work booked without one (planner-tracker D-06): by the clock when the
 * estimate fits the usual working window, over working days when it is longer. An incomplete
 * record books by the clock, since an ordinary layout has no working time to take there.
 */
export const byClockByEstimate = (estimateMinutes: number, calendar: WorkCalendar): boolean =>
  Option.match(usualWindowMinutes(calendar), {
    onNone: () => true,
    onSome: (window) => estimateMinutes <= window,
  });
