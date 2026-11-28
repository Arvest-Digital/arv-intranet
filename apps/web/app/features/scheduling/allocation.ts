import type { AllocationRule, BoardAllocation } from '@arv/contracts/scheduling';
import { addDays, dayMonth, hours, isIsoDate, weekdayIndex, weekdayShort } from './board';

// The allocation dialog's model (T41): what the board action answers, the field errors it maps the
// api's rule violations to (AC-09, AC-09b, AC-13, AC-21b), and the values the form opens with.

/** The fields a refusal can sit under. */
export type AllocationField = 'employeeId' | 'projectId' | 'startsOn' | 'endsOn' | 'time';
export type FieldErrors = Partial<Record<AllocationField, ReadonlyArray<string>>>;

/** A day the save would overbook or make worse (schedule-daily-view AC-06), in exact minutes. */
export type OverDay = {
  readonly date: string;
  readonly capacityMinutes: number;
  readonly allocatedMinutes: number;
  readonly overMinutes: number;
};

/**
 * A week the save would overbook or make worse (AC-10; schedule-daily-view AC-06), in exact minutes.
 * `overMinutes` is 0 when only its days are over («40/40»); `overbookedDays` names them.
 * `allocatedMinutes` = `existingMinutes` + `changeMinutes` (this change), for the availability
 * chart (design V3).
 */
export type OverWeek = {
  readonly weekStart: string;
  readonly capacityMinutes: number;
  readonly allocatedMinutes: number;
  readonly overMinutes: number;
  readonly overbookedDays: ReadonlyArray<string>;
  readonly existingMinutes: number;
  readonly changeMinutes: number;
};

/** A work allocation with hours on leave days (AC-15). */
export type OnLeave = {
  readonly projectId: string;
  readonly projectName: string;
  readonly days: ReadonlyArray<string>;
};

/**
 * A time overlap the save creates or lengthens (schedule-daily-view AC-25): the resource is booked
 * twice on `date` from `startMinute` to `endMinute`, on both projects named.
 */
export type Overlap = {
  readonly date: string;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly projects: readonly [string, string];
};

/** An allocation's values as the conflict view compares them (AC-07b). */
export type AllocationValues = {
  readonly projectName: string;
  readonly startsOn: string;
  readonly endsOn: string;
  /** The daily interval in minutes from midnight; both null for leave (schedule-daily-view AC-23). */
  readonly startsAtMinute: number | null;
  readonly endsAtMinute: number | null;
};

/** What the board's allocation action answers the dialog. */
export type AllocationActionResult =
  | {
      readonly ok: true;
      readonly intent: 'create' | 'change' | 'leave';
      readonly allocationId: string;
    }
  | {
      readonly ok: true;
      readonly intent: 'remove';
      readonly outcome: 'ended' | 'deleted';
      readonly endsOn: string | null;
    }
  /** Broken rules, each under its field (AC-09, AC-13); `error` for one that has no field. */
  | {
      readonly ok: false;
      readonly kind: 'invalid';
      readonly fieldErrors: FieldErrors;
      readonly error?: string;
    }
  /**
   * Nothing saved: these days and weeks would be overbooked, or these times booked twice
   * (schedule-daily-view AC-25); resubmit with `confirm` (AC-10, ADR-0010).
   */
  | {
      readonly ok: false;
      readonly kind: 'confirm';
      readonly days: ReadonlyArray<OverDay>;
      readonly weeks: ReadonlyArray<OverWeek>;
      readonly onLeave: ReadonlyArray<OnLeave>;
      readonly overlaps: ReadonlyArray<Overlap>;
    }
  /** Nothing saved: someone else changed it meanwhile; these are its current values (AC-07b). */
  | {
      readonly ok: false;
      readonly kind: 'conflict';
      readonly message: string;
      readonly version: number;
      readonly changedBy: string;
      readonly changedAt: string;
      readonly current: AllocationValues;
    }
  /** The project is closed (AC-11), the permission is missing (AC-12), it is gone, … */
  | { readonly ok: false; readonly kind: 'error'; readonly error: string };

