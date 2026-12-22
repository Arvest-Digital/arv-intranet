import type {
  AllocationMove,
  AllocationRule,
  AllocationSpan,
  AllocationTermsRule,
  BoardAllocation,
  TimeLog,
} from '@arv/contracts/scheduling';
import { addDays, dayMonth, isIsoDate, weekdayIndex, weekdayShort } from './board';

// The allocation dialog's model (T41; schedule-effort-allocations T14): what the board action
// answers, the field errors it maps the api's rule violations to (AC-09, AC-13, AC-21b), and the
// values the form opens with. Work is entered as a start (date + time) and an estimate, with an
// optional title (D-01); the end is the api's to compute (D-02).

/**
 * The fields a refusal can sit under: `time` is the work start time, `estimate` the hours, `title`
 * the optional title; `endsOn` is leave's last day.
 */
export type AllocationField =
  | 'employeeId'
  | 'projectId'
  | 'startsOn'
  | 'endsOn'
  | 'time'
  | 'estimate'
  | 'title';
export type FieldErrors = Partial<Record<AllocationField, ReadonlyArray<string>>>;

/** Where an allocation runs, from its start to its computed end (OpenAPI `AllocationSpan`). */
export type SpanValues = {
  readonly startsOn: string;
  /** Minutes from midnight; the computed end may fall off a whole minute (part-timers). */
  readonly startsAtMinute: number;
  readonly endsOn: string;
  readonly endsAtMinute: number;
};

/**
 * One allocation a save moves (OpenAPI `AllocationMove`, D-04–D-06, D-09): from `before` to
 * `after`. `before` is null for one the save creates, `after` for one it removes.
 */
export type MoveValues = {
  readonly allocationId: string | null;
  readonly kind: AllocationMove['kind'];
  readonly projectId: string;
  readonly projectName: string;
  readonly title: string | null;
  readonly before: SpanValues | null;
  readonly after: SpanValues | null;
  readonly touchesPast: boolean;
};

const spanValues = (span: AllocationSpan | null): SpanValues | null =>
  span === null
    ? null
    : {
        startsOn: span.startsAt.date,
        startsAtMinute: span.startsAt.minute,
        endsOn: span.endsAt.date,
        endsAtMinute: span.endsAt.minute,
      };

/** An api move as the dialog lists it. */
export const moveValues = (move: AllocationMove): MoveValues => ({
  allocationId: move.allocationId,
  kind: move.kind,
  projectId: move.project.id,
  projectName: move.project.name,
  title: move.title,
  before: spanValues(move.before),
  after: spanValues(move.after),
  touchesPast: move.touchesPast,
});

/** What a work save answers the form: the saved span and estimate, and what else moved. */
export type SavedWork = {
  readonly span: SpanValues;
  readonly estimateMinutes: number;
  readonly title: string | null;
  readonly shifted: ReadonlyArray<MoveValues>;
};

/**
 * An allocation's values as the conflict view compares them (AC-07b, AC-17): work by its start,
 * estimate, title and computed end; leave by its days, with null times, estimate and title.
 */
export type AllocationValues = {
  readonly projectName: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly startsAtMinute: number | null;
  readonly endsAtMinute: number | null;
  readonly estimateMinutes: number | null;
  readonly title: string | null;
};

/** What the board's allocation action answers the dialog. */
/**
 * What the form shows before saving (schedule-effort-allocations AC-01; open question 13): the
 * computed end and what would move, or nothing to show (`ok: false`) — the save still checks.
 */
export type LayoutPreviewResult =
  | {
      readonly ok: true;
      /** Where the save would start it: later than asked when the start lies outside working time. */
      readonly startsOn: string;
      readonly startsAtMinute: number;
      readonly endsOn: string;
      readonly endsAtMinute: number;
      readonly shifted: ReadonlyArray<MoveValues>;
      readonly touchesPast: boolean;
      /** The save would lay it out by the clock: for a create without a mode, as its estimate chose (planner-tracker D-06). */
      readonly byClock: boolean;
    }
  /** Nothing to show. */
  | { readonly ok: false };

/** The form's preview read: the allocation route with `preview=layout` and the form's terms. */
export const layoutPreviewHref = (
  base: string,
  query: {
    readonly startsOn: string;
    readonly startsAtMinute: number;
    readonly estimateMinutes: number;
    /**
     * Overtime D-01: laid out by the clock; left out, a create previews by its estimate
     * (planner-tracker D-06) and a change keeps its mode.
     */
    readonly byClock?: boolean;
  } & (
    | { readonly employeeId: string; readonly projectId: string }
    | { readonly allocationId: string }
  ),
) =>
  `${base}?${new URLSearchParams({
    preview: 'layout',
    ...Object.fromEntries(
      Object.entries(query)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, String(v)]),
    ),
  })}`;

