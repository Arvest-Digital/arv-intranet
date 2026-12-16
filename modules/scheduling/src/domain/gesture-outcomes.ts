import { Either, Option } from 'effect';
import type { AllocationId, IsoDate } from './allocation';
import { addDays, isWorkingDay } from './capacity';
import {
  type AllocationWrite,
  changeWorkAllocation,
  type LeaveAllocation,
  type Overflow,
  type QueueContext,
  type QueueUpdate,
  STEP_MINUTES,
  WorkAllocation,
  type WorkChange,
} from './effort-allocation';
import type { AllocationRulesBroken, AllocationTermsRulesBroken, ProjectClosed } from './errors';
import {
  type DayPiece,
  estimateUntil,
  type Instant,
  layoutPastLimits,
  leavesWorkingWindow,
  runAround,
  type Scale,
} from './layout';
import {
  isOpenByClock,
  type WorkCalendar,
  withoutEmploymentEnd,
  workingSlotOn,
} from './work-calendar';

/**
 * Gesture outcomes with the ripple (schedule-effort-allocations ADR-0003, BRIEF D-09, D-12–D-14,
 * D-16, D-17; AC-06, AC-08–AC-10): every position one gesture on one allocation can reach in the
 * visible window at the view's scale, each with what letting go there would save. Each work
 * position runs the save's own command (`changeWorkAllocation`) on the person's queue, so the
 * preview and the save come from one rule set and cannot disagree on the same data.
 *
 * Steps (ADR-0003 «Steps per view»; T10 rulings):
 * - Steps are of the person's working time (D-02): non-working time adds no distinct outcome.
 * - `week`: one working day. A move keeps the start's minute of day on another working day; a
 *   resize puts the end at the same minute on another working day.
 * - `day` / `quarter`: 60 / 15 working minutes from the current start (move) or end (resize).
 * - Starts and estimates the user drops go in quarter hours (D-01): a position off the grid (a
 *   split part's exact start, a part-timer's 15:24 day end) is rounded down onto it, and positions
 *   that round to the same place are listed once.
 * - `steps` counts listed positions from the current one (negative = earlier); the current
 *   position itself is not listed.
 * - By the clock (overtime AC-11): a by-clock allocation keeps its mode, and its steps are of clock
 *   time on the days a by-clock start can take (any day but leave): a move steps through every hour
 *   or quarter of those days (`week`: one such day), previewing the clock layout; a resize steps its
 *   end through the clock time of every open day (D-09: past 24:00 it goes on from 00:00).
 * - On the hour and quarter steps (the views with hours; planner-tracker D-11, D-12) a gesture
 *   takes the **run** of the grabbed day (`day`; default: the first run for a move, the last for a
 *   resize): its piece and the pieces glued to it through midnight. A booking that is one run moves
 *   and resizes whole; otherwise the run is detached and the other days stay. A move steps through
 *   the clock time of every open day and a resize steps the run's end through it. Each step saves
 *   the run by the clock when its clock span leaves the working window of a day it lies on
 *   (`leavesWorkingWindow`), else ordinary, so a by-clock block put back inside turns ordinary.
 * - The `week` step (the weeks board) moves and resizes the whole booking and keeps its mode.
 * - Leave (D-11, AC-20) steps by whole working days on every scale (the person's weekdays minus
 *   public holidays); a move keeps its count of working days. Its outcomes are the application's
 *   to compute (`leavePositions` lists them), since the leave save reflows the queue there.
 */

/**
 * What the gesture drags (D-14): the bar or its right edge. On the views with hours it is the bar's
 * run (planner-tracker D-11), which replaced the explicit detach (D-03).
 */
export type GestureKind = 'move' | 'end';

/** The visible window, both dates inclusive. */
export interface GestureWindow {
  readonly from: IsoDate;
  readonly to: IsoDate;
}

/** What the drop would refuse at a position (closed project, period rules of the edited start). */
export type GestureRefusal = AllocationTermsRulesBroken | AllocationRulesBroken | ProjectClosed;