export const ALLOCATION_MESSAGE = {
  employee: 'Choose a person',
  project: 'Choose an open project',
  leaveType: 'Choose a leave type',
  date: 'Enter a date as YYYY-MM-DD',
  time: 'Enter the start and end time as HH:MM',
  /** Until the start + estimate form (schedule-effort-allocations T14). */
  startedNotEditable: 'A started allocation cannot be changed from this form yet.',
  /** AC-09, schedule-daily-view AC-24: the rules the input breaks, in the user's words. */
  rules: {
    end_before_start: 'End date is before start date',
    hours_over_24_per_day: 'More than 24h per day',
    interval_end_not_after_start: 'The end must be after the start',
    interval_off_quarter_hour: 'Times go in 15-minute steps',
    starts_before_today: 'Past plans are not rewritten — choose a start date from today.',
    ends_before_today: 'This allocation has ended. Past plans are not rewritten.',
    not_a_leave_project: 'Leave is booked with «Book leave».',
    interval_on_leave: 'Leave takes no time of day — book it with «Book leave».',
  } satisfies Partial<Record<AllocationRule, string>>,
  /** AC-13: naming the last date the resource can be allocated. */
  outsideEmployment: (last: string | null) =>
    last
      ? `The range ends after the employment period — the last date to allocate is ${longDate(last)}.`
      : 'The range falls outside the employment period.',
  pastClose: (last: string | null) =>
    last
      ? `The project closes after ${longDate(last)} — end the allocation by then.`
      : 'The range runs past the project’s close date.',
  /** AC-11. */
  closed: (project: string) =>
    `${project} is closed and accepts no new, changed or removed allocations.`,
  /** AC-12. */
  forbidden: 'You lack the permission to edit allocations. Nothing was changed.',
  gone: 'This allocation no longer exists. Close the dialog to see the current board.',
} as const;

/** Where each broken rule is shown. */
const RULE_FIELD: Record<AllocationRule, AllocationField> = {
  end_before_start: 'endsOn',
  hours_over_24_per_day: 'time',
  interval_end_not_after_start: 'time',
  interval_off_quarter_hour: 'time',
  starts_before_today: 'startsOn',
  ends_before_today: 'endsOn',
  outside_employment_period: 'endsOn',
  past_project_close_date: 'endsOn',
  close_date_before_today: 'endsOn',
  not_a_leave_project: 'projectId',
  interval_on_leave: 'projectId',
};

/** Every broken rule under its field, with the last bookable date where it names one (AC-09, AC-13). */
export function ruleErrors(
  rules: ReadonlyArray<AllocationRule>,
  lastBookableDate: string | null,
): FieldErrors {
  const errors: Partial<Record<AllocationField, string[]>> = {};
  for (const rule of rules) {
    const message =
      rule === 'outside_employment_period'
        ? ALLOCATION_MESSAGE.outsideEmployment(lastBookableDate)
        : rule === 'past_project_close_date' || rule === 'close_date_before_today'
          ? ALLOCATION_MESSAGE.pastClose(lastBookableDate)
          : ALLOCATION_MESSAGE.rules[rule];
    const field = RULE_FIELD[rule];
    const list = errors[field] ?? [];
    if (!list.includes(message)) list.push(message);
    errors[field] = list;
  }
  return errors;
}

/** «09:00» → 540; «24:00» → 1440 (schedule-daily-view ADR-0002). Null when it is not a time. */
export function parseClock(raw: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return Number(match[2]) < 60 && minute <= 24 * 60 ? minute : null;
}

/** 540 → «09:00»; 1440 → «24:00». */
export const clockText = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** The quarter hours of a day, «00:00» to «24:00» (schedule-daily-view ADR-0002). */
const QUARTER_HOURS = Array.from({ length: 97 }, (_, i) => clockText(i * 15));
/** The starts the form offers: «00:00» to «23:45», in 15-minute steps (AC-23). */
export const START_TIMES: ReadonlyArray<string> = QUARTER_HOURS.slice(0, -1);
/** The ends the form offers: «00:15» to «24:00», in 15-minute steps (AC-23). */
export const END_TIMES: ReadonlyArray<string> = QUARTER_HOURS.slice(1);

