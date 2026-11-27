import {
  type EmployeeRecord,
  type ResourceWeekOver,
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

/** An overbooked day of a listed week after the change, in minutes («Thu 24 Dec (+4h)»). */
export type OverbookedDay = {
  readonly date: string;
  readonly capacityMinutes: number;
  readonly allocatedMinutes: number;
  readonly overMinutes: number;
};

/** A booked day the change takes out of a listed week («Fri 27 Nov — no longer a working day»). */
export type LostDay = {
  readonly date: string;
  readonly reason: 'public_holiday' | 'not_a_working_day';
  /** Booked on it before the change. */
  readonly bookedMinutes: number;
};

/**
 * A resource-week the change would overbook or make worse (AC-19c; schedule-daily-view AC-07), ready
 * to list (design V3): its own hours over (0 when only its days are) and its overbooked days; and,
 * for a caller who may see employment ends, allocated of capacity after the change, the days'
 * figures and the booked days it stops working. The holiday confirm leaves those out for anyone
 * else (QG-2), all four together.
 */
export type OverbookedWeek = {
  /** Two employees may share a name; the id tells their rows apart. */
  readonly employeeId: string;
  readonly employeeName: string;
  readonly weekStart: string;
  readonly allocatedMinutes?: number;
  readonly capacityMinutes?: number;
  readonly overMinutes: number;
  readonly overbookedDays: ReadonlyArray<string>;
  readonly daysOver?: ReadonlyArray<OverbookedDay>;
  readonly daysLost?: ReadonlyArray<LostDay>;
};

/** A week of the api's capacity impact as the confirm lists it (AC-19c, AC-27). */
export const overbookedWeekOf = ({ employee, ...week }: ResourceWeekOver): OverbookedWeek => ({
  employeeId: employee.id,
  employeeName: employee.fullName,
  ...week,
});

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
  /** Nothing saved: these weeks would become overbooked; resubmit with `confirm` (AC-19c). */
  | { readonly ok: false; readonly kind: 'confirm'; readonly weeks: ReadonlyArray<OverbookedWeek> }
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

/** Working hours: the start plus the daily capacity, exact — «09:00–15:24» for 6 h 24 min (AC-27, AC-27b). */
export const workingHoursText = (startMinute: number, dailyMinutes: number) =>
  `${clockText(startMinute)}–${clockText(startMinute + dailyMinutes)}`;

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

/** A week by its Monday: «W48 · 23 Nov» (ISO week number). */
export function weekLabel(monday: string): string {
  const date = new Date(`${monday}T00:00:00Z`);
  const thursday = new Date(date.getTime() + 3 * 86_400_000);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `W${week} · ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/**
 * A listed week's own hours over («+8h»), or null when only its days are over — a week within its
 * capacity never reads «+0h» (schedule-daily-view AC-07).
 */
export const weekOverHours = (week: OverbookedWeek): string | null =>
  week.overMinutes > 0 ? `+${hoursOf(week.overMinutes)}h` : null;

/** «Fri 27 Nov». */
const dayText = (iso: string) => {
  const date = new Date(`${iso}T00:00:00Z`);
  const weekday = WEEKDAYS[(date.getUTCDay() + 6) % 7]?.short ?? '';
  return `${weekday} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
};

/** A listed week's allocated of capacity after the change: «36/32» (design V3); null when withheld. */
export const weekAllocatedText = (week: OverbookedWeek): string | null =>
  week.allocatedMinutes === undefined || week.capacityMinutes === undefined
    ? null
    : `${hoursOf(week.allocatedMinutes)}/${hoursOf(week.capacityMinutes)}`;

/** One line under «Overbooked days»: a day over, or a booked day the change takes away. */
export type DayNote = {
  readonly date: string;
  readonly kind: 'over' | 'lost';
  readonly text: string;
};

const LOST_REASON: Record<LostDay['reason'], string> = {
  public_holiday: 'public holiday',
  not_a_working_day: 'no longer a working day',
};

/**
 * A listed week's per-day notes in date order (design V3 EmployeeImpactDay, HolidayImpactDay):
 * «Thu 24 Dec (+4h)» for a day that would become overbooked, and «Fri 27 Nov — no longer a working
 * day, 8h booked» for a booked day the change takes out of the week. Without the figures, just
 * the overbooked days' dates.
 */
export const weekDayNotes = (week: OverbookedWeek): ReadonlyArray<DayNote> => {
  const over = new Map((week.daysOver ?? []).map((day) => [day.date, day.overMinutes]));
  const notes: DayNote[] = [
    ...week.overbookedDays.map((date): DayNote => {
      const minutes = over.get(date);
      return {
        date,
        kind: 'over',
        text: minutes === undefined ? dayText(date) : `${dayText(date)} (+${hoursOf(minutes)}h)`,
      };
    }),
    ...(week.daysLost ?? []).map(
      (day): DayNote => ({
        date: day.date,
        kind: 'lost',
        text: `${dayText(day.date)} — ${LOST_REASON[day.reason]}, ${hoursOf(day.bookedMinutes)}h booked`,
      }),
    ),
  ];
  return notes.sort((a, b) => a.date.localeCompare(b.date));
};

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
