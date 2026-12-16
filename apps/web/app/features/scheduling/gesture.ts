import type {
  GestureScale,
  GestureStepKind,
  GestureStepOutcome,
  GestureStepRefusal,
  GestureStepTable,
} from '@arv/contracts/scheduling';
import {
  ALLOCATION_MESSAGE,
  type AllocationActionResult,
  clockText,
  estimateHours,
  estimateText,
  type MoveValues,
  termsRuleErrors,
} from './allocation';
import { dayColumnAt, dayName, dayRangeName } from './day-view';

// The shared gesture layer's model (schedule-effort-allocations ADR-0003; D-12–D-14, D-16; AC-06,
// AC-09–AC-11, AC-17, AC-19). One state machine for every view and every input: the pointer and the
// keys only aim — at an instant under the pointer, or a number of steps — and every step is a
// lookup in the outcome table fetched once at gesture start. The view supplies a `TimeScale`
// (pointer x ↔ instant on its grid, its step and window); nothing here touches the DOM.
//
//   idle ─start→ loading ─loaded→ stepping ─drop→ saving ─settled→ idle
//                   │                 │              └─confirm-past→ confirming ─confirm→ saving
//                   └─cancel/failed→ idle ←cancel─────────────────────────────┘ (cancel)

/** A point on the company calendar: a date and minutes from midnight (OpenAPI `AllocationInstant`). */
export type Instant = { readonly date: string; readonly minute: number };

/**
 * Where an allocation lies, from its start to its (computed) end. `byClock`: laid out by the clock
 * (overtime D-01, D-09) — in clock time, past 24:00 on from 00:00 of the next day; a view draws
 * it so. A booking over midnight or several days is one allocation with a piece per day
 * (planner-tracker D-01). On the views with hours the place decides the mode (D-12).
 */
export type Span = {
  readonly startsAt: Instant;
  readonly endsAt: Instant;
  readonly byClock?: boolean;
};

/** A bar's mode as a span carries it: `{ byClock: true }`, or nothing for ordinary work. */
export const byClockOf = (bar: { readonly byClock?: boolean | undefined }): { byClock?: true } =>
  bar.byClock === true ? { byClock: true } : {};

/**
 * `move` (start moves, estimate kept) or `end` (right edge, estimate changes; no left edge, D-14).
 * On the views with hours both take the run of the grabbed day (planner-tracker D-11); the
 * contract's `detach` (D-03) is not sent any more.
 */
export type GestureKind = Exclude<GestureStepKind, 'detach'>;

/** A rectangle's horizontal extent in viewport pixels. */
export type Extent = { readonly left: number; readonly right: number };

/**
 * What a view supplies to the layer (ADR-0003 «Steps per view»): its step (`scale`, the outcome
 * table's query), the window the table covers, and its geometry — the instant under a pointer and
 * where a span is drawn. The layer knows nothing of weeks, days or hours beyond this.
 */
export type TimeScale = {
  /** weeks board / day columns: `week` (one working day); week view: `day` (one hour); timeline: `quarter`. */
  readonly scale: GestureScale;
  /** The window's first day and its number of weeks, as the view read them. */
  readonly from: string;
  readonly weeks: number;
  /**
   * The instant under `clientX`, kept inside the window (no auto-scroll); null before layout.
   * Every hour of the day is reachable on every view (planner-tracker D-07).
   */
  readonly at: (clientX: number) => Instant | null;
  /** Where `span` is drawn, clipped to the window; null before layout. */
  readonly extent: (span: Span) => Extent | null;
  /**
   * When set, the pointer aims by steps instead of at an instant: the signed steps under `clientX`
   * (leave on the one-day timeline: past the day's start −1, past its end +1, else 0; owner ruling
   * 2026-12-03 on open question 5). Null before layout.
   */
  readonly stepAt?: (clientX: number) => number | null;
};

/** One step of each scale, as the keyboard help and the mode announcement say it (AC-19). */
export const STEP_NAME: Record<GestureScale, string> = {
  week: 'one working day',
  // Every hour of the day is reachable (planner-tracker D-07), evenings and nights too.
  day: 'one hour',
  quarter: '15 minutes',
};