/** One reachable position and what letting go there would save. */
export interface GestureStep {
  readonly steps: number;
  readonly start: Instant;
  readonly end: Instant;
  /** Null for leave, which has none (D-11). */
  readonly estimateMinutes: number | null;
  /** Every other allocation the save would write (D-05, D-06), in queue order. */
  readonly shifted: ReadonlyArray<AllocationWrite>;
  /** The save touches days before today: the drop asks to confirm (D-09, AC-06). */
  readonly touchesPast: boolean;
  /** The edited allocation would run past a limit: saved, needs attention (D-17, AC-08). */
  readonly overflow: Overflow;
  readonly refusal: GestureRefusal | null;
  /** The layout mode the save would store (planner-tracker D-07); false for leave. */
  readonly byClock: boolean;
}

const NO_OVERFLOW: Overflow = { pastEmploymentEnd: false, pastProjectClose: false };
const SCALE_MINUTES: Record<Exclude<Scale, 'week'>, number> = { day: 60, quarter: 15 };
const MINUTES_PER_DAY = 1440;

const cmp = (a: Instant, b: Instant): number =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.minute - b.minute;
const same = (a: Instant, b: Instant) => cmp(a, b) === 0;
const onGrid = (minute: number) => Math.floor(minute / STEP_MINUTES) * STEP_MINUTES;

// ─── Working time as a line ─────────────────────────────────────────────────────────────────────

interface Slot {
  readonly date: IsoDate;
  readonly startMinute: number;
  readonly endMinute: number;
  /** Working minutes of the earlier slots. */
  readonly before: number;
}

/**
 * The working slots from `from` to `to`, in order, with their running total. A day `byClock` says
 * is open by the clock (overtime) is one slot of the whole day, 00:00–24:00.
 */
const slotsOf = (
  calendar: WorkCalendar,
  from: IsoDate,
  to: IsoDate,
  byClock: (date: IsoDate) => boolean = () => false,
): Slot[] => {
  const slots: Slot[] = [];
  let before = 0;
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const slot =
      byClock(date) && isOpenByClock(calendar, date)
        ? Option.some({ startMinute: 0, endMinute: MINUTES_PER_DAY })
        : workingSlotOn(calendar, date);
    if (Option.isNone(slot)) continue;
    slots.push({ date, ...slot.value, before });
    before += slot.value.endMinute - slot.value.startMinute;
  }
  return slots;
};

const totalOf = (slots: ReadonlyArray<Slot>): number => {
  const last = slots[slots.length - 1];
  return last === undefined ? 0 : last.before + last.endMinute - last.startMinute;
};

/** Working minutes of `slots` before `at`. */
const offsetOf = (slots: ReadonlyArray<Slot>, at: Instant): number => {
  let offset = 0;
  for (const s of slots) {
    if (s.date > at.date) break;
    const len = s.endMinute - s.startMinute;
    offset =
      s.before + (s.date < at.date ? len : Math.min(len, Math.max(0, at.minute - s.startMinute)));
  }
  return offset;
};

/**
 * The instant `offset` working minutes into `slots`. A slot's end is the next slot's start, so an
 * offset there names the next working instant; only the very end names a slot end.
 */
const instantAt = (slots: ReadonlyArray<Slot>, offset: number): Instant | null => {
  for (const s of slots) {
    if (offset - s.before < s.endMinute - s.startMinute) {
      return { date: s.date, minute: s.startMinute + offset - s.before };
    }
  }
  const last = slots[slots.length - 1];
  return last !== undefined && offset === totalOf(slots)
    ? { date: last.date, minute: last.endMinute }
    : null;
};

/** Every instant a whole number of `step` working minutes from `anchor` within `slots`. */
const byWorkingMinutes = (
  slots: ReadonlyArray<Slot>,
  anchor: Instant,
  step: number,
  withEnd: boolean,
): Instant[] => {
  const total = totalOf(slots);
  const origin = offsetOf(slots, anchor);
  const out: Instant[] = [];
  for (let t = origin - Math.floor(origin / step) * step; t <= total; t += step) {
    if (t === total && !withEnd) break;
    const at = instantAt(slots, t);
    if (at !== null) out.push(at);
  }
  return out;
};

