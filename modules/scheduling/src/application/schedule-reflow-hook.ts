import { type EmployeeId, Today, type UserId } from '@arv/kernel';
import { type EmployeeTerms, type OrgApi, type ScheduleChange, ScheduleReflowHook } from '@arv/org';
import type { ProjectsApi } from '@arv/projects';
import { Effect, Layer } from 'effect';
import type { IsoDate } from '../domain/allocation';
import type { EmploymentTerms } from '../domain/capacity';
import { type AllocationWrite, recalculateQueue } from '../domain/effort-allocation';
import { termsOf } from './allocations/context';
import {
  calendarOf,
  type EventQueue,
  type EventQueues,
  eventContext,
  loadEventQueues,
  movesOf,
  storeEventWrites,
  withTrimAt,
} from './allocations/events';
import {
  type AllocationHistoryRepository,
  AllocationRepository,
  type TimeEntryRepository,
} from './ports';

const employmentTerms = (terms: EmployeeTerms): EmploymentTerms => ({
  contractMinutes: terms.contractMinutes,
  workingDays: terms.workingDays,
  employmentStart: terms.employmentStart,
  employmentEnd: terms.employmentEnd,
});

/** The holiday list with `date` on it (`true`) or off it. */
const withHoliday = (holidays: ReadonlySet<IsoDate>, date: IsoDate, on: boolean) => {
  const next = new Set(holidays);
  if (on) next.add(date);
  else next.delete(date);
  return next;
};

/**
 * Who `change` can move and from which day: a holiday moves the people with work laid out on or
 * after it, from that day (never before today, D-08; one before today moves nothing); a terms
 * change moves that person from today.
 */
const scopeOf = (change: ScheduleChange, today: IsoDate) =>
  Effect.gen(function* () {
    if (change.kind === 'terms_changed') {
      return { floor: today, employeeIds: [change.employeeId] as ReadonlyArray<EmployeeId> };
    }
    if (change.holidayDate < today) return { floor: today, employeeIds: [] };
    const employeeIds = yield* (yield* AllocationRepository).employeesWithWorkFrom(
      change.holidayDate,
    );
    return { floor: change.holidayDate, employeeIds };
  });

/** An employment end that is new or earlier than before: the work past it is trimmed (D-17). */
const newEmploymentEnd = (change: ScheduleChange): IsoDate | null => {
  if (change.kind !== 'terms_changed') return null;
  const before = change.before.employmentEnd;
  const after = change.after.employmentEnd;
  return after !== null && (before === null || after < before) ? after : null;
};

/**
 * One person's writes for `change`: the work queue laid out again from `floor` over the calendar
 * after the change (estimates kept, moved allocations `reflowed`, D-07, D-08), then cut at a new
 * employment end (`trimmed`, D-17). Overflow past the employment end or a project's close date is
 * saved; reads mark it needs attention (AC-08).
 */
const personWrites = (
  queues: EventQueues,
  person: EventQueue,
  change: ScheduleChange,
  floor: IsoDate,
): ReadonlyArray<AllocationWrite> => {
  if (person.work.length === 0) return [];
  const current = termsOf(person.resource);
  const start = person.resource.workingDayStart;
  // The reserve is org's, the same before and after a change of terms (working-day-lunch ADR-0001).
  const reserve = person.resource.reserveMinutes;
  const sides =
    change.kind === 'terms_changed'
      ? {
          before: calendarOf(
            employmentTerms(change.before),
            change.before.workingDayStart,
            reserve,
            queues.holidays,
            person.leave,
          ),
          after: calendarOf(
            employmentTerms(change.after),
            change.after.workingDayStart,
            reserve,
            queues.holidays,
            person.leave,
          ),
        }
      : {
          before: calendarOf(
            current,
            start,
            reserve,
            withHoliday(queues.holidays, change.holidayDate, change.kind === 'holiday_removed'),
            person.leave,
          ),
          after: calendarOf(
            current,
            start,
            reserve,
            withHoliday(queues.holidays, change.holidayDate, change.kind === 'holiday_added'),
            person.leave,
          ),
        };
  const reflow = recalculateQueue(
    person.work,
    sides.before,
    floor,
    eventContext(queues, person.employeeId, sides.after),
  );
  // `recalculateQueue` cannot fail.
  const writes = reflow._tag === 'Right' ? reflow.right.writes : [];
  const end = newEmploymentEnd(change);
  return end === null ? writes : withTrimAt(person.work, writes, end, queues.today);
};

/** Every write `change` asks for, read under the people's locks when `lock`. */
const writesFor = (change: ScheduleChange, lock: boolean) =>
  Effect.gen(function* () {
    const today = yield* (yield* Today).date;
    const { floor, employeeIds } = yield* scopeOf(change, today);
    const queues = yield* loadEventQueues(employeeIds, today, lock);
    return queues.people.flatMap((person) => personWrites(queues, person, change, floor));
  });

/**
 * schedule-effort-allocations T09: what `change` would move — how many allocations of how many
 * people. Read-only; takes no lock.
 */
export const previewScheduleChange = (change: ScheduleChange) =>
  Effect.map(writesFor(change, false), movesOf);

/**
 * schedule-effort-allocations D-07, D-08, D-17, AC-07, AC-08: lays the work `change` affects out
 * again from today on (a holiday: from its date) under the people's locks, trims at a new
 * employment end, and stores every write with its history entry attributed to `changedBy`, in a
 * few batched statements. Opens no transaction of its own: called inside org's `UnitOfWork`, it
 * commits or rolls back with the holiday or the terms. The people a holiday moves are those with
 * work on or after it when the hook runs; work another save adds for someone else meanwhile is
 * laid out over the new list by that save.
 */
export const applyScheduleChange = (change: ScheduleChange, changedBy: UserId) =>
  Effect.gen(function* () {
    const writes = yield* writesFor(change, true);
    yield* storeEventWrites(writes, changedBy);
    return movesOf(writes);
  });

/**
 * Scheduling's `ScheduleReflowHook` for org (ADR-0007), wired by the host. Captures the
 * repositories, the org and projects facades and `Today` when built, so the port's methods need
 * nothing; their reads and writes join the caller's open `UnitOfWork`.
 */
export const ScheduleReflowHookLive = Layer.effect(
  ScheduleReflowHook,
  Effect.gen(function* () {
    const context = yield* Effect.context<
      | AllocationRepository
      | AllocationHistoryRepository
      | TimeEntryRepository
      | OrgApi
      | ProjectsApi
      | Today
    >();
    return {
      preview: (change) => previewScheduleChange(change).pipe(Effect.provide(context)),
      apply: (change, changedBy) =>
        applyScheduleChange(change, changedBy).pipe(Effect.provide(context)),
    };
  }),
);
