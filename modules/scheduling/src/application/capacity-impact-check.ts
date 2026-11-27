import { type EmployeeId, Today } from '@arv/kernel';
import {
  type CalendarDate,
  CapacityImpactCheck,
  type DayLossReason,
  type EmployeeTerms,
  OrgApi,
  type OverbookedWeek,
} from '@arv/org';
import { Effect, Layer, Option } from 'effect';
import type { IsoDate } from '../domain/allocation';
import {
  addDays,
  type EmploymentTerms,
  eachDay,
  type Holidays,
  isoWeekday,
  isoWeekStart,
  isWorkingDay,
} from '../domain/capacity';
import { madeWorse, overbookingOf } from '../domain/overbooking';
import { TICKS_PER_MINUTE, type Ticks, ZERO_TICKS } from '../domain/ticks';
import { dailyFigures, type ScheduledAllocation } from '../domain/weekly-figures';
import { termsOf } from './allocations/context';
import { AllocationRepository } from './ports';

/** No allocation runs past this date: the open end of «from this week on». */
const END_OF_TIME: IsoDate = '9999-12-31';

type Side = { readonly terms: EmploymentTerms; readonly holidays: Holidays };

/**
 * Why `date` stops being a working day with the change (design V3 «no longer a working day»): a new
 * public holiday or a weekday no longer worked; `None` when it stays as it was.
 */
const dayLossReason = (before: Side, after: Side, date: IsoDate): Option.Option<DayLossReason> => {
  if (!isWorkingDay(before.terms, before.holidays, date)) return Option.none();
  if (after.holidays.has(date) && !before.holidays.has(date)) return Option.some('public_holiday');
  if (!isWorkingDay(after.terms, after.holidays, date)) return Option.some('not_a_working_day');
  return Option.none();
};

/** Exact ticks → exact minutes, possibly fractional; the web rounds for display. */
const exactMinutes = (ticks: Ticks) => ticks / TICKS_PER_MINUTE;

/** Whole minutes for the warning; rounded up so a sliver over never reads as 0. */
const minutesOverUp = (ticks: Ticks) => Math.ceil(ticks / TICKS_PER_MINUTE);

/**
 * The weeks of `from`…`to` that `after` makes worse than `before`, judged per day and per week like
 * the board and every save warning (schedule-daily-view AC-07, flow 5; amends AC-19c): a week whose
 * hours over its capacity grow, that gains an overbooked day, or whose overbooked day grows over
 * (AC-08). Each names all of its overbooked days; `overMinutes` is the week's own hours over, 0
 * when only its days are. Exact ticks (ADR-0005). Only days from `today` on can be newly
 * overbooked (AC-09b); `from` is just the range.
 */
const madeOverbooked = (
  employeeId: EmployeeId,
  allocations: ReadonlyArray<ScheduledAllocation>,
  before: Side,
  after: Side,
  from: IsoDate,
  to: IsoDate,
  today: IsoDate,
): ReadonlyArray<OverbookedWeek> => {
  const judge = (side: Side) =>
    overbookingOf({ terms: side.terms, allocations }, side.holidays, from, to);
  const judgedAfter = judge(after);
  const daysAfter = new Map(judgedAfter.overbookedDays.map((day) => [day.date, day]));
  const bookedBefore = new Map(
    dailyFigures({ terms: before.terms, allocations }, before.holidays, from, to).map((day) => [
      day.date,
      day.allocated,
    ]),
  );
  // Days before today never count as newly overbooked: the past is not rewritten (AC-09b).
  const worse = madeWorse(judge(before), judgedAfter, today);
  // A day whose hours over grow asks for a confirmation like it does on an allocation save (AC-08),
  // even when its week neither grows over nor gains a day: name that day's week too.
  const worseWeeks = new Set(worse.overbookedWeeks.map((week) => week.weekStart));
  const worseDays = new Set(worse.overbookedDays.map((day) => day.date));
  const weeks = judgedAfter.overbookedWeeks.filter(
    (week) =>
      worseWeeks.has(week.weekStart) || week.overbookedDays.some((date) => worseDays.has(date)),
  );
  return weeks.map((week) => ({
    employeeId,
    weekStart: week.weekStart,
    allocatedMinutes: exactMinutes(week.allocated),
    capacityMinutes: exactMinutes(week.capacity),
    overMinutes: minutesOverUp(week.over),
    overbookedDays: week.overbookedDays,
    daysOver: week.overbookedDays.flatMap((date) => {
      const day = daysAfter.get(date);
      if (day === undefined) return [];
      return [
        {
          date,
          capacityMinutes: exactMinutes(day.capacity),
          allocatedMinutes: exactMinutes(day.allocated),
          overMinutes: minutesOverUp(day.over),
        },
      ];
    }),
    // Booked days from today on that the change takes out of the working week (design V3).
    daysLost: eachDay(week.weekStart, addDays(week.weekStart, 6)).flatMap((date) => {
      const booked = bookedBefore.get(date) ?? ZERO_TICKS;
      if (date < today || booked <= 0) return [];
      return Option.toArray(dayLossReason(before, after, date)).map((reason) => ({
        date,
        reason,
        bookedMinutes: exactMinutes(booked),
      }));
    }),
  }));
};