/** One instant per working day of `slots` at `minute` of the day. */
const byWorkingDays = (slots: ReadonlyArray<Slot>, minute: number): Instant[] =>
  slots.map((s) => ({ date: s.date, minute }));

/**
 * Orders `positions`, drops the duplicates and the current one, and numbers them from it:
 * the last one before `current` is −1, the first after it +1.
 */
const numbered = <P>(
  positions: ReadonlyArray<P>,
  key: (p: P) => number | Instant,
  current: number | Instant,
): Array<{ readonly steps: number; readonly position: P }> => {
  const order = (a: number | Instant, b: number | Instant) =>
    typeof a === 'number' && typeof b === 'number' ? a - b : cmp(a as Instant, b as Instant);
  const sorted = [...positions].sort((a, b) => order(key(a), key(b)));
  const unique = sorted.filter((p, i) => i === 0 || order(key(p), key(sorted[i - 1] as P)) !== 0);
  const kept = unique.filter((p) => order(key(p), current) !== 0);
  const earlier = kept.filter((p) => order(key(p), current) < 0).length;
  return kept.map((position, i) => ({
    steps: i < earlier ? i - earlier : i - earlier + 1,
    position,
  }));
};

// ─── Work ───────────────────────────────────────────────────────────────────────────────────────

export interface WorkGestureInput {
  /** The person's work queue, the edited allocation included (as the save reads it). */
  readonly queue: ReadonlyArray<WorkAllocation>;
  readonly allocation: WorkAllocation;
  readonly kind: GestureKind;
  readonly scale: Scale;
  readonly window: GestureWindow;
  /** The save's context; `newId` only names split parts the table never stores. */
  readonly ctx: QueueContext;
  /**
   * The hour and quarter steps only: the day of the bar grabbed (planner-tracker D-11), whose run
   * the gesture takes. Left out: the first run for a move, the last for a resize.
   */
  readonly day?: IsoDate;
}

/** A work allocation's start and (laid-out) end. */
export const startOf = (a: WorkAllocation): Instant => ({
  date: a.startsOn,
  minute: a.startsAtMinute,
});
export const endOf = (a: WorkAllocation): Instant => {
  const last = a.pieces[a.pieces.length - 1];
  return last === undefined ? startOf(a) : { date: last.date, minute: last.endsAtMinute };
};

/** Working minutes from `a` to `b`, negative when `b` is earlier. */
const signedMinutes = (a: Instant, b: Instant, calendar: WorkCalendar): number =>
  cmp(b, a) >= 0 ? estimateUntil(a, b, calendar) : -estimateUntil(b, a, calendar);

/** The candidate starts of a move, before the window check on the bar's end. */
const moveStarts = (input: WorkGestureInput, calendar: WorkCalendar): Instant[] => {
  const { allocation, scale, window } = input;
  // By the clock, or ordinary work on the hour and quarter steps (D-07): every open day's clock.
  const clockDays = allocation.byClock || scale !== 'week';
  const start = startOf(allocation);
  // A bar that starts before the window still shows while its end is in it: reach back its length.
  // By the clock every non-leave day is open whole (no midnight limit, D-07), so the same applies.
  const length = Math.max(
    0,
    Math.round((Date.parse(endOf(allocation).date) - Date.parse(start.date)) / 86_400_000),
  );
  const slots = slotsOf(
    calendar,
    addDays(window.from, -(2 * length + 7)),
    window.to,
    () => clockDays,
  );
  const raw =
    scale === 'week'
      ? byWorkingDays(slots, start.minute)
      : byWorkingMinutes(slots, start, SCALE_MINUTES[scale], false);
  return raw.map((at) => ({ date: at.date, minute: onGrid(at.minute) }));
};