/** What a gesture drags, and from where. */
export type Gesture = {
  readonly allocationId: string;
  /**
   * The version of the allocation as the bar showed it; the drop sends it (AC-17). Not the outcome
   * table's: that is read fresh at the gesture start, so a change saved before the gesture began
   * would otherwise go unnoticed and be overwritten.
   */
  readonly version: number;
  readonly kind: GestureKind;
  /** Leave: whole days (D-11); a work allocation: start + estimate (D-01). */
  readonly leave: boolean;
  /** The allocation before the gesture (not clipped to the window). */
  readonly origin: Span;
  /** Work's estimate before the gesture; null for leave. */
  readonly estimateMinutes: number | null;
  /** The instant the pointer grabbed a moved bar at; null for the end and for keys. */
  readonly grab: Instant | null;
  /** The view's step (the table's `scale`). */
  readonly scale: GestureScale;
  /** The project or leave type as the bar names it. */
  readonly projectName: string;
  readonly personName: string;
  /** Run with the keys (AC-19): announced by mode, stepped with arrows, focus kept on the bar. */
  readonly keyboard?: boolean;
  /**
   * The hour and quarter steps (planner-tracker D-11): the grabbed day, whose run the gesture takes
   * — the table and the drop name it. `origin` is then the run, and `estimateMinutes` its minutes.
   */
  readonly day?: string;
  /**
   * The run is a part of a booking with other runs (D-11): the save detaches it, so the bar stays
   * where it is, dimmed, and the grid outlines the run's new place.
   */
  readonly runOnly?: boolean;
  /** Whose row the bar is on, and its project: where the grids draw the step's outlines (AC-09). */
  readonly employeeId?: string;
  readonly projectId?: string;
};

/** What each kind is called while it runs: the preview's title, the keyboard mode announcement. */
export const GESTURE_TITLE: Record<GestureKind, string> = {
  move: 'Moving',
  end: 'Changing the end of',
};

/**
 * «Moving Atlas CRM»; «Moving Tue 17 Nov of Atlas CRM» when the gesture takes one run of a booking
 * with others (planner-tracker D-11): the preview's title, the mode's words.
 */
export const gestureTitle = (gesture: Gesture) =>
  gesture.runOnly && gesture.day
    ? `${GESTURE_TITLE[gesture.kind]} ${dayName(gesture.day)} of ${gesture.projectName}`
    : `${GESTURE_TITLE[gesture.kind]} ${gesture.projectName}`;

/** The keys of a keyboard gesture (AC-19; Enter on an idle bar opens its form). */
export const GESTURE_KEYS: Readonly<Record<string, GestureKind>> = {
  m: 'move',
  e: 'end',
};

/** The bar's description for keyboard users (`aria-describedby`). */
export const gestureKeysHelp = (scale: GestureScale) =>
  scale === 'week'
    ? `Press M to move or E to change the end. Then the left and right arrow keys step ${STEP_NAME[scale]}, Enter saves, Escape cancels.`
    : `Press M to move or E to change the end; on a booking over several days they take its first day shown, and its other days stay. Then the left and right arrow keys step ${STEP_NAME[scale]}, Enter saves, Escape cancels.`;

const DAY = 86_400_000;
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);

const isMidnightEnd = (span: Span) =>
  span.endsAt.minute === 0 && span.endsAt.date > span.startsAt.date;

/**
 * A run of a work bar (planner-tracker D-11): its pieces glued through midnight (one ends at 24:00,
 * the next starts at 00:00 of the next day). On the views with hours a gesture takes the run of the
 * grabbed day; a booking of one run moves whole.
 */
export type BarRun = {
  /** Its days, in order: the grabbed one names it to the table and the drop (`date`, `detachDay`). */
  readonly days: ReadonlyArray<string>;
  /** From its first piece's start to its last piece's end. */
  readonly span: Span;
  /** The time it takes. */
  readonly minutes: number;
};

/**
 * The runs of a work bar (planner-tracker D-11), from its pieces in the view's window, each from its
 * first piece's start to its last piece's end, as the api counts the run's steps. None without a
 * piece in the window: a gesture then takes the whole booking. A run the window cuts is taken as
 * far as it shows.
 */