/**
 * The form's daily start and end, checked as the api will (schedule-daily-view AC-24); minutes
 * from midnight when they pass.
 */
export function parseTimes(
  start: string,
  end: string,
):
  | { ok: true; startsAtMinute: number; endsAtMinute: number }
  | { ok: false; errors: ReadonlyArray<string> } {
  const startsAtMinute = parseClock(start);
  const endsAtMinute = parseClock(end);
  if (startsAtMinute === null || endsAtMinute === null) {
    return { ok: false, errors: [ALLOCATION_MESSAGE.time] };
  }
  const errors: string[] = [];
  if (endsAtMinute <= startsAtMinute) {
    errors.push(ALLOCATION_MESSAGE.rules.interval_end_not_after_start);
  }
  if (startsAtMinute % 15 !== 0 || endsAtMinute % 15 !== 0) {
    errors.push(ALLOCATION_MESSAGE.rules.interval_off_quarter_hour);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, startsAtMinute, endsAtMinute };
}

/** Monday to Friday from `startsOn` to `endsOn` (a year at most: longer is the api's to refuse). */
export function weekdayCount(startsOn: string, endsOn: string): number {
  let count = 0;
  for (let day = startsOn, n = 0; day <= endsOn && n < 366; day = addDays(day, 1), n += 1) {
    if (weekdayIndex(day) < 5) count += 1;
  }
  return count;
}

/**
 * What the form's daily time gives (schedule-daily-view AC-23, design V3): «4h per day · 10
 * weekdays · 40h in total», counted from today when the allocation has started (the change applies
 * from today, AC-09b). The hours per day alone without valid dates; null for times the form
 * refuses. Public holidays and days off in the working pattern are the api's to apply.
 */
export function timeSummary(form: {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly fromToday?: boolean;
}): string | null {
  const time = parseTimes(form.startsAt, form.endsAt);
  if (!time.ok) return null;
  const perDay = time.endsAtMinute - time.startsAtMinute;
  const head = `${hours(perDay)}h per day`;
  if (!isIsoDate(form.startsOn) || !isIsoDate(form.endsOn) || form.endsOn < form.startsOn) {
    return head;
  }
  const days = weekdayCount(form.startsOn, form.endsOn);
  const counted = `${count(days, 'weekday')}${form.fromToday ? ' from today' : ''}`;
  return `${head} · ${counted} · ${hours(perDay * days)}h in total`;
}

/** The dates, checked before they reach the api (AC-09). */
export function dateErrors(startsOn: string, endsOn: string): FieldErrors {
  return {
    ...(isIsoDate(startsOn) ? {} : { startsOn: [ALLOCATION_MESSAGE.date] }),
    ...(isIsoDate(endsOn)
      ? isIsoDate(startsOn) && endsOn < startsOn
        ? { endsOn: [ALLOCATION_MESSAGE.rules.end_before_start] }
        : {}
      : { endsOn: [ALLOCATION_MESSAGE.date] }),
  };
}

/** A segment's daily interval length in minutes (its hours per day); null for leave (no interval). */
export const intervalMinutes = (segment: {
  readonly startsAtMinute: number | null;
  readonly endsAtMinute: number | null;
}): number | null =>
  segment.startsAtMinute === null || segment.endsAtMinute === null
    ? null
    : segment.endsAtMinute - segment.startsAtMinute;

/** «09:00–13:00». */
export const intervalText = (startsAtMinute: number, endsAtMinute: number) =>
  `${clockText(startsAtMinute)}–${clockText(endsAtMinute)}`;

/** «09:00–13:00 (4h/day)»; «Full days» for leave. */
export function timeText(startsAtMinute: number | null, endsAtMinute: number | null) {
  if (startsAtMinute === null || endsAtMinute === null) return 'Full days';
  const perDay = Number(((endsAtMinute - startsAtMinute) / 60).toFixed(2));
  return `${intervalText(startsAtMinute, endsAtMinute)} (${perDay}h/day)`;
}