/** The candidate estimates of a right-edge resize whose end lands in the window. */
const endEstimates = (input: WorkGestureInput, calendar: WorkCalendar): number[] => {
  const { allocation, scale, window } = input;
  const end = endOf(allocation);
  const from = window.from > allocation.startsOn ? window.from : allocation.startsOn;
  // A by-clock allocation runs by the clock on every open day (overtime D-09).
  const slots = slotsOf(calendar, from, window.to, () => allocation.byClock);
  const ends =
    scale === 'week'
      ? byWorkingDays(slots, end.minute)
      : byWorkingMinutes(slots, end, SCALE_MINUTES[scale], true);
  const start = startOf(allocation);
  // By the clock: the estimate's change counted along its own layout from the start.
  const delta = (at: Instant): number =>
    allocation.byClock
      ? estimateUntil(start, at, calendar, true) - estimateUntil(start, end, calendar, true)
      : signedMinutes(end, at, calendar);
  return ends
    .filter((at) => at.date >= window.from && cmp(at, start) > 0)
    .map((at) => onGrid(allocation.estimateMinutes + delta(at)))
    .filter((minutes) => minutes > 0);
};

const refused = (
  steps: number,
  start: Instant,
  end: Instant,
  estimateMinutes: number | null,
  refusal: GestureRefusal,
  byClock = false,
): GestureStep => ({
  steps,
  start,
  end,
  estimateMinutes,
  shifted: [],
  touchesPast: false,
  overflow: NO_OVERFLOW,
  refusal,
  byClock,
});

/**
 * A position from the save's answer: the edited allocation as it would be stored, every other
 * write, and the save's own `touchesPast`.
 */
export const stepOf = (
  steps: number,
  id: string,
  update: QueueUpdate,
  fallback: {
    readonly start: Instant;
    readonly end: Instant;
    readonly estimateMinutes?: number;
    readonly byClock?: boolean;
  },
): GestureStep => {
  // Dropped right behind an earlier part of its own split, it joins that part (D-20, AC-23): its
  // own write is then a removal, so the step keeps the aimed span and estimate (the drop sends
  // them) and the part it joins grows among the moves.
  const own = update.writes.find((w) => w.allocationId === id);
  const after = own?.after ?? null;
  // A sibling of its split this save joined into it (D-20, planner-tracker D-02) is not part of
  // what was asked: the save of this step's estimate would book it twice.
  const absorbed = update.writes.reduce(
    (sum, w) =>
      w.after === null && w.history.joinedInto === id && w.before?.kind === 'work'
        ? sum + w.before.estimateMinutes
        : sum,
    0,
  );
  const span =
    after === null
      ? fallback
      : after.kind === 'work'
        ? { start: startOf(after), end: endOf(after) }
        : {
            start: { date: after.startsOn, minute: 0 },
            end: { date: after.endsOn, minute: MINUTES_PER_DAY },
          };
  return {
    steps,
    ...span,
    estimateMinutes:
      after === null
        ? (fallback.estimateMinutes ?? null)
        : after.kind === 'work'
          ? after.estimateMinutes - absorbed
          : null,
    shifted: update.writes.filter((w) => w.allocationId !== id),
    touchesPast: update.touchesPast,
    overflow: own?.overflow ?? NO_OVERFLOW,
    refusal: null,
    byClock: after?.kind === 'work' ? after.byClock : (fallback.byClock ?? false),
  };
};

/** Only the period rules and a closed project can refuse a reachable position. */
const isGestureRefusal = (error: { readonly _tag: string; readonly rules?: unknown }): boolean =>
  error._tag === 'ProjectClosed' ||
  (Array.isArray(error.rules) &&
    error.rules.every((r) => r === 'outside_employment_period' || r === 'past_project_close_date'));

/**
 * Every position of `kind` for a work allocation at `scale` in the window, in step order, each
 * with the save's answer there: the allocation's new start, end and estimate, what else moves,
 * `touchesPast` and overflow — or the save's refusal (closed project, a start outside the
 * employment period or past the project's close date). A move lists the positions whose bar shows
 * in the window, a resize those whose end lands in it. Empty for a calendar with no working time.
 * On the hour and quarter steps the positions are those of the grabbed day's run (D-11, D-12).
 */