export function runsOf(bar: {
  readonly byClock?: boolean | undefined;
  readonly pieces: ReadonlyArray<{
    readonly date: string;
    readonly startMinute: number;
    readonly endMinute: number;
  }>;
}): ReadonlyArray<BarRun> {
  const pieces = bar.pieces
    .filter((p) => p.endMinute > p.startMinute)
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.startMinute - b.startMinute));
  const groups: Array<Array<(typeof pieces)[number]>> = [];
  for (const p of pieces) {
    const group = groups[groups.length - 1];
    const last = group?.[group.length - 1];
    const glued =
      last !== undefined &&
      last.endMinute === 1440 &&
      p.startMinute === 0 &&
      dayNumber(p.date) === dayNumber(last.date) + 1;
    if (group && glued) group.push(p);
    else groups.push([p]);
  }
  return groups.map((group) => {
    const first = group[0] as (typeof pieces)[number];
    const last = group[group.length - 1] as (typeof pieces)[number];
    return {
      days: [...new Set(group.map((p) => p.date))],
      span: {
        startsAt: { date: first.date, minute: first.startMinute },
        endsAt: { date: last.date, minute: last.endMinute },
        ...byClockOf(bar),
      },
      minutes: group.reduce((sum, p) => sum + p.endMinute - p.startMinute, 0),
    };
  });
}

/**
 * The run of `runs` a press on `date` takes (planner-tracker D-11): the one with a piece that day,
 * else the last one before it (the night or weekend after it), else the first.
 */
export function runAt(runs: ReadonlyArray<BarRun>, date: string): BarRun | null {
  return (
    runs.find((r) => r.days.includes(date)) ??
    runs.filter((r) => (r.days[0] ?? '') <= date).at(-1) ??
    runs[0] ??
    null
  );
}

/** «Wed 18 Nov – Fri 20 Nov» on a day step or for leave; «Wed 18 Nov 10:00 – Thu 19 Nov 14:00» finer. */
export function spanName(span: Span, scale: GestureScale, leave: boolean): string {
  if (leave || scale === 'week') return dayRangeName(span.startsAt.date, span.endsAt.date);
  const start = `${dayName(span.startsAt.date)} ${clockText(Math.round(span.startsAt.minute))}`;
  const end = `${dayName(span.endsAt.date)} ${clockText(Math.round(span.endsAt.minute))}`;
  return `${start} – ${end}`;
}

/** What the live region says when a keyboard mode is chosen (AC-19). */
export const gestureModeText = (gesture: Gesture) =>
  `${gestureTitle(gesture)}, ${spanName(gesture.origin, gesture.scale, gesture.leave)}. Left and right arrow keys: ${STEP_NAME[gesture.scale]}. Enter saves, Escape cancels.`;

/**
 * Where the input points: the instant under the pointer, or a signed number of steps from the
 * current position (0 = where it was).
 */
export type Aim =
  | { readonly by: 'point'; readonly at: Instant }
  | { readonly by: 'steps'; readonly steps: number };

/** What the view tells the user after a gesture: saved, or why it went back. */
export type Notice = { readonly tone: 'done' | 'refused'; readonly text: string };

export type GestureState =
  | { readonly phase: 'idle'; readonly notice: Notice | null }
  /** The table is on its way («calculating»); the latest aim and a release wait for it. */
  | {
      readonly phase: 'loading';
      readonly gesture: Gesture;
      readonly aim: Aim;
      readonly dropped: boolean;
    }
  /** `outcome` null: at the starting position (not in the table). */
  | {
      readonly phase: 'stepping';
      readonly gesture: Gesture;
      readonly table: GestureStepTable;
      readonly outcome: GestureStepOutcome | null;
    }
  /** The drop is sent (`attempt` tells two sends of one gesture apart). */
  | {
      readonly phase: 'saving';
      readonly gesture: Gesture;
      readonly table: GestureStepTable;
      readonly outcome: GestureStepOutcome;
      readonly confirm: boolean;
      readonly attempt: number;
      /** Sent after the past-change confirmation: what it listed, shown until the answer. */
      readonly affected?: ReadonlyArray<MoveValues>;
    }
  /** The drop touches days before today: confirm what it moves first (D-09, AC-06). */
  | {
      readonly phase: 'confirming';
      readonly gesture: Gesture;
      readonly table: GestureStepTable;
      readonly outcome: GestureStepOutcome;
      readonly affected: ReadonlyArray<MoveValues>;
    };