const holidaySet = (holidays: ReadonlyArray<{ readonly holidayDate: CalendarDate }>): Holidays =>
  new Set(holidays.map((h) => h.holidayDate));

/**
 * Flow 9, AC-19c: the resource-weeks, from this week on, that `terms` would make overbooked or
 * worse than with the resource's current terms: more hours over, a newly overbooked day, or a day
 * further over. Each names its overbooked days (schedule-daily-view AC-07, flow 5). Read-only:
 * nothing is written and no allocation history is recorded. Weeks needing attention or of an
 * incomplete record are never overbooked (AC-06, AC-21b).
 */
export const termsChangeImpact = (employeeId: EmployeeId, terms: EmployeeTerms) =>
  Effect.gen(function* () {
    const today = yield* (yield* Today).date;
    const from = isoWeekStart(today);
    const allocations = yield* AllocationRepository;
    const org = yield* OrgApi;

    const ahead = yield* allocations.listInWindow(
      { from, to: END_OF_TIME },
      { employeeIds: [employeeId] },
    );
    const lastDay = ahead
      .flatMap((a) => a.segments.map((s) => s.endsOn))
      .sort()
      .at(-1);
    if (lastDay === undefined) return [];
    const to = addDays(isoWeekStart(lastDay), 6);

    const { resources, holidays } = yield* org.employmentTerms([employeeId], { from, to });
    const resource = resources.find((r) => r.employeeId === employeeId);
    if (resource === undefined) return [];
    const holidayDates = holidaySet(holidays);
    return madeOverbooked(
      employeeId,
      ahead,
      { terms: termsOf(resource), holidays: holidayDates },
      { terms, holidays: holidayDates },
      from,
      to,
      today,
    );
  });

/**
 * Flow 12, AC-27, AC-19c: the resource-weeks a public holiday on `holidayDate` would make
 * overbooked or worse, each naming its overbooked days (schedule-daily-view AC-07). Only its own
 * week loses capacity, and only for resources who work that weekday; a holiday before this week
 * changes nothing ahead. Read-only, like `termsChangeImpact`.
 */
export const holidayAddedImpact = (holidayDate: CalendarDate) =>
  Effect.gen(function* () {
    const today = yield* (yield* Today).date;
    const thisWeek = isoWeekStart(today);
    const from = isoWeekStart(holidayDate);
    if (from < thisWeek) return [];
    const to = addDays(from, 6);
    const allocations = yield* AllocationRepository;
    const org = yield* OrgApi;

    const { resources, holidays } = yield* org.employedIn({ from, to });
    const weekday = isoWeekday(holidayDate);
    const affected = resources.filter((r) => r.workingDays.includes(weekday));
    if (affected.length === 0) return [];
    const inWeek = yield* allocations.listInWindow(
      { from, to },
      { employeeIds: affected.map((r) => r.employeeId) },
    );

    const before = holidaySet(holidays);
    const after = new Set([...before, holidayDate]);
    return affected.flatMap((resource) => {
      const terms = termsOf(resource);
      return madeOverbooked(
        resource.employeeId,
        inWeek.filter((a) => a.employeeId === resource.employeeId),
        { terms, holidays: before },
        { terms, holidays: after },
        from,
        to,
        today,
      );
    });
  });

/**
 * Scheduling's `CapacityImpactCheck` for org (ADR-0007), wired by the host. Captures the
 * repositories, the org facade and `Today` when built, so the port's methods need nothing; their
 * reads join the caller's open `UnitOfWork`.
 */
export const CapacityImpactCheckLive = Layer.effect(
  CapacityImpactCheck,
  Effect.gen(function* () {
    const context = yield* Effect.context<AllocationRepository | OrgApi | Today>();
    return {
      termsChange: (employeeId, terms) =>
        termsChangeImpact(employeeId, terms).pipe(Effect.provide(context)),
      holidayAdded: (holidayDate) => holidayAddedImpact(holidayDate).pipe(Effect.provide(context)),
    };
  }),
);