export const workGestureOutcomes = (input: WorkGestureInput): ReadonlyArray<GestureStep> => {
  const { allocation, kind, window, ctx } = input;
  if (window.to < window.from) return [];
  // Positions past the employment end are listed: the save refuses them, and the table says so.
  const calendar = withoutEmploymentEnd(ctx.calendar);
  const closeDate = ctx.projectCloseDates.get(allocation.projectId) ?? null;
  // The ids a save gives the parts it creates, in order: a detached run that is not the first is
  // the first part its save creates (`reflow` `detach`).
  let created: AllocationId[] = [];
  const recording: QueueContext = {
    ...ctx,
    newId: () => {
      const id = ctx.newId();
      created.push(id);
      return id;
    },
  };
  const save = (change: WorkChange) => {
    created = [];
    return changeWorkAllocation(input.queue, allocation.id, allocation.version, change, recording);
  };

  const steps: GestureStep[] = [];
  const outcome = (
    n: number,
    aimed: {
      readonly start: Instant;
      readonly end: Instant;
      readonly estimateMinutes: number;
      readonly byClock: boolean;
    },
    result: ReturnType<typeof save>,
    subject: () => string = () => allocation.id,
  ): GestureStep | null => {
    if (Either.isRight(result)) return stepOf(n, subject(), result.right, aimed);
    const error = result.left;
    // The allocation's own version is sent, so it never conflicts.
    if (error._tag === 'AllocationVersionConflict') throw error;
    // Grid and estimate rules cannot break on a listed position; any other rule the save could
    // answer makes the position unreachable (dropped, the rest numbered again).
    return isGestureRefusal(error)
      ? refused(n, aimed.start, aimed.end, aimed.estimateMinutes, error, aimed.byClock)
      : null;
  };
  const shows = (step: GestureStep | null): step is GestureStep =>
    step !== null &&
    step.end.date >= window.from &&
    !same(step.end, { date: window.from, minute: 0 });

  if (input.scale === 'week') {
    // The weeks board: the whole booking, in its own mode (D-11).
    if (kind === 'move') {
      for (const { steps: n, position: start } of numbered(
        moveStarts(input, calendar),
        (p) => p,
        startOf(allocation),
      )) {
        if (start.date > window.to) continue;
        const aimedEnd = layoutPastLimits(
          start,
          allocation.estimateMinutes,
          calendar,
          closeDate,
          allocation.byClock,
        ).end;
        // Cheap check first: the save's layout ends no earlier than the plain one (only fixed
        // blocks push it later), so a bar whose plain end is before the window never shows in it.
        if (aimedEnd.date < window.from) continue;
        const aimed = {
          start,
          end: aimedEnd,
          estimateMinutes: allocation.estimateMinutes,
          byClock: allocation.byClock,
        };
        const step = outcome(
          n,
          aimed,
          save({ startsOn: start.date, startsAtMinute: start.minute }),
        );
        if (shows(step)) steps.push(step);
      }
    } else {
      const start = startOf(allocation);
      for (const { steps: n, position: estimateMinutes } of numbered(
        endEstimates(input, calendar),
        (p) => p,
        allocation.estimateMinutes,
      )) {
        const aimedEnd = layoutPastLimits(
          start,
          estimateMinutes,
          calendar,
          closeDate,
          allocation.byClock,
        ).end;
        const step = outcome(
          n,
          { start, end: aimedEnd, estimateMinutes, byClock: allocation.byClock },
          save({ estimateMinutes }),
        );
        if (step !== null) steps.push(step);
      }
    }
    return renumbered(steps);
  }

  // The views with hours (D-11, D-12): the grabbed day's run, the place deciding the mode. A day
  // the booking has no piece on (a view loaded before another save) takes the whole booking, so the
  // drop meets the version check (AC-17) rather than an empty table.
  const run = runOf(allocation, kind, input.day);
  const firstPiece = run.pieces[0];
  const runStart: Instant =
    firstPiece === undefined
      ? startOf(allocation)
      : { date: firstPiece.date, minute: firstPiece.startsAtMinute };
  // The run as a booking of its own: what its steps are counted from.
  const alone = new WorkAllocation({
    ...allocation,
    startsOn: runStart.date,
    startsAtMinute: runStart.minute,
    estimateMinutes: run.minutes,
    pieces: [...run.pieces],
  });
  // A run that is not the whole booking is detached by the save; the first run keeps the id.
  const detachDay = run.whole ? undefined : firstPiece?.date;
  const subject = () => (run.whole || run.first ? allocation.id : (created[0] ?? allocation.id));
  const modeAt = (start: Instant, minutes: number) => leavesWorkingWindow(start, minutes, calendar);

  if (kind === 'move') {
    for (const { steps: n, position: start } of numbered(
      moveStarts({ ...input, allocation: alone }, calendar),
      (p) => p,
      runStart,
    )) {
      if (start.date > window.to) continue;
      const byClock = modeAt(start, run.minutes);
      const aimedEnd = layoutPastLimits(start, run.minutes, calendar, closeDate, byClock).end;
      if (aimedEnd.date < window.from) continue;
      const step = outcome(
        n,
        { start, end: aimedEnd, estimateMinutes: run.minutes, byClock },
        save({
          ...(detachDay === undefined ? {} : { detachDay }),
          startsOn: start.date,
          startsAtMinute: start.minute,
          byClock,
        }),
        subject,
      );
      if (shows(step)) steps.push(step);
    }
  } else {
    for (const { steps: n, position: estimateMinutes } of numbered(
      runEndEstimates(alone, input.scale, window, calendar),
      (p) => p,
      run.minutes,
    )) {
      const byClock = modeAt(runStart, estimateMinutes);
      const aimedEnd = layoutPastLimits(
        runStart,
        estimateMinutes,
        calendar,
        closeDate,
        byClock,
      ).end;
      const step = outcome(
        n,
        { start: runStart, end: aimedEnd, estimateMinutes, byClock },
        save({
          ...(detachDay === undefined ? {} : { detachDay }),
          // From where the run is drawn: a booking's stored start may lie before its first piece.
          startsOn: runStart.date,
          startsAtMinute: runStart.minute,
          estimateMinutes,
          byClock,
        }),
        subject,
      );
      if (step !== null) steps.push(step);
    }
  }
  return renumbered(steps);
};