export type GestureEvent =
  | { readonly type: 'start'; readonly gesture: Gesture; readonly aim: Aim }
  | { readonly type: 'aim'; readonly aim: Aim }
  | { readonly type: 'loaded'; readonly table: GestureStepTable }
  | { readonly type: 'failed'; readonly text: string }
  | { readonly type: 'drop' }
  | { readonly type: 'cancel'; readonly notice?: Notice }
  | { readonly type: 'confirm-past'; readonly affected: ReadonlyArray<MoveValues> }
  | { readonly type: 'confirm' }
  | { readonly type: 'settled'; readonly notice: Notice | null };

export const IDLE: GestureState = { phase: 'idle', notice: null };

export const isGestureKind = (value: string): value is GestureKind =>
  value === 'move' || value === 'end';
export const isGestureScale = (value: string): value is GestureScale =>
  value === 'week' || value === 'day' || value === 'quarter';

/** What the board's allocation route answers the layer's table read (JSON). */
export type GestureTableResult =
  | { readonly ok: true; readonly table: GestureStepTable }
  | { readonly ok: false; readonly text: string };

/** The layer's table read: the board's allocation route with `gesture` set. */
export const gestureTableHref = (
  base: string,
  query: {
    readonly allocationId: string;
    readonly kind: GestureKind;
    readonly scale: GestureScale;
    readonly from: string;
    readonly weeks: number;
    /** The hour and quarter steps: the grabbed day, whose run the table is of (D-11). */
    readonly date?: string | undefined;
  },
) =>
  `${base}?${new URLSearchParams({
    gesture: query.kind,
    scale: query.scale,
    allocationId: query.allocationId,
    from: query.from,
    weeks: String(query.weeks),
    ...(query.date ? { date: query.date } : {}),
  })}`;

/** The gesture an active state belongs to, or null when idle. */
export const gestureOf = (state: GestureState): Gesture | null =>
  state.phase === 'idle' ? null : state.gesture;

/** The position a state shows: null while loading, at the start, or idle. */
export const outcomeOf = (state: GestureState): GestureStepOutcome | null =>
  state.phase === 'idle' || state.phase === 'loading' ? null : state.outcome;

/** Minutes since the epoch on the company calendar, to compare instants. */
export const minutesOf = (at: Instant) => dayNumber(at.date) * 1440 + at.minute;

/**
 * The position the input points at; null for the starting position. By point: a moved bar keeps
 * the distance between the grabbed instant and its start, an end follows the pointer, and the
 * nearest position in the table wins (ties keep the smaller step). On a day step and for leave the
 * distance counts whole calendar days (a weekend lands on the closer working day); on the hour and
 * 15-minute steps it counts minutes. By steps: that position, or the last one reachable that way.
 */
export function resolveAim(
  table: GestureStepTable,
  gesture: Gesture,
  aim: Aim,
): GestureStepOutcome | null {
  if (aim.by === 'steps') {
    if (aim.steps === 0) return null;
    const exact = table.positions.find((p) => p.steps === aim.steps);
    if (exact) return exact;
    const sameWay = table.positions.filter((p) => Math.sign(p.steps) === Math.sign(aim.steps));
    if (sameWay.length === 0) return null;
    return sameWay.reduce((best, p) =>
      Math.abs(p.steps - aim.steps) < Math.abs(best.steps - aim.steps) ? p : best,
    );
  }
  const byDay = gesture.leave || gesture.scale === 'week';
  const value = (at: Instant) => (byDay ? dayNumber(at.date) * 1440 : minutesOf(at));
  const { origin } = gesture;
  // A run moves like a booking of its own: its start, by the grab offset (planner-tracker D-11).
  const moves = gesture.kind === 'move';
  const field = moves ? 'startsAt' : 'endsAt';
  const wanted = moves
    ? value(origin.startsAt) + value(aim.at) - value(gesture.grab ?? aim.at)
    : value(aim.at);
  // An end at midnight belongs to the day before (its last working minute is there).
  const endValue = (span: Span) =>
    byDay && isMidnightEnd(span) ? value(span.endsAt) - 1440 : value(span.endsAt);
  const at = (span: Span) => (field === 'startsAt' ? value(span.startsAt) : endValue(span));
  let best: GestureStepOutcome | null = null;
  let bestDistance = Math.abs(at(origin) - wanted);
  let bestSteps = 0;
  for (const p of table.positions) {
    const distance = Math.abs(at(p) - wanted);
    if (distance < bestDistance || (distance === bestDistance && Math.abs(p.steps) < bestSteps)) {
      best = p;
      bestDistance = distance;
      bestSteps = Math.abs(p.steps);
    }
  }
  return best;
}

