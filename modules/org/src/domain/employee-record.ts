import { EmployeeId, UserId } from '@arv/kernel';
import { Either, Schema } from 'effect';
import {
  CalendarDate,
  DEFAULT_WORKING_DAYS,
  type IsoWeekday,
  normaliseWorkingDays,
  WorkingDays,
} from './calendar';
import {
  ContractHoursOutOfRange,
  type EmployeeRecordRuleViolation,
  EmploymentEndsBeforeStart,
  InvalidEmployeeRecord,
  NoWorkingDay,
  WorkingDayEndsAfterMidnight,
  WorkingDayStartOffQuarterHour,
} from './errors';
import { trimmedName } from './name';
import { TeamId } from './team';

export const EMPLOYEE_NAME_MAX_LENGTH = 200;

/** Contract hours are stored as minutes per week (ADR-0009); at most 60 hours (AC-20). */
export const MAX_CONTRACT_MINUTES = 60 * 60;

/** A whole number of minutes per week, above 0 and at most 3600 (60 hours, AC-20). */
export const ContractMinutes = Schema.Int.pipe(
  Schema.greaterThan(0),
  Schema.lessThanOrEqualTo(MAX_CONTRACT_MINUTES),
);

/** Minutes in a day: 1440 = 24:00, the latest a working day may end (AC-27b). */
export const MINUTES_PER_DAY = 24 * 60;

/** The working-day start moves in 15-minute steps (AC-27b). */
export const WORKING_DAY_START_STEP = 15;

/**
 * The latest working-day start: 23:45, the last 15-minute step before midnight. A start at 24:00
 * would put the whole working day on the next calendar day.
 */
export const MAX_WORKING_DAY_START = MINUTES_PER_DAY - WORKING_DAY_START_STEP;

/**
 * The reserve hour every working day gets on top of the daily capacity (working-day-lunch
 * ADR-0001 B1): the window is start + capacity + 60. Not blocked, the same for everyone; the
 * capacity (the norm) stays contract hours ÷ working days.
 */
export const WORKING_DAY_RESERVE_MINUTES = 60;

/** A new employee record starts its working day at 09:00 unless set otherwise (AC-27). */
export const DEFAULT_WORKING_DAY_START = 9 * 60;

/**
 * The working-day start, in minutes from midnight in the company time zone (ADR-0002): a whole
 * number on a 15-minute step from 0 (00:00) to 1425 (23:45). Narrower than the contract's
 * `MinuteOfDay` (0–1440), which is shared with allocation ends that may be 24:00; the cap is a
 * domain rule.
 */
export const WorkingDayStart = Schema.Int.pipe(
  Schema.between(0, MAX_WORKING_DAY_START),
  Schema.multipleOf(WORKING_DAY_START_STEP),
);

/** An employee's full name: trimmed, non-empty, at most 200 characters. Decoding trims. */
export const EmployeeName = trimmedName(EMPLOYEE_NAME_MAX_LENGTH, 'EmployeeName');
export type EmployeeName = typeof EmployeeName.Type;

/** The terms that decide capacity (AC-19). Missing contract hours or start = incomplete (AC-06). */
export interface EmployeeTerms {
  readonly contractMinutes: number | null;
  readonly workingDays: ReadonlyArray<IsoWeekday>;
  readonly employmentStart: CalendarDate | null;
  readonly employmentEnd: CalendarDate | null;
  /** Minutes from midnight; the working window is start + daily capacity + the reserve hour. */
  readonly workingDayStart: number;
}

/**
 * Terms as entered; working days left out default to Monday–Friday (AC-06), a working-day start
 * left out to 09:00 (AC-27).
 */
export interface EmployeeTermsInput {
  readonly contractMinutes: number | null;
  readonly workingDays?: ReadonlyArray<IsoWeekday> | undefined;
  readonly employmentStart: CalendarDate | null;
  readonly employmentEnd: CalendarDate | null;
  readonly workingDayStart?: number | undefined;
}