/**
 * The run a gesture on the views with hours takes (D-11): the run of `day`, or of the first piece
 * for a move and the last for a resize. `whole` when it is the whole booking (a booking not laid
 * out yet is one run of its estimate); `first` when no piece lies before it.
 */
const runOf = (
  allocation: WorkAllocation,
  kind: GestureKind,
  day: IsoDate | undefined,
): {
  readonly pieces: ReadonlyArray<DayPiece>;
  readonly minutes: number;
  readonly whole: boolean;
  readonly first: boolean;
} => {
  const { pieces } = allocation;
  const grabbed =
    day ?? (kind === 'move' ? pieces[0]?.date : pieces[pieces.length - 1]?.date) ?? null;
  const run = grabbed === null ? [] : runAround(pieces, grabbed);
  if (run.length === 0 || run.length === pieces.length) {
    return { pieces, minutes: allocation.estimateMinutes, whole: true, first: true };
  }
  return {
    pieces: run,
    minutes: run.reduce((sum, p) => sum + p.endsAtMinute - p.startsAtMinute, 0),
    whole: false,
    first: run[0] === pieces[0],
  };
};

/**
 * The estimates of a run's right-edge resize on the hour and quarter steps (D-12): its end steps
 * through the clock time of every open day in the window, and the estimate is the run's clock time
 * from its start to there.
 */