/** A refused position in the user's words, as the form says it. */
export function refusalText(refusal: GestureStepRefusal, projectName: string): string {
  if (refusal.code === 'scheduling.project_closed') return ALLOCATION_MESSAGE.closed(projectName);
  const errors = termsRuleErrors(refusal.rules, refusal.lastBookableDate);
  const messages = [...new Set(Object.values(errors).flat())];
  if (messages.length > 0) return messages.join(' ');
  return refusal.code === 'scheduling.outside_employment_period'
    ? ALLOCATION_MESSAGE.startOutsideEmployment(refusal.lastBookableDate)
    : ALLOCATION_MESSAGE.startPastClose(refusal.lastBookableDate);
}

/**
 * A refused drop or table read in one sentence (AC-17): the server's reason; for a concurrent
 * change, who changed it — the view then shows where they left it.
 */
export function failureText(result: Extract<AllocationActionResult, { ok: false }>): string {
  switch (result.kind) {
    case 'error':
      return result.error;
    case 'invalid': {
      const messages = [
        ...new Set([
          ...Object.values(result.fieldErrors).flat(),
          ...(result.error ? [result.error] : []),
        ]),
      ];
      return messages.length > 0 ? messages.join(' ') : 'The allocation could not be saved.';
    }
    case 'conflict':
      return `${result.changedBy} changed this allocation meanwhile. It is shown where they left it.`;
    case 'confirm-past':
      return 'This change needs a confirmation.';
  }
}

/** The drop's form fields: the ordinary change with the version the bar showed (AC-17). */
export function dropFields(gesture: Gesture, outcome: GestureStepOutcome): Record<string, string> {
  const base = {
    intent: 'gesture',
    kind: gesture.kind,
    allocationId: gesture.allocationId,
    version: String(gesture.version),
    projectName: gesture.projectName,
  };
  if (gesture.leave) {
    // Leave keeps whole days (D-11): a move sends both days, an end only the last one.
    return gesture.kind === 'move'
      ? { ...base, leave: 'true', startsOn: outcome.startsAt.date, endsOn: outcome.endsAt.date }
      : { ...base, leave: 'true', endsOn: outcome.endsAt.date };
  }
  const start = {
    startsOn: outcome.startsAt.date,
    startsAtMinute: String(Math.round(outcome.startsAt.minute)),
  };
  const estimate = String(outcome.estimateMinutes ?? gesture.estimateMinutes ?? 0);
  // The weeks board: the whole booking in its mode, a move its new start, an end its estimate.
  if (gesture.scale === 'week') {
    return gesture.kind === 'move' ? { ...base, ...start } : { ...base, estimateMinutes: estimate };
  }
  // The views with hours (planner-tracker D-11, D-12): the grabbed day's run, put where the step
  // says, in the mode the place gives it. An end sends the run's start too: the step's start.
  return {
    ...base,
    ...(gesture.day ? { detachDay: gesture.day } : {}),
    ...start,
    ...(gesture.kind === 'end' ? { estimateMinutes: estimate } : {}),
    byClock: String(outcome.byClock === true),
  };
}