/** One part of a split as the Remove dialog lists it (schedule-effort-allocations D-21). */
export type SplitPartValues = {
  readonly allocationId: string;
  /** The version listed: «All N parts» sends it back, to be refused if it moved on (ruling 2026-12-09). */
  readonly version: number;
  readonly span: SpanValues;
  readonly estimateMinutes: number;
};

/**
 * The Remove dialog's read (D-21, AC-24): every part of the allocation's split, itself included,
 * in time order, or nothing to offer (`ok: false`): the dialog then removes the one allocation.
 */
export type SplitPartsResult =
  | { readonly ok: true; readonly parts: ReadonlyArray<SplitPartValues> }
  | { readonly ok: false };

/**
 * The parts «All N parts» removes, as the removal's `parts` carries them (`removeAllocation`,
 * ruling 2026-12-09): `{allocationId}:{version}`, comma-separated.
 */
export const listedPartsParam = (parts: ReadonlyArray<SplitPartValues>) =>
  parts.map((part) => `${part.allocationId}:${part.version}`).join(',');

/** The Remove dialog's read: the allocation route with `parts=split`. */
export const splitPartsHref = (base: string, allocationId: string) =>
  `${base}?${new URLSearchParams({ parts: 'split', allocationId })}`;

export type AllocationActionResult =
  | {
      readonly ok: true;
      readonly intent: 'create' | 'change' | 'leave';
      readonly allocationId: string;
      /** A work save from the form: the computed end and what moved (D-02, D-04, D-16). */
      readonly saved?: SavedWork;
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
   * Nothing saved: the change touches days before today and moves these allocations, past ones
   * included (schedule-effort-allocations D-09, D-10, AC-06); resubmit with `confirm`, which the
   * action sends as `confirmPast`.
   */
  | {
      readonly ok: false;
      readonly kind: 'confirm-past';
      readonly affected: ReadonlyArray<MoveValues>;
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
  /** A logged time write (planner-tracker D-09): the allocation's time log after it. */
  | { readonly ok: true; readonly intent: 'time'; readonly log: TimeLog }
  /** The project is closed (AC-11), the permission is missing (AC-12), it is gone, … */
  | { readonly ok: false; readonly kind: 'error'; readonly error: string };

/** What the allocation route answers the time dialog's read (planner-tracker D-09). */
export type TimeLogResult =
  | { readonly ok: true; readonly log: TimeLog }
  | { readonly ok: false; readonly text: string };

/** The longest title (AC-16). */
export const TITLE_MAX = 200;

export const ALLOCATION_MESSAGE = {
  employee: 'Choose a person',
  /** «All N parts»: the split changed since the dialog listed it (D-21, ruling 2026-12-09). */
  partsChanged:
    'The parts changed meanwhile. These are the parts now; check them and remove again.',
  project: 'Choose an open project',
  leaveType: 'Choose a leave type',
  date: 'Enter a date as YYYY-MM-DD',
  /** The work form (schedule-effort-allocations D-01, T14). */
  startTime: 'Enter the start time as HH:MM',
  startStep: 'Start times go in 15-minute steps',
  estimate: 'Enter the estimate in hours, e.g. 6 or 20',
  estimatePositive: 'Enter an estimate above 0h',
  estimateStep: 'Estimates go in 0.25h steps (15 minutes)',
  titleTooLong: `Keep the title to ${TITLE_MAX} characters`,
  /** schedule-effort-allocations ADR-0001 `AllocationTermsRule`, in the user's words. */
  terms: {
    start_off_quarter_hour: 'Start times go in 15-minute steps',
    estimate_off_quarter_hour: 'Estimates go in 0.25h steps (15 minutes)',
    estimate_not_positive: 'Enter an estimate above 0h',
    title_blank: 'Enter a title, or leave it empty',
    title_too_long: `Keep the title to ${TITLE_MAX} characters`,
    work_on_leave_project: 'Leave is booked with «Book leave».',
    end_date_on_work: 'Work has no end date — its end follows from the estimate.',
    detach_day_not_in_booking:
      'That day is not part of this booking any more. Reload to see where it is.',
  } satisfies Partial<Record<AllocationTermsRule, string>>,
  /** The start of work outside the employment period, naming the last bookable date (AC-13). */
  startOutsideEmployment: (last: string | null) =>
    last
      ? `The start is outside the employment period — the last date to allocate is ${longDate(last)}.`
      : 'The start falls outside the employment period.',
  startPastClose: (last: string | null) =>
    last
      ? `The project closes after ${longDate(last)} — start by then.`
      : 'The start is after the project’s close date.',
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

/** Where each broken start + estimate rule is shown (schedule-effort-allocations ADR-0001). */
const TERMS_RULE_FIELD: Record<AllocationTermsRule, AllocationField> = {
  start_off_quarter_hour: 'time',
  estimate_off_quarter_hour: 'estimate',
  estimate_not_positive: 'estimate',
  outside_employment_period: 'startsOn',
  past_project_close_date: 'startsOn',
  title_blank: 'title',
  title_too_long: 'title',
  work_on_leave_project: 'projectId',
  end_date_on_work: 'startsOn',
  detach_day_not_in_booking: 'startsOn',
};

/** Every broken start + estimate rule under its field, naming the last bookable date (AC-13). */
export function termsRuleErrors(
  rules: ReadonlyArray<AllocationTermsRule>,
  lastBookableDate: string | null,
): FieldErrors {
  const errors: Partial<Record<AllocationField, string[]>> = {};
  for (const rule of rules) {
    const message =
      rule === 'outside_employment_period'
        ? ALLOCATION_MESSAGE.startOutsideEmployment(lastBookableDate)
        : rule === 'past_project_close_date'
          ? ALLOCATION_MESSAGE.startPastClose(lastBookableDate)
          : ALLOCATION_MESSAGE.terms[rule];
    const field = TERMS_RULE_FIELD[rule];
    const list = errors[field] ?? [];
    if (!list.includes(message)) list.push(message);
    errors[field] = list;
  }
  return errors;
}

/** The work form as typed (schedule-effort-allocations D-01). */
export type WorkInput = {
  readonly startsOn: string;
  /** «HH:MM», 15-minute steps. */
  readonly startsAt: string;
  /** Hours, 0.25 h steps: «20», «6.5», «6,5». */
  readonly estimate: string;
  /** Optional; blank = none. */
  readonly title: string;
  /**
   * Laid out by the clock from the start (overtime D-01): sent only by «Switch to…» at a now
   * outside the working window (planner-tracker D-10). Left out or null: a change keeps its mode,
   * a create is ordinary.
   */
  readonly byClock?: boolean | null;
};

/** The work form checked as the api will check it; the body values when it passes. */
export type WorkTerms = {
  readonly startsOn: string;
  readonly startsAtMinute: number;
  readonly estimateMinutes: number;
  /** Null when the title was left blank. */
  readonly title: string | null;
  /** As typed; absent when the form did not say (a change then keeps the mode). */
  readonly byClock?: boolean;
};

/** «20» → 1200 minutes; null when it is not a number of hours. */
export function parseEstimate(raw: string): number | null {
  const text = raw.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(text)) return null;
  return Number(text) * 60;
}

/**
 * The start date, start time, estimate and title, checked before anything is sent (AC-09; D-01):
 * the start on a 15-minute step, the estimate above 0 in 0.25 h steps, the title at most 200
 * characters. The past is allowed: the api asks to confirm it (D-09).
 */
export function workTerms(
  input: WorkInput,
): { ok: true; terms: WorkTerms } | { ok: false; errors: FieldErrors } {
  const errors: Partial<Record<AllocationField, string[]>> = {};
  if (!isIsoDate(input.startsOn)) errors.startsOn = [ALLOCATION_MESSAGE.date];
  const startsAtMinute = parseClock(input.startsAt);
  if (startsAtMinute === null || startsAtMinute >= 24 * 60) {
    errors.time = [ALLOCATION_MESSAGE.startTime];
  } else if (startsAtMinute % 15 !== 0) errors.time = [ALLOCATION_MESSAGE.startStep];
  const estimate = parseEstimate(input.estimate);
  if (estimate === null) errors.estimate = [ALLOCATION_MESSAGE.estimate];
  else if (estimate <= 0) errors.estimate = [ALLOCATION_MESSAGE.estimatePositive];
  else if (!Number.isInteger(estimate) || estimate % 15 !== 0) {
    errors.estimate = [ALLOCATION_MESSAGE.estimateStep];
  }
  const title = input.title.trim();
  if (title.length > TITLE_MAX) errors.title = [ALLOCATION_MESSAGE.titleTooLong];
  if (Object.keys(errors).length > 0 || startsAtMinute === null || estimate === null) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    terms: {
      startsOn: input.startsOn,
      startsAtMinute,
      estimateMinutes: estimate,
      title: title === '' ? null : title,
      ...(input.byClock === undefined || input.byClock === null ? {} : { byClock: input.byClock }),
    },
  };
}

/** «20h», «6.25h», for an estimate in minutes (exact to the quarter hour, unlike `hours`). */
export const estimateText = (minutes: number) => `${estimateHours(minutes)}h`;

/** The estimate as the form shows it: 1200 → «20», 375 → «6.25». */
export const estimateHours = (minutes: number) => String(Number((minutes / 60).toFixed(2)));

/** «Wed 14:00»: an instant on the allocation's calendar, as the form names a computed end (AC-01). */
export const instantText = (date: string, minute: number) =>
  `${weekdayShort(date)} ${clockText(Math.round(minute))}`;

/** «Mon 16 Nov, 10:00 – Wed 18 Nov, 14:00». */
export const spanText = (span: SpanValues) =>
  `${weekdayDate(span.startsOn)}, ${clockText(Math.round(span.startsAtMinute))} – ${weekdayDate(span.endsOn)}, ${clockText(Math.round(span.endsAtMinute))}`;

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

/** The starts the form offers: «00:00» to «23:45», in 15-minute steps (D-01). */
export const START_TIMES: ReadonlyArray<string> = Array.from({ length: 96 }, (_, i) =>
  clockText(i * 15),
);

/** Monday to Friday from `startsOn` to `endsOn` (a year at most: longer is the api's to refuse). */
export function weekdayCount(startsOn: string, endsOn: string): number {
  let count = 0;
  for (let day = startsOn, n = 0; day <= endsOn && n < 366; day = addDays(day, 1), n += 1) {
    if (weekdayIndex(day) < 5) count += 1;
  }
  return count;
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
 * Dates a form opens with (a selection, a week cell): the selected start, before today too (a
 * save there asks to confirm, D-09; owner ruling 2026-12-04), `today` without one, and an end
 * before that start dropped.
 */
export const prefilledDates = (
  startsOn: string | null | undefined,
  endsOn: string | null | undefined,
  today: string,
): { readonly startsOn: string; readonly endsOn: string } => {
  const start = startsOn || today;
  return { startsOn: start, endsOn: endsOn && endsOn >= start ? endsOn : '' };
};

/**
 * A work allocation's whole span, estimate and title (schedule-effort-allocations D-01, D-18): what
 * the edit form opens with. The views still draw the flat allocation list (`person-rows.ts`, until
 * T16–T20), whose segments cover the window only, so the bridge carries these alongside.
 */
export type WorkEffort = SpanValues & {
  readonly estimateMinutes: number;
  readonly title: string | null;
  /** Laid out by the clock (overtime D-01); absent = ordinary work. */
  readonly byClock?: boolean;
  /** Follows the allocation before it (planner-tracker D-05); absent = anchored. */
  readonly follows?: true;
  /** Clock minutes the queue pushed it past its anchor (planner-tracker D-04); absent = none. */
  readonly pushedMinutes?: number;
  /** Minutes of closed logged time (planner-tracker D-09); absent = none. */
  readonly loggedMinutes?: number;
  /** When its running timer started (planner-tracker D-09); absent = no timer runs. */
  readonly timerStartedAt?: { readonly date: string; readonly minute: number };
};

type WithEffort = BoardAllocation & { readonly effort: WorkEffort };

/** An allocation with its whole span, estimate and title attached for the edit form. */
export const withEffort = (allocation: BoardAllocation, effort: WorkEffort): WithEffort => ({
  ...allocation,
  effort,
});

const hasEffort = (allocation: BoardAllocation): allocation is WithEffort =>
  'effort' in allocation && typeof allocation.effort === 'object' && allocation.effort !== null;

/**
 * A work allocation's span, estimate and title: as the read answered it, or, for an allocation
 * built without them, read off its segments (the daily time on each weekday of each segment).
 */
export function effortOf(allocation: BoardAllocation): WorkEffort {
  if (hasEffort(allocation)) return allocation.effort;
  const segments = allocation.segments;
  const first = segments[0];
  const last = segments[segments.length - 1];
  const estimateMinutes = segments.reduce(
    (sum, s) => sum + (intervalMinutes(s) ?? 0) * weekdayCount(s.startsOn, s.endsOn),
    0,
  );
  return {
    startsOn: first?.startsOn ?? '',
    startsAtMinute: first?.startsAtMinute ?? 0,
    endsOn: last?.endsOn ?? '',
    endsAtMinute: last?.endsAtMinute ?? 0,
    estimateMinutes,
    title: null,
  };
}