/** «15 Dec 2026». */
export const longDate = (iso: string) => `${dayMonth(iso)} ${iso.slice(0, 4)}`;

/** The day before `iso`. */
export const dayBefore = (iso: string) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** «18 Nov 2026, 14:32» in UTC, as the history shows it. */
export function changedAtText(at: Date | string): string {
  const iso = (typeof at === 'string' ? new Date(at) : at).toISOString();
  return `${longDate(iso.slice(0, 10))}, ${iso.slice(11, 16)}`;
}

/** «Wed 25 Nov». */
export const weekdayDate = (iso: string) => `${weekdayShort(iso)} ${dayMonth(iso)}`;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * What the overbooking confirm lists (schedule-daily-view AC-06, AC-08): «This change makes 1 day
 * and 1 week worse.», or null when it lists neither.
 */
export function worseText(days: number, weeks: number): string | null {
  const parts = [
    ...(days > 0 ? [count(days, 'day')] : []),
    ...(weeks > 0 ? [count(weeks, 'week')] : []),
  ];
  return parts.length > 0 ? `This change makes ${parts.join(' and ')} worse.` : null;
}

/**
 * The overlaps line of the confirm (schedule-daily-view AC-25): «Olena will be booked twice on 1
 * day.», or null when there are none.
 */
export function overlapText(firstName: string, overlaps: ReadonlyArray<Overlap>): string | null {
  const days = new Set(overlaps.map((o) => o.date)).size;
  return days > 0 ? `${firstName} will be booked twice on ${count(days, 'day')}.` : null;
}

/**
 * A listed week's own hours over («+8h»), or null when only its days are over — a week within its
 * capacity never reads «+0h» (schedule-daily-view AC-06).
 */
export const weekOverHours = (week: OverWeek): string | null =>
  week.overMinutes > 0 ? `+${hours(week.overMinutes)}h` : null;

/** A listed week's overbooked days, «Wed» or «Wed, Fri», or null when it names none. */
export const weekOverDays = (week: OverWeek): string | null =>
  week.overbookedDays.length > 0 ? week.overbookedDays.map(weekdayShort).join(', ') : null;

/** The first name, for sentences: «Olena». */
export const firstName = (fullName: string) => fullName.split(/\s+/)[0] ?? fullName;

/** An allocation's whole span and the terms in force today (or the next ones, or the last). */
export function allocationTerms(allocation: BoardAllocation, today: string) {
  const segments = allocation.segments;
  const first = segments[0];
  const last = segments[segments.length - 1];
  const current =
    segments.find((s) => s.startsOn <= today && today <= s.endsOn) ??
    segments.find((s) => s.startsOn > today) ??
    last;
  return {
    startsOn: first?.startsOn ?? today,
    endsOn: last?.endsOn ?? today,
    startsAtMinute: current?.startsAtMinute ?? null,
    endsAtMinute: current?.endsAtMinute ?? null,
    /** Started before today: the start can't change and a change applies from today (AC-09b). */
    started: (first?.startsOn ?? today) < today,
    /** Ended before today: nothing about it can change (AC-09b). */
    ended: (last?.endsOn ?? today) < today,
  };
}

/** An allocation as the dialogs show it, with the person it belongs to. */
export type AllocationTarget = {
  readonly allocation: BoardAllocation;
  readonly employeeName: string;
  /** The person's employment end, when the viewer may see it (AC-21b). */
  readonly employmentEnd: string | null;
};

/**
 * Dates a form opens with (a selection, a week cell): the start no earlier than `today`, as past
 * days are view only, and an end before that start dropped.
 */
export const prefilledDates = (
  startsOn: string | null | undefined,
  endsOn: string | null | undefined,
  today: string,
): { readonly startsOn: string; readonly endsOn: string } => {
  const start = startsOn && startsOn > today ? startsOn : today;
  return { startsOn: start, endsOn: endsOn && endsOn >= start ? endsOn : '' };
};