/**
 * How letting go at `outcome` changes the mode on the views with hours (planner-tracker D-12): the
 * place decides — `clock` when ordinary work leaves the working window, `ordinary` when by-clock
 * work comes back inside it, else null. The weeks board keeps the mode.
 */
export function modeChange(
  gesture: Gesture,
  outcome: GestureStepOutcome | null,
): 'clock' | 'ordinary' | null {
  if (gesture.leave || gesture.scale === 'week' || outcome === null) return null;
  const was = gesture.origin.byClock === true;
  const now = outcome.byClock === true;
  return was === now ? null : now ? 'clock' : 'ordinary';
}

/** What the view says after a saved drop. */
export const savedText = (gesture: Gesture, outcome: GestureStepOutcome) =>
  `${gesture.projectName} for ${gesture.personName} now runs ${spanName(outcome, gesture.scale, gesture.leave)}.`;

/** Letting go at `outcome`: nothing at the start, the reason on a refused position, else a save. */
function dropAt(
  gesture: Gesture,
  table: GestureStepTable,
  outcome: GestureStepOutcome | null,
): GestureState {
  if (outcome === null) return IDLE;
  if (outcome.refusal !== null) {
    return {
      phase: 'idle',
      notice: { tone: 'refused', text: refusalText(outcome.refusal, gesture.projectName) },
    };
  }
  return { phase: 'saving', gesture, table, outcome, confirm: false, attempt: 1 };
}

export function gestureReducer(state: GestureState, event: GestureEvent): GestureState {
  switch (event.type) {
    case 'start':
      return state.phase === 'idle'
        ? { phase: 'loading', gesture: event.gesture, aim: event.aim, dropped: false }
        : state;
    case 'aim':
      if (state.phase === 'loading') return { ...state, aim: event.aim };
      if (state.phase === 'stepping') {
        const outcome = resolveAim(state.table, state.gesture, event.aim);
        return outcome === state.outcome ? state : { ...state, outcome };
      }
      return state;
    case 'loaded': {
      if (state.phase !== 'loading') return state;
      const { table } = event;
      if (table.allocationId !== state.gesture.allocationId || table.kind !== state.gesture.kind) {
        return state;
      }
      const outcome = resolveAim(table, state.gesture, state.aim);
      return state.dropped
        ? dropAt(state.gesture, table, outcome)
        : { phase: 'stepping', gesture: state.gesture, table, outcome };
    }
    case 'failed':
      return state.phase === 'loading'
        ? { phase: 'idle', notice: { tone: 'refused', text: event.text } }
        : state;
    case 'drop':
      if (state.phase === 'loading') return { ...state, dropped: true };
      if (state.phase === 'stepping') return dropAt(state.gesture, state.table, state.outcome);
      return state;
    case 'cancel':
      return state.phase === 'loading' || state.phase === 'stepping' || state.phase === 'confirming'
        ? { phase: 'idle', notice: event.notice ?? null }
        : state;
    case 'confirm-past':
      return state.phase === 'saving' && !state.confirm
        ? {
            phase: 'confirming',
            gesture: state.gesture,
            table: state.table,
            outcome: state.outcome,
            affected: event.affected,
          }
        : state;
    case 'confirm':
      return state.phase === 'confirming'
        ? {
            phase: 'saving',
            gesture: state.gesture,
            table: state.table,
            outcome: state.outcome,
            confirm: true,
            attempt: 2,
            affected: state.affected,
          }
        : state;
    case 'settled':
      return state.phase === 'saving' ? { phase: 'idle', notice: event.notice } : state;
  }
}

/** One neighbour the step moves, as the preview lists it (D-05, D-06, D-16). */
export type PreviewShift = {
  readonly key: string;
  readonly name: string;
  /** «Thu 19 Nov 09:00 – Fri 20 Nov 13:00», or «removed». */
  readonly to: string;
};

