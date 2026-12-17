import { durationText } from './anchor';
import { addDays } from './board';

// The «now» line and its quick actions (planner-tracker D-08, stage 4). The api says when it
// answered, on the company-time-zone calendar (`now` on the day view and the timeline); the client
// moves that moment on by its own clock, so it needs no time zone of its own. The booking under
// «now» shows how much of its estimate has gone, and offers «Done now», «+30m / +1h» and
// «Switch to…», each an ordinary save.

/** A moment on the company calendar: a date and minutes from midnight. */
export type Instant = { readonly date: string; readonly minute: number };

const DAY = 24 * 60;
const QUARTER = 15;

/** `at` moved on by `minutes` (whole or not), across midnight onto later days. */
export function advance(at: Instant, minutes: number): Instant {
  const total = at.minute + minutes;
  const days = Math.floor(total / DAY);
  return { date: days === 0 ? at.date : addDays(at.date, days), minute: total - days * DAY };
}

const cmp = (a: Instant, b: Instant) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.minute - b.minute;

/** The span of a booking from its start to its computed end. */
type Span = { readonly startsAt: Instant; readonly endsAt: Instant };

/** Whether `now` lies inside the booking: at or after its start and before its end. */
export const isUnderNow = (span: Span, now: Instant): boolean =>
  cmp(span.startsAt, now) <= 0 && cmp(now, span.endsAt) < 0;

/** One day's laid-out piece of a booking. */
type Piece = { readonly date: string; readonly startMinute: number; readonly endMinute: number };

/**
 * The minutes of the booking laid out before `now`: whole pieces on earlier days, and the part of
 * today's pieces up to `now` (D-08: «1h 40m of 3h»).
 */
export function elapsedMinutes(pieces: ReadonlyArray<Piece>, now: Instant): number {
  let total = 0;
  for (const p of pieces) {
    if (p.date < now.date) total += p.endMinute - p.startMinute;
    else if (p.date === now.date) {
      total += Math.max(0, Math.min(p.endMinute, now.minute) - p.startMinute);
    }
  }
  return total;
}

/** «1h 40m of 3h»: what has gone of the estimate. */
export const elapsedText = (elapsed: number, estimate: number) =>
  `${durationText(elapsed)} of ${durationText(estimate)}`;

/**
 * The estimate «Done now» saves (D-08: end = now): the time laid out so far, to the nearest quarter
 * hour (estimates go in 0.25 h steps, schedule-effort-allocations D-01), at least a quarter.
 */
export const doneNowEstimate = (elapsed: number): number =>
  Math.max(QUARTER, Math.round(elapsed / QUARTER) * QUARTER);

/**
 * Where «Switch to…» starts the new work (D-08: insert at now, splitting the current one): `now`
 * to the nearest quarter hour, a start's step (schedule-effort-allocations D-01).
 */
export function nowStart(now: Instant): Instant {
  return advance({ date: now.date, minute: 0 }, Math.round(now.minute / QUARTER) * QUARTER);
}

/** A person's working window on a day, minutes from midnight (`DayCell.workingHours`). */
export type WorkingHours = { readonly startMinute: number; readonly endMinute: number };

/**
 * Whether new work put at `at` starts outside the person's working window that day (planner-tracker
 * D-10): before it, at or after its end, or on a day without one (`null`). «Switch to…» then books
 * it by the clock, so it starts at now.
 */
export const outsideWindow = (at: Instant, hours: WorkingHours | null): boolean =>
  hours === null || at.minute < hours.startMinute || at.minute >= hours.endMinute;

/** What a booking has logged (planner-tracker D-09): closed minutes and a running timer. */
type Logged = {
  readonly loggedMinutes?: number | undefined;
  readonly timerStartedAt?: Instant | undefined;
};

/** Whether the booking has any logged time: the quick actions then log fact (D-09). */
export const hasFact = (logged: Logged): boolean =>
  (logged.loggedMinutes ?? 0) > 0 || logged.timerStartedAt !== undefined;

/**
 * The logged minutes now: the closed ones plus the running timer's time up to `now` (whole
 * minutes; nothing for a timer when `now` is not known yet).
 */
export function loggedNow(logged: Logged, now: Instant | null): number {
  const closed = logged.loggedMinutes ?? 0;
  const since = logged.timerStartedAt;
  if (since === undefined || now === null) return closed;
  const running =
    (Date.parse(now.date) - Date.parse(since.date)) / 60_000 + now.minute - since.minute;
  return closed + Math.max(0, Math.floor(running));
}

/**
 * A bar's logged time to draw next to its plan (planner-tracker D-09): the api's day pieces, the
 * running timer's last piece moved on to `now` on today (the api cut it where it answered).
 */
export function factPieces(
  bar: {
    readonly loggedPieces?: ReadonlyArray<Piece> | undefined;
    readonly timerStartedAt?: Instant | undefined;
  },
  now: Instant | null,
): ReadonlyArray<Piece> {
  const pieces = bar.loggedPieces ?? [];
  const since = bar.timerStartedAt;
  if (since === undefined || now === null) return pieces;
  const last = pieces[pieces.length - 1];
  const running =
    last !== undefined &&
    cmp(since, { date: last.date, minute: last.endMinute }) < 0 &&
    last.date === now.date &&
    last.endMinute < now.minute;
  if (running) return [...pieces.slice(0, -1), { ...last, endMinute: now.minute }];
  // A timer started after the api answered, or with no piece yet: from its start up to now.
  if (
    (last === undefined || cmp({ date: last.date, minute: last.endMinute }, since) <= 0) &&
    since.date === now.date &&
    since.minute < now.minute
  ) {
    return [...pieces, { date: now.date, startMinute: since.minute, endMinute: now.minute }];
  }
  return pieces;
}