/**
 * Where the working window ends (AC-27, working-day-lunch ADR-0001 B1): the start plus the daily
 * capacity, contract minutes ÷ working days, plus the reserve hour. Computed, never stored
 * (ADR-0002), and exact, so it may fall off a 15-minute step for part-timers (6 h 24 min from
 * 09:00 ends at 16:24). `null` without contract hours or working days, when the daily capacity is
 * unknown (AC-06). Not cut at 24:00: a stored record past the AC-27b check reads past midnight,
 * scheduling cuts its window.
 */
export const workingDayEnd = (
  terms: Pick<EmployeeTerms, 'contractMinutes' | 'workingDays' | 'workingDayStart'>,
): number | null => {
  const days = new Set(terms.workingDays).size;
  if (terms.contractMinutes === null || days === 0) return null;
  return terms.workingDayStart + terms.contractMinutes / days + WORKING_DAY_RESERVE_MINUTES;
};

/** What decides a record's working hours: its start, contract hours and working days (AC-27). */
export type WorkingHoursTerms = Pick<
  EmployeeTerms,
  'workingDayStart' | 'contractMinutes' | 'workingDays'
>;

/** On an edit: the start, contract hours and working days are all the stored ones. */
const hoursUnchanged = (stored: WorkingHoursTerms | undefined, next: WorkingHoursTerms) =>
  stored !== undefined &&
  stored.workingDayStart === next.workingDayStart &&
  stored.contractMinutes === next.contractMinutes &&
  normaliseWorkingDays(stored.workingDays).join() === next.workingDays.join();

/**
 * The AC-27b rules on the working-day start: on a 15-minute step between 00:00 and 23:45, and
 * the window (start + daily capacity + the reserve hour, working-day-lunch AC-10) ending by
 * 24:00. The end rule needs the daily capacity, so it is skipped when that is unknown (no contract hours, AC-06) or the contract hours or working days already
 * break an AC-20 rule. On an edit it is also skipped while the start, contract hours and working
 * days all stay as stored (T14 review, settled in T18): records saved before stage 3 were given
 * 09:00, so one working more than 15 h a day already ends after 24:00 and must still take a
 * rename, a team move or an employment-date change. Changing any of the three re-checks it. The
 * same skip keeps records saved before the reserve hour (ending 23:00–24:00 by capacity) saving
 * unchanged (working-day-lunch open question 3).
 */
const workingDayStartViolations = (
  workingDayStart: number,
  contractMinutes: number | null,
  workingDays: ReadonlyArray<IsoWeekday>,
  stored: WorkingHoursTerms | undefined,
): EmployeeRecordRuleViolation[] => {
  if (!Schema.is(WorkingDayStart)(workingDayStart)) {
    return [new WorkingDayStartOffQuarterHour({ workingDayStart })];
  }
  if (
    hoursUnchanged(stored, { workingDayStart, contractMinutes, workingDays }) ||
    contractMinutes === null ||
    !Schema.is(ContractMinutes)(contractMinutes) ||
    workingDays.length === 0
  ) {
    return [];
  }
  // start + contract ÷ days + reserve ≤ 1440, compared in whole minutes × days so no rounding
  // decides the boundary.
  const days = workingDays.length;
  if (
    workingDayStart * days + contractMinutes + WORKING_DAY_RESERVE_MINUTES * days <=
    MINUTES_PER_DAY * days
  ) {
    return [];
  }
  const end = workingDayEnd({ contractMinutes, workingDays, workingDayStart }) ?? workingDayStart;
  return [new WorkingDayEndsAfterMidnight({ workingDayStart, workingDayEnd: end })];
};

/**
 * Checks the AC-20 rules — contract hours above 0 and at most 60 a week (in whole minutes), at
 * least one working day, end not before start — and the AC-27b rules on the working-day start, and
 * reports every rule broken at once. On success the terms come back normalised: working days
 * defaulted and sorted without repeats, the working-day start defaulted to 09:00. Missing
 * contract hours or start date are allowed; they make the record incomplete (AC-06), not invalid.
 * On an edit, `stored` is the record's current working-hours terms: while none of them changes,
 * «ends by 24:00» is not re-checked.
 */