/** What one step shows: the new span and estimate, what moves, or why it would be refused. */
export type Preview = {
  /** «Wed 18 Nov – Fri 20 Nov» (day step), «Wed 18 Nov 10:00 – Thu 19 Nov 14:00» (finer). */
  readonly dates: string;
  /** «Estimate 12h», or «Estimate 12h → 16h» for an end; null for leave. */
  readonly estimate: string | null;
  /** Back where it started: nothing would change. */
  readonly unchanged: boolean;
  readonly shifted: ReadonlyArray<PreviewShift>;
  /** The drop changes time before today: it will ask to confirm (AC-06). */
  readonly touchesPast: boolean;
  /** How the mode changes (planner-tracker D-12): «turns by the clock», «back in working hours». */
  readonly mode: string | null;
  /** Saved anyway, marked needs attention (D-17, AC-08). */
  readonly overflow: string | null;
  readonly refusal: string | null;
  /** The one line the live region reads (the domain result, not «item moved»). */
  readonly announcement: string;
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function previewOf(gesture: Gesture, outcome: GestureStepOutcome | null): Preview {
  const span = outcome ?? gesture.origin;
  const dates = spanName(span, gesture.scale, gesture.leave);
  const before = gesture.estimateMinutes;
  const after = outcome?.estimateMinutes ?? before;
  const estimate =
    gesture.leave || after === null
      ? null
      : gesture.kind === 'end' && before !== null && after !== before
        ? `Estimate ${estimateText(before)} → ${estimateText(after)}`
        : `Estimate ${estimateText(after)}`;
  if (outcome === null) {
    return {
      dates,
      estimate,
      unchanged: true,
      shifted: [],
      touchesPast: false,
      mode: null,
      overflow: null,
      refusal: null,
      announcement: `${dates}. Where it was, nothing changes.`,
    };
  }
  const refusal =
    outcome.refusal === null ? null : refusalText(outcome.refusal, gesture.projectName);
  // A run of a booking with others lists the booking's own parts too: the days that stay.
  const shifted = outcome.shifted
    .filter((m) => gesture.runOnly === true || m.allocationId !== gesture.allocationId)
    .map(
      (m, i): PreviewShift => ({
        key: m.allocationId ?? `new-${i}`,
        name: m.title ? `${m.project.name} · ${m.title}` : m.project.name,
        to: m.after === null ? 'removed' : spanName(m.after, gesture.scale, false),
      }),
    );
  const limits = [
    outcome.overflow.pastEmploymentEnd ? 'the employment end' : null,
    outcome.overflow.pastProjectClose ? 'the project close date' : null,
  ].filter(Boolean);
  const overflow =
    limits.length > 0
      ? `Runs past ${limits.join(' and ')}: it will be saved and marked needs attention.`
      : null;
  const moves =
    shifted.length === 0
      ? 'Nothing else moves.'
      : `${plural(shifted.length, 'other allocation')} ${shifted.length === 1 ? 'moves' : 'move'}.`;
  const past = outcome.touchesPast
    ? 'Changes time before today: you will be asked to confirm.'
    : null;
  const change = modeChange(gesture, outcome);
  const mode =
    change === 'clock'
      ? 'Outside working hours: turns by the clock and stays where it is put.'
      : change === 'ordinary'
        ? 'Back in working hours: laid out over the working window again.'
        : null;
  const announcement = [
    `${dates}.`,
    ...(refusal ? [refusal] : [estimate ? `${estimate}.` : null, mode, moves, past, overflow]),
  ]
    .filter(Boolean)
    .join(' ');
  return {
    dates,
    estimate,
    unchanged: false,
    shifted,
    touchesPast: outcome.touchesPast,
    mode,
    overflow,
    refusal,
    announcement,
  };
}

/**
 * A start's move in words (AC-09): «+30m», «−1h», «+2.5h», whole days «+2d». Minutes under an
 * hour, hours as the estimate says them, whole days in days.
 */
export function deltaText(minutes: number): string {
  const abs = Math.abs(Math.round(minutes));
  const sign = minutes < 0 ? '\u2212' : '+';
  if (abs === 0) return '';
  if (abs % 1440 === 0) return `${sign}${abs / 1440}d`;
  if (abs < 60) return `${sign}${abs}m`;
  return `${sign}${estimateHours(abs)}h`;
}

/**
 * One allocation the shown step writes, as the grids outline it (planner-tracker AC-09): on its
 * project's row, at its new place — or, gone (joined away or removed), at its old place crossed
 * out. The bar itself stays where it is, dimmed.
 */
export type StepOutline = {
  readonly key: string;
  /** The project row it is drawn on. */
  readonly projectId: string;
  /** Where it is drawn: its new span, or the old one when it is gone. */
  readonly span: Span;
  /** «+30m», «−1h»; «new», «joined», «removed»; empty when its start stays. */
  readonly label: string;
  readonly gone: boolean;
};

/**
 * Every write of the shown step as an outline (AC-09): each allocation in `shifted` but the
 * dragged one, which the view draws itself — a kept part that grows by a join is one outline, the
 * part it took is gone («joined»). A run of a booking with others (planner-tracker D-11) is
 * outlined at its new place with the booking's own parts too (the days that stay), since the bar
 * stays put. Nothing at the start or on a refused position.
 */
export function stepOutlines(
  gesture: Gesture,
  outcome: GestureStepOutcome | null,
): ReadonlyArray<StepOutline> {
  if (outcome === null || outcome.refusal !== null) return [];
  const runOnly = gesture.runOnly === true;
  const outlines: StepOutline[] = [];
  if (runOnly && gesture.projectId) {
    const delta =
      gesture.kind === 'end'
        ? minutesOf(outcome.endsAt) - minutesOf(gesture.origin.endsAt)
        : minutesOf(outcome.startsAt) - minutesOf(gesture.origin.startsAt);
    outlines.push({
      key: 'run',
      projectId: gesture.projectId,
      span: {
        startsAt: outcome.startsAt,
        endsAt: outcome.endsAt,
        ...(outcome.byClock === true ? { byClock: true } : {}),
      },
      label: deltaText(delta),
      gone: false,
    });
  }
  outcome.shifted.forEach((m, i) => {
    if (!runOnly && m.allocationId === gesture.allocationId) return;
    const key = `${m.allocationId ?? 'new'}-${i}`;
    if (m.after === null) {
      if (m.before === null) return;
      const joined = outcome.shifted.some(
        (o) => o.kind === 'joined' && o.project.id === m.project.id,
      );
      outlines.push({
        key,
        projectId: m.project.id,
        span: { ...m.before, ...byClockOf(m) },
        label: joined ? 'joined' : 'removed',
        gone: true,
      });
      return;
    }
    const delta =
      m.before === null ? null : minutesOf(m.after.startsAt) - minutesOf(m.before.startsAt);
    outlines.push({
      key,
      projectId: m.project.id,
      span: { ...m.after, ...byClockOf(m) },
      label:
        delta === null ? 'new' : delta === 0 && m.kind === 'joined' ? 'joined' : deltaText(delta),
      gone: false,
    });
  });
  return outlines;
}

/**
 * The time scale of a grid of equal day columns (the day view today; the weeks board's days): each
 * column one calendar day, a day's minutes spread over its width. `columns` measures the first day
 * column and the column width at call time (it follows scroll); null before layout.
 */
export function dayColumnsScale({
  scale,
  days,
  weeks,
  columns,
}: {
  readonly scale: GestureScale;
  readonly days: ReadonlyArray<string>;
  readonly weeks: number;
  readonly columns: () => { readonly left: number; readonly width: number } | null;
}): TimeScale {
  const first = days[0] ?? '';
  const index = (date: string) =>
    Math.min(days.length - 1, Math.max(0, dayNumber(date) - dayNumber(first)));
  return {
    scale,
    from: first,
    weeks,
    at: (clientX) => {
      const c = columns();
      if (!c || c.width <= 0 || days.length === 0) return null;
      const { date, share } = dayColumnAt(days, c, clientX);
      return { date, minute: Math.min(1439, Math.round(share * 1440)) };
    },
    extent: (span) => {
      const c = columns();
      if (!c || c.width <= 0 || days.length === 0) return null;
      const lastDay = isMidnightEnd(span)
        ? (days[index(span.endsAt.date) - 1] ?? span.endsAt.date)
        : span.endsAt.date;
      return {
        left: c.left + index(span.startsAt.date) * c.width,
        right: c.left + (index(lastDay) + 1) * c.width,
      };
    },
  };
}
