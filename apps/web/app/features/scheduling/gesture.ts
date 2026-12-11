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
 * it so. A saved
 * allocation lies on one day (schedule-effort-allocations D-22); a gesture step may span several,
 * its later days being the parts the save cuts off. A gesture keeps the mode (overtime BRIEF «Gestures»).
 */
export type Span = {
  readonly startsAt: Instant;
  readonly endsAt: Instant;
  readonly byClock?: boolean;
};

/** A bar's mode as a span carries it: `{ byClock: true }`, or nothing for ordinary work. */
export const byClockOf = (bar: { readonly byClock?: boolean | undefined }): { byClock?: true } =>
  bar.byClock === true ? { byClock: true } : {};

/** `move` (start moves, estimate kept) or `end` (right edge, estimate changes); no left edge (D-14). */
export type GestureKind = GestureStepKind;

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
   * `anyTime`: a by-clock move (overtime AC-11) may aim at any time of day, so a view whose cells
   * are working windows reads every day as 00:00–24:00; other views ignore it.
   */
  readonly at: (clientX: number, options?: { readonly anyTime?: boolean }) => Instant | null;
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
  day: 'one working hour',
  quarter: '15 working minutes',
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
};

/** What each kind is called while it runs: the preview's title, the keyboard mode announcement. */
export const GESTURE_TITLE: Record<GestureKind, string> = {
  move: 'Moving',
  end: 'Changing the end of',
};

/** The keys of a keyboard gesture (AC-19; Enter on an idle bar opens its form). */
export const GESTURE_KEYS: Readonly<Record<string, GestureKind>> = { m: 'move', e: 'end' };

/** The bar's description for keyboard users (`aria-describedby`). */
export const gestureKeysHelp = (scale: GestureScale) =>
  `Press M to move or E to change the end. Then the left and right arrow keys step ${STEP_NAME[scale]}, Enter saves, Escape cancels.`;

const isMidnightEnd = (span: Span) =>
  span.endsAt.minute === 0 && span.endsAt.date > span.startsAt.date;

/** «Wed 18 Nov – Fri 20 Nov» on a day step or for leave; «Wed 18 Nov 10:00 – Thu 19 Nov 14:00» finer. */
export function spanName(span: Span, scale: GestureScale, leave: boolean): string {
  if (leave || scale === 'week') return dayRangeName(span.startsAt.date, span.endsAt.date);
  const start = `${dayName(span.startsAt.date)} ${clockText(Math.round(span.startsAt.minute))}`;
  const end = `${dayName(span.endsAt.date)} ${clockText(Math.round(span.endsAt.minute))}`;
  return `${start} – ${end}`;
}

/** What the live region says when a keyboard mode is chosen (AC-19). */
export const gestureModeText = (gesture: Gesture) =>
  `${GESTURE_TITLE[gesture.kind]} ${gesture.projectName}, ${spanName(gesture.origin, gesture.scale, gesture.leave)}. Left and right arrow keys: ${STEP_NAME[gesture.scale]}. Enter saves, Escape cancels.`;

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
  },
) =>
  `${base}?${new URLSearchParams({
    gesture: query.kind,
    scale: query.scale,
    allocationId: query.allocationId,
    from: query.from,
    weeks: String(query.weeks),
  })}`;

/** The gesture an active state belongs to, or null when idle. */
export const gestureOf = (state: GestureState): Gesture | null =>
  state.phase === 'idle' ? null : state.gesture;

/** The position a state shows: null while loading, at the start, or idle. */
export const outcomeOf = (state: GestureState): GestureStepOutcome | null =>
  state.phase === 'idle' || state.phase === 'loading' ? null : state.outcome;

const DAY = 86_400_000;
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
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
  const field = gesture.kind === 'move' ? 'startsAt' : 'endsAt';
  const wanted =
    gesture.kind === 'move'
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
  // Work: a move sends the new start (the estimate is kept), an end the new estimate (D-14).
  return gesture.kind === 'move'
    ? {
        ...base,
        startsOn: outcome.startsAt.date,
        startsAtMinute: String(Math.round(outcome.startsAt.minute)),
      }
    : { ...base, estimateMinutes: String(outcome.estimateMinutes ?? gesture.estimateMinutes ?? 0) };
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
      overflow: null,
      refusal: null,
      announcement: `${dates}. Where it was, nothing changes.`,
    };
  }
  const refusal =
    outcome.refusal === null ? null : refusalText(outcome.refusal, gesture.projectName);
  // The allocation's own later days (D-22) are in its end and estimate, not other allocations.
  const shifted = outcome.shifted
    .filter((m) => m.allocationId !== gesture.allocationId && m.dayPart !== true)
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
  const announcement = [
    `${dates}.`,
    ...(refusal ? [refusal] : [estimate ? `${estimate}.` : null, moves, past, overflow]),
  ]
    .filter(Boolean)
    .join(' ');
  return {
    dates,
    estimate,
    unchanged: false,
    shifted,
    touchesPast: outcome.touchesPast,
    overflow,
    refusal,
    announcement,
  };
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