export const validateEmployeeTerms = (
  input: EmployeeTermsInput,
  stored?: WorkingHoursTerms,
): Either.Either<EmployeeTerms, InvalidEmployeeRecord> => {
  const workingDays = normaliseWorkingDays(input.workingDays ?? DEFAULT_WORKING_DAYS);
  const { contractMinutes, employmentStart, employmentEnd } = input;
  const workingDayStart = input.workingDayStart ?? DEFAULT_WORKING_DAY_START;
  const violations: EmployeeRecordRuleViolation[] = [];
  if (contractMinutes !== null && !Schema.is(ContractMinutes)(contractMinutes)) {
    violations.push(new ContractHoursOutOfRange({ contractMinutes }));
  }
  if (workingDays.length === 0) violations.push(new NoWorkingDay());
  if (employmentStart !== null && employmentEnd !== null && employmentEnd < employmentStart) {
    violations.push(new EmploymentEndsBeforeStart({ employmentStart, employmentEnd }));
  }
  violations.push(
    ...workingDayStartViolations(workingDayStart, contractMinutes, workingDays, stored),
  );
  const [first, ...rest] = violations;
  return first === undefined
    ? Either.right({
        contractMinutes,
        workingDays,
        employmentStart,
        employmentEnd,
        workingDayStart,
      })
    : Either.left(new InvalidEmployeeRecord({ violations: [first, ...rest] }));
};

/**
 * AC-06: capacity is unknown without contract hours or a start date, so the resource is marked
 * «incomplete record» and left off the free list. Working days and team never make it incomplete.
 */
export const isIncomplete = (
  terms: Pick<EmployeeTerms, 'contractMinutes' | 'employmentStart'>,
): boolean => terms.contractMinutes === null || terms.employmentStart === null;

/**
 * The intranet's shared record of an employee (sad glossary), owned by `org`. Its terms are not
 * effective-dated: a change rewrites capacity for every week (data-model, 2026-10-30 decision).
 */
export class EmployeeRecord extends Schema.Class<EmployeeRecord>('EmployeeRecord')({
  id: EmployeeId,
  fullName: Schema.String,
  /** The linked intranet login (identity user); one login → one record (AC-19b). */
  userId: Schema.NullOr(UserId),
  /** No team = grouped under «no team» (AC-06). */
  teamId: Schema.NullOr(TeamId),
  contractMinutes: Schema.NullOr(ContractMinutes),
  workingDays: WorkingDays,
  employmentStart: Schema.NullOr(CalendarDate),
  employmentEnd: Schema.NullOr(CalendarDate),
  /**
   * Minutes from midnight, 09:00 on a new record (AC-27). The step is held here; «ends by 24:00»
   * spans fields and is checked by `validateEmployeeTerms` (AC-27b).
   */
  workingDayStart: WorkingDayStart,
  /** Optimistic concurrency (sad §8); 1 on insert. */
  version: Schema.Int.pipe(Schema.positive()),
  lastChangedBy: UserId,
  lastChangedAt: Schema.DateFromSelf,
  createdAt: Schema.DateFromSelf,
}) {
  /** AC-06: no contract hours or no start date yet. */
  get isIncomplete(): boolean {
    return isIncomplete(this);
  }

  /** Start + daily capacity (AC-27); `null` without contract hours. Computed, never stored. */
  get workingDayEnd(): number | null {
    return workingDayEnd(this);
  }
}

/**
 * `org.version_conflict`: the record changed since the form was opened. Carries the current
 * values, including who changed them (sad §8, flow 9). Lives here, not in `errors.ts`, because it
 * embeds the entity.
 */
export class EmployeeRecordVersionConflict extends Schema.TaggedError<EmployeeRecordVersionConflict>()(
  'EmployeeRecordVersionConflict',
  { current: EmployeeRecord },
) {}

/** Succeeds with `record` only when it is still at the `expected` version the edit started from. */
export const checkVersion = (
  record: EmployeeRecord,
  expected: number,
): Either.Either<EmployeeRecord, EmployeeRecordVersionConflict> =>
  record.version === expected
    ? Either.right(record)
    : Either.left(new EmployeeRecordVersionConflict({ current: record }));