const runEndEstimates = (
  run: WorkAllocation,
  scale: Exclude<Scale, 'week'>,
  window: GestureWindow,
  calendar: WorkCalendar,
): number[] => {
  const start = startOf(run);
  const from = window.from > run.startsOn ? window.from : run.startsOn;
  const slots = slotsOf(calendar, from, window.to, () => true);
  return byWorkingMinutes(slots, endOf(run), SCALE_MINUTES[scale], true)
    .filter((at) => at.date >= window.from && cmp(at, start) > 0)
    .map((at) => onGrid(estimateUntil(start, at, calendar, true)))
    .filter((minutes) => minutes > 0);
};

/**
 * `steps` (in step order) numbered again from the current position: a position the save refuses
 * as unreachable leaves no hole, so one key press is always one listed position (AC-11, AC-19).
 */
const renumbered = (steps: ReadonlyArray<GestureStep>): GestureStep[] => {
  const earlier = steps.filter((s) => s.steps < 0).length;
  return steps.map((s, i) => ({ ...s, steps: i < earlier ? i - earlier : i - earlier + 1 }));
};

// ─── Leave ──────────────────────────────────────────────────────────────────────────────────────

/** A leave position: its new whole days, `steps` working days from where it is. */
export interface LeavePosition {
  readonly steps: number;
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate;
}

/**
 * The positions of `kind` for a leave booking in the window, by the person's working days (D-11,
 * AC-20): a move keeps its count of working days and shows in the window; a resize moves its last
 * day within the window, never before its first. Empty when the person has no working weekday.
 */
export const leavePositions = (
  leave: Pick<LeaveAllocation, 'startsOn' | 'endsOn'>,
  kind: GestureKind,
  window: GestureWindow,
  calendar: Pick<WorkCalendar, 'terms' | 'holidays'>,
): ReadonlyArray<LeavePosition> => {
  if (window.to < window.from || calendar.terms.workingDays.length === 0) return [];
  const isWorking = (date: IsoDate) => isWorkingDay(calendar.terms, calendar.holidays, date);
  // Any 7 days hold a working weekday; the window bounds how far the steps go.
  const step = (date: IsoDate, direction: 1 | -1): IsoDate => {
    let next = addDays(date, direction);
    while (!isWorking(next)) next = addDays(next, direction);
    return next;
  };
  let first = leave.startsOn;
  while (!isWorking(first) && first < leave.endsOn) first = addDays(first, 1);
  let last = leave.endsOn;
  while (!isWorking(last) && last > first) last = addDays(last, -1);

  const earlier: LeavePosition[] = [];
  const later: LeavePosition[] = [];
  if (kind === 'move') {
    for (let s = first, e = last, n = -1; ; n--) {
      s = step(s, -1);
      e = step(e, -1);
      if (e < window.from) break;
      if (s <= window.to) earlier.push({ steps: n, startsOn: s, endsOn: e });
    }
    for (let s = first, e = last, n = 1; ; n++) {
      s = step(s, 1);
      e = step(e, 1);
      if (s > window.to) break;
      if (e >= window.from) later.push({ steps: n, startsOn: s, endsOn: e });
    }
  } else {
    for (let e = last, n = -1; ; n--) {
      e = step(e, -1);
      if (e < leave.startsOn || e < window.from) break;
      if (e <= window.to) earlier.push({ steps: n, startsOn: leave.startsOn, endsOn: e });
    }
    for (let e = last, n = 1; ; n++) {
      e = step(e, 1);
      if (e > window.to) break;
      if (e >= window.from) later.push({ steps: n, startsOn: leave.startsOn, endsOn: e });
    }
  }
  return [...earlier.reverse(), ...later];
};

/** A leave position the save refuses, at its aimed whole days. */
export const refusedLeaveStep = (position: LeavePosition, refusal: GestureRefusal): GestureStep =>
  refused(
    position.steps,
    { date: position.startsOn, minute: 0 },
    { date: position.endsOn, minute: MINUTES_PER_DAY },
    null,
    refusal,
  );
