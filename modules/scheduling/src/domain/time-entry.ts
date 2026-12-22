import { Schema } from 'effect';
import type { IsoDate } from './capacity';
import type { Instant } from './layout';

/**
 * Logged time, the fact (planner-tracker D-09, stage 5): kept apart from the plan. A time entry is a
 * span of clock time on the company calendar spent on one work allocation; a running timer is an
 * entry without an end. The plan (start + estimate) stays the baseline: progress is logged time over
 * the estimate. Pure: the application loads the person's entries under their lock and stores what
 * these functions decide.
 *
 * Rules (stage 5 rulings in the BRIEF):
 * - whole minutes; the end after the start, across midnight too;
 * - nothing in the future: a span ends at or before now, a timer starts at or before now;
 * - one person's entries never share time, a running timer counting up to now;
 * - one running timer per person: starting one stops the other at now;
 * - a stopped timer that ran under a minute is dropped, not stored.
 */

export const TimeEntryId = Schema.UUID.pipe(Schema.brand('TimeEntryId'));
export type TimeEntryId = typeof TimeEntryId.Type;

/** One stored entry. `end` null: the timer is running. */
export interface TimeEntry {
  readonly id: TimeEntryId;
  readonly allocationId: string;
  readonly employeeId: string;
  readonly start: Instant;
  readonly end: Instant | null;
  readonly version: number;
}

/** What a time save can break; the names are the contract's `TimeEntryRule`. */
export const TimeEntryRule = Schema.Literal(
  'end_not_after_start',
  'in_the_future',
  'overlaps_logged_time',
  'not_whole_minutes',
);
export type TimeEntryRule = typeof TimeEntryRule.Type;

/** Clock minutes from `a` to `b`, negative when `b` is earlier. */
export const clockMinutes = (a: Instant, b: Instant): number =>
  (Date.parse(b.date) - Date.parse(a.date)) / 60_000 + b.minute - a.minute;

const cmp = (a: Instant, b: Instant): number => clockMinutes(b, a);

/** The entry's span, a running one up to `now`. */
export const spanOf = (entry: TimeEntry, now: Instant): { start: Instant; end: Instant } => ({
  start: entry.start,
  end: entry.end ?? now,
});

/** Minutes an entry holds, a running one up to `now`. */
export const entryMinutes = (entry: TimeEntry, now: Instant): number =>
  Math.max(0, clockMinutes(entry.start, entry.end ?? now));

/**
 * What `start`–`end` breaks against the person's other entries (`others`, the edited one left
 * out) at `now`. Empty when it may be saved.
 */
export function spanRules(
  start: Instant,
  end: Instant,
  now: Instant,
  others: ReadonlyArray<TimeEntry>,
): TimeEntryRule[] {
  const rules: TimeEntryRule[] = [];
  if (!Number.isInteger(start.minute) || !Number.isInteger(end.minute)) {
    rules.push('not_whole_minutes');
  }
  if (cmp(end, start) <= 0) rules.push('end_not_after_start');
  if (cmp(end, now) > 0 || cmp(start, now) > 0) rules.push('in_the_future');
  const overlaps = others.some((other) => {
    const span = spanOf(other, now);
    return cmp(start, span.end) < 0 && cmp(span.start, end) < 0;
  });
  if (overlaps) rules.push('overlaps_logged_time');
  return rules;
}

/** The person's running entry, if any. */
export const runningOf = (entries: ReadonlyArray<TimeEntry>): TimeEntry | null =>
  entries.find((e) => e.end === null) ?? null;

/** What stopping a running entry at `now` does: closes it, or drops it if under a minute. */
export type Stop =
  | { readonly kind: 'close'; readonly entry: TimeEntry; readonly end: Instant }
  | { readonly kind: 'drop'; readonly entry: TimeEntry };

export const stopAt = (running: TimeEntry, now: Instant): Stop =>
  clockMinutes(running.start, now) >= 1
    ? { kind: 'close', entry: running, end: now }
    : { kind: 'drop', entry: running };

/**
 * Starting a timer on `allocationId` at `now` (D-09): the person's running timer, if any, stops at
 * now first; the new one starts at now. A start inside an entry that ends after now cannot happen
 * (nothing is logged in the future), so only that stop is needed.
 */
export function startTimer(
  entries: ReadonlyArray<TimeEntry>,
  now: Instant,
): { readonly stop: Stop | null; readonly start: Instant } {
  const running = runningOf(entries);
  return { stop: running === null ? null : stopAt(running, now), start: now };
}

/**
 * An allocation's logged time: the minutes of its closed entries, its running timer's start, and
 * its spans by start (a running one without an end) for drawing the fact on the scale.
 */
export interface LoggedSummary {
  readonly loggedMinutes: number;
  readonly runningSince: Instant | null;
  readonly spans: ReadonlyArray<{ readonly start: Instant; readonly end: Instant | null }>;
}

export const summaryOf = (entries: ReadonlyArray<TimeEntry>): LoggedSummary => ({
  loggedMinutes: entries.reduce(
    (sum, e) => (e.end === null ? sum : sum + Math.max(0, clockMinutes(e.start, e.end))),
    0,
  ),
  runningSince: runningOf(entries)?.start ?? null,
  spans: [...entries]
    .sort((a, b) => cmp(a.start, b.start))
    .map((e) => ({ start: e.start, end: e.end })),
});

/** A day's piece of logged time: minutes from midnight, `endMinute` up to 1440. */
export interface LoggedPiece {
  readonly date: IsoDate;
  readonly startMinute: number;
  readonly endMinute: number;
}

const nextDate = (date: IsoDate): IsoDate => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10) as IsoDate;
};

/**
 * The fact drawn next to the plan (planner-tracker D-09): `spans` cut at midnight into day pieces
 * on the days `from`–`to`, a running span up to `now`, in start order. Empty pieces are left out.
 */
export function loggedPieces(
  spans: LoggedSummary['spans'],
  now: Instant,
  from: IsoDate,
  to: IsoDate,
): ReadonlyArray<LoggedPiece> {
  const pieces: LoggedPiece[] = [];
  for (const span of spans) {
    const end = span.end ?? now;
    let date = span.start.date;
    let startMinute = span.start.minute;
    while (date <= end.date && date <= to) {
      const endMinute = date === end.date ? end.minute : 1440;
      if (date >= from && endMinute > startMinute) {
        pieces.push({ date, startMinute, endMinute });
      }
      date = nextDate(date);
      startMinute = 0;
    }
  }
  return pieces;
}

/** `at` minus `minutes` of clock time, across midnight back onto earlier days. */
export function before(at: Instant, minutes: number): Instant {
  let date: IsoDate = at.date;
  let minute = at.minute - minutes;
  while (minute < 0) {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    date = d.toISOString().slice(0, 10) as IsoDate;
    minute += 1440;
  }
  return { date, minute };
}
