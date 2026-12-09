import {
  type EmployeeRecord,
  type ReflowPreview,
  WORKING_DAY_START_RULE,
} from '@arv/contracts/org';

/** The permission that shows «People» in the navigation and opens the employee records (AC-22). */
export const MANAGE_EMPLOYEE_RECORDS = 'org:manage-employee-records';

/** What the selects post for «No team» / «Not linked». */
export const NONE = 'none';

/** An intranet account a record can be linked to (from the access list). */
export type Login = { readonly id: string; readonly name: string; readonly email: string };

/** The inputs of the record form, as the action names them when a refusal belongs under one. */
export type RecordField =
  | 'fullName'
  | 'teamId'
  | 'contractHours'
  | 'workingDays'
  | 'workingDayStart'
  | 'employmentStart'
  | 'employmentEnd'
  | 'userId';

export type FieldErrors = Partial<Record<RecordField, string>>;

/**
 * What a holiday or terms change would move, as the confirm says it (schedule-effort-allocations
 * D-07, T21): «5 allocations of 2 people will move».
 */
export const reflowText = ({ allocations, people }: ReflowPreview) =>
  `${allocations} allocation${allocations === 1 ? '' : 's'} of ${people} ${
    people === 1 ? 'person' : 'people'
  } will move`;

/** What the employee-record action answers the dialog. */
export type EmployeeRecordActionResult =
  | {
      readonly ok: true;
      readonly id: string;
      readonly fullName: string;
      /** Set when the save gave the record an end date, for the needing-attention note (AC-21). */
      readonly employmentEnd: string | null;
    }
  /** Rule errors under their fields (AC-20, AC-19b); `error` when one belongs to no field. */
  | {
      readonly ok: false;
      readonly kind: 'invalid';
      readonly fieldErrors: FieldErrors;
      readonly error?: string;
    }
  /** Nothing saved: this much scheduled work would move; resubmit with `confirm` (AC-19c, T21). */
  | { readonly ok: false; readonly kind: 'confirm'; readonly reflow: ReflowPreview }
  /** Someone saved the record meanwhile; `current` is what they saved (sad §8 Concurrency). */
  | {
      readonly ok: false;
      readonly kind: 'conflict';
      readonly error: string;
      readonly current: EmployeeRecord;
    }
  | { readonly ok: false; readonly kind: 'error'; readonly error: string };

/** The rule messages the design uses (AC-20, AC-19b). */
export const RULE_MESSAGE = {
  fullName: 'Enter a full name',
  contractHours: 'Contract hours must be more than 0 and at most 60',
  workingDays: 'Select at least one working day',
  workingDayStart: WORKING_DAY_START_RULE,
  endBeforeStart: 'End date is before start date',
  date: 'Enter a date as YYYY-MM-DD',
  loginLinked: (holder: string) => `This login is already linked to ${holder}.`,
  loginGone: 'This login is no longer on the access list.',
  teamGone: 'This team no longer exists.',
} as const;

/** ISO weekdays, 1 = Monday … 7 = Sunday, with the labels the form and the list use. */
export const WEEKDAYS = [
  { day: 1, short: 'Mon', letter: 'M' },
  { day: 2, short: 'Tue', letter: 'T' },
  { day: 3, short: 'Wed', letter: 'W' },
  { day: 4, short: 'Thu', letter: 'T' },
  { day: 5, short: 'Fri', letter: 'F' },
  { day: 6, short: 'Sat', letter: 'S' },
  { day: 7, short: 'Sun', letter: 'S' },
] as const;

/** A new record's working-day start unless set otherwise: 09:00 (schedule-daily-view AC-27). */
export const DEFAULT_WORKING_DAY_START = 540;

/** The working-day starts the form offers: every 15-minute step from 00:00 to 23:45 (AC-27b). */
export const WORKING_DAY_STARTS: ReadonlyArray<number> = Array.from(
  { length: 96 },
  (_, step) => step * 15,
);

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Minutes from midnight as a clock: 540 → «09:00», 1440 → «24:00». An end off a whole minute keeps
 * its seconds («12:34:17»), so working hours are shown exactly (AC-27b).
 */
export function clockText(minute: number): string {
  const seconds = Math.round(minute * 60);
  const hh = Math.floor(seconds / 3600);
  const mm = Math.floor((seconds % 3600) / 60);
  const ss = seconds % 60;
  return ss === 0 ? `${pad(hh)}:${pad(mm)}` : `${pad(hh)}:${pad(mm)}:${pad(ss)}`;
}

/** «09:00» → 540; null when it is not a clock time. */
export function parseClock(raw: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const minutes = Number(match[2]);
  const minute = Number(match[1]) * 60 + minutes;
  return minutes < 60 && minute <= 24 * 60 ? minute : null;
}

/**
 * The reserve hour every working day gets on top of the daily capacity (working-day-lunch
 * ADR-0001 B1). Org owns it; the web needs it only for the live hint of unsaved hours.
 */
export const WORKING_DAY_RESERVE_MINUTES = 60;

/** A span of the day as clocks, exact: «09:00–18:00», «09:00–16:24» (AC-27b). */
export const clockSpanText = (startMinute: number, endMinute: number) =>
  `${clockText(startMinute)}–${clockText(endMinute)}`;

/**
 * Working hours of hours not yet saved (the form's live hint): the start plus the daily capacity
 * plus the reserve hour, exact, cut at 24:00 — «09:00–18:00» for 40h / 5, «09:00–14:00» for
 * 20h / 5, «09:00–16:24» for 6 h 24 min (AC-27, AC-27b; working-day-lunch AC-01). A saved record
 * reads its end from the api (`workingDayEndMinute`) through `clockSpanText`.
 */
export const workingHoursText = (startMinute: number, dailyMinutes: number) =>
  clockSpanText(
    startMinute,
    Math.min(24 * 60, startMinute + dailyMinutes + WORKING_DAY_RESERVE_MINUTES),
  );

/** Hours with at most two decimals and no trailing zeros: 2400 min → «40», 450 → «7.5». */
export const hoursOf = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100);

/** Working days as runs: [1,2,3,5] → «Mon–Wed, Fri». */
export function workingDaysText(days: ReadonlyArray<number>): string {
  const [first, ...rest] = [...days].sort((a, b) => a - b);
  if (first === undefined) return 'No working days';
  const label = (day: number) => WEEKDAYS[day - 1]?.short ?? String(day);
  const runs: string[] = [];
  let start = first;
  let prev = first;
  for (const day of [...rest, Number.NaN]) {
    if (day === prev + 1) {
      prev = day;
      continue;
    }
    runs.push(start === prev ? label(start) : `${label(start)}–${label(prev)}`);
    start = day;
    prev = day;
  }
  return runs.join(', ');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A business date for reading: «2026-12-15» → «15 Dec 2026». */
export function dateText(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** Up to two initials for the avatar: «Olena Kovalenko» → «OK». */
export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');

/** The part of a login's address before the @, as the list shows it. */
export const loginName = (login: Login) => login.email.split('@')[0] ?? login.email;
