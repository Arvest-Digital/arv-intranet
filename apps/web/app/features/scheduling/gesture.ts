import type {
  GestureKind,
  GestureOutcome,
  GestureOutcomeTable,
  GestureRefusal,
} from '@arv/contracts/scheduling';
import {
  ALLOCATION_MESSAGE,
  type AllocationActionResult,
  firstName,
  overlapText,
  ruleErrors,
  worseText,
} from './allocation';
import { cellView, hours, isoWeek } from './board';
import { dayName, dayRangeName } from './day-view';

// Moving and stretching an allocation on the day view (schedule-daily-view AC-13–AC-19, critical
// flow 3, flow 9; ADR-0004, ADR-0006). One state machine for every input: pointer input (T31) and
// keys (T32) only aim — at a day under the pointer, or a number of working-day steps — and every
// step is a lookup in the outcome table fetched once at gesture start. Nothing here touches the DOM.
//
//   idle ─start→ loading ─loaded→ stepping ─drop→ saving ─settled→ idle
//                   │                 │              └─confirm-required→ confirming ─confirm→ saving
//                   └─cancel/failed→ idle ←cancel─────────────────────────────┘ (cancel)

/** An allocation's first and last day. */
export type Span = { readonly startsOn: string; readonly endsOn: string };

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
  /** The allocation's whole span before the gesture (not clipped to the window). */
  readonly origin: Span;
  /** The day the pointer grabbed a moved bar at; null for edges and keys. */
  readonly grab: string | null;
  /** The project or leave type as the bar names it: the closed-project message (AC-16), the confirm. */
  readonly projectName: string;
  readonly projectId: string | null;
  /** The resource, for the overlap line and the confirm (AC-15, AC-25). */
  readonly personName: string;
  /** The daily time as the confirm shows it, «09:00–13:00 (4h/day)» or «Full days». */
  readonly time: string;
  /** Run with the keys (AC-20): announced by mode, stepped with arrows, focus kept on the bar. */
  readonly keyboard?: boolean;
};

/** What each kind is called while it runs: the preview's title, the keyboard mode announcement. */
export const GESTURE_TITLE: Record<GestureKind, string> = {
  move: 'Moving',
  'start-edge': 'Changing the start of',
  'end-edge': 'Changing the end of',
};

/** The keys of a keyboard gesture (AC-20; ADR-0006: Enter on an idle bar opens its form). */
export const GESTURE_KEYS: Readonly<Record<string, GestureKind>> = {
  m: 'move',
  s: 'start-edge',
  e: 'end-edge',
};

/** The bar's description for keyboard users (`aria-describedby`). */
export const GESTURE_KEYS_HELP =
  'Press M to move, S to change the start or E to change the end. Then the left and right arrow keys step one working day, Enter saves, Escape cancels.';

/** What the live region says when a keyboard mode is chosen (AC-20). */
export const gestureModeText = (gesture: Gesture) =>
  `${GESTURE_TITLE[gesture.kind]} ${gesture.projectName}, ${dayRangeName(gesture.origin.startsOn, gesture.origin.endsOn)}. Left and right arrow keys: one working day. Enter saves, Escape cancels.`;

/**
 * Where the input points: the day under the pointer, or a signed number of working-day steps from
 * the start (0 = where it was). T32's arrow keys aim by steps.
 */
export type Aim =
  | { readonly by: 'date'; readonly date: string }
  | { readonly by: 'steps'; readonly steps: number };

/** What the board tells the user after a gesture: saved, or why it went back. */
export type Notice = { readonly tone: 'done' | 'refused'; readonly text: string };

export type ConfirmImpact = Extract<AllocationActionResult, { kind: 'confirm' }>;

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
      readonly table: GestureOutcomeTable;
      readonly outcome: GestureOutcome | null;
    }
  /** The drop is sent (`attempt` tells two sends of one gesture apart). */
  | {
      readonly phase: 'saving';
      readonly gesture: Gesture;
      readonly table: GestureOutcomeTable;
      readonly outcome: GestureOutcome;
      readonly confirm: boolean;
      readonly attempt: number;
    }
  /** The server asks to confirm what the drop makes worse (AC-15). */
  | {
      readonly phase: 'confirming';
      readonly gesture: Gesture;
      readonly table: GestureOutcomeTable;
      readonly outcome: GestureOutcome;
      readonly impact: ConfirmImpact;
    };

export type GestureEvent =
  | { readonly type: 'start'; readonly gesture: Gesture; readonly aim: Aim }
  | { readonly type: 'aim'; readonly aim: Aim }
  | { readonly type: 'loaded'; readonly table: GestureOutcomeTable }
  | { readonly type: 'failed'; readonly text: string }
  | { readonly type: 'drop' }
  | { readonly type: 'cancel' }
  | { readonly type: 'confirm-required'; readonly impact: ConfirmImpact }
  | { readonly type: 'confirm' }
  | { readonly type: 'settled'; readonly notice: Notice | null };

export const IDLE: GestureState = { phase: 'idle', notice: null };

/** The kinds a gesture takes (OpenAPI `GestureKind`). */
export const GESTURE_KINDS: ReadonlyArray<GestureKind> = ['move', 'start-edge', 'end-edge'];
export const isGestureKind = (value: string): value is GestureKind =>
  (GESTURE_KINDS as ReadonlyArray<string>).includes(value);

/** What the board's allocation route answers the island's table read (JSON). */
export type GestureTableResult =
  | { readonly ok: true; readonly table: GestureOutcomeTable }
  | { readonly ok: false; readonly text: string };

/** The island's table read: the board's allocation route with `gesture` set. */
export const gestureTableHref = (
  base: string,
  query: {
    readonly allocationId: string;
    readonly kind: GestureKind;
    readonly from: string;
    readonly weeks: number;
  },
) =>
  `${base}?${new URLSearchParams({
    gesture: query.kind,
    allocationId: query.allocationId,
    from: query.from,
    weeks: String(query.weeks),
  })}`;

/** The gesture an active state belongs to, or null when idle. */
export const gestureOf = (state: GestureState): Gesture | null =>
  state.phase === 'idle' ? null : state.gesture;

const DAY = 86_400_000;
const dayDiff = (a: string, b: string) =>
  Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY);
const addDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/**
 * The position the input points at; null for the starting position. By date: a moved bar keeps
 * the calendar days between the grabbed day and its start, an edge follows the pointer, and the
 * nearest position in the table wins (a weekend lands on the closer working day; ties keep the
 * smaller step). By steps: that position, or the last one reachable that way.
 */
export function resolveAim(
  table: GestureOutcomeTable,
  gesture: Gesture,
  aim: Aim,
): GestureOutcome | null {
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
  const { origin } = gesture;
  const [field, wanted] =
    gesture.kind === 'move'
      ? ([
          'startsOn',
          addDays(origin.startsOn, dayDiff(aim.date, gesture.grab ?? aim.date)),
        ] as const)
      : gesture.kind === 'start-edge'
        ? (['startsOn', aim.date] as const)
        : (['endsOn', aim.date] as const);
  let best: GestureOutcome | null = null;
  let bestDistance = Math.abs(dayDiff(origin[field], wanted));
  let bestSteps = 0;
  for (const p of table.positions) {
    const distance = Math.abs(dayDiff(p[field], wanted));
    if (distance < bestDistance || (distance === bestDistance && Math.abs(p.steps) < bestSteps)) {
      best = p;
      bestDistance = distance;
      bestSteps = Math.abs(p.steps);
    }
  }
  return best;
}

/** A refused position in the user's words, as the form says it (AC-14, AC-16). */
export function refusalText(refusal: GestureRefusal, projectName: string): string {
  if (refusal.code === 'scheduling.project_closed') return ALLOCATION_MESSAGE.closed(projectName);
  const errors = ruleErrors(refusal.rules, refusal.lastBookableDate);
  const messages = [...new Set(Object.values(errors).flat())];
  if (messages.length > 0) return messages.join(' ');
  return refusal.code === 'scheduling.past_not_rewritable'
    ? ALLOCATION_MESSAGE.rules.starts_before_today
    : refusal.code === 'scheduling.outside_employment_period'
      ? ALLOCATION_MESSAGE.outsideEmployment(refusal.lastBookableDate)
      : ALLOCATION_MESSAGE.pastClose(refusal.lastBookableDate);
}

/**
 * A refused drop or table read in one sentence (AC-16, AC-17, AC-18): the server's reason; for a
 * concurrent change, who changed it — the board then shows where they left it.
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
    case 'confirm':
    case 'confirm-past':
      return 'This change needs a confirmation.';
  }
}

/** Letting go at `outcome`: nothing at the start, the reason on a refused position, else a save. */
function dropAt(
  gesture: Gesture,
  table: GestureOutcomeTable,
  outcome: GestureOutcome | null,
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
        ? IDLE
        : state;
    case 'confirm-required':
      return state.phase === 'saving'
        ? {
            phase: 'confirming',
            gesture: state.gesture,
            table: state.table,
            outcome: state.outcome,
            impact: event.impact,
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
          }
        : state;
    case 'settled':
      return state.phase === 'saving' ? { phase: 'idle', notice: event.notice } : state;
  }
}

/** One affected week as the preview lists it (AC-13: «total hours against capacity»). */
export type PreviewWeek = {
  readonly weekStart: string;
  /** «W49». */
  readonly name: string;
  /** «44/40». */
  readonly figure: string;
  readonly label: string;
  /** «+4h over», «Fri +4h». */
  readonly note: string | null;
  /** The moved allocation's own hours in the week (AC-19: «the following week gets 8 hours»). */
  readonly own: string | null;
};

/** What one step shows: dates, weeks, what it makes worse, or why it would be refused. */
export type Preview = {
  /** «Wed 2 Dec – Fri 4 Dec». */
  readonly dates: string;
  /** Back where it started: nothing would change. */
  readonly unchanged: boolean;
  readonly weeks: ReadonlyArray<PreviewWeek>;
  /** «Fri 4 Dec +4h»: each day the drop makes overbooked or worse. */
  readonly worseDays: ReadonlyArray<string>;
  /** «This change makes 1 day and 1 week worse.» */
  readonly worse: string | null;
  /** «Olena will be booked twice on 1 day.» (AC-25). */
  readonly overlaps: string | null;
  /** «Atlas CRM has hours on leave days: Fri 4 Dec» (AC-13, leave). */
  readonly onLeave: ReadonlyArray<string>;
  readonly refusal: string | null;
  /** The one line the live region reads (ADR-0006: the domain result, not «item moved»). */
  readonly announcement: string;
};

export function previewOf(gesture: Gesture, outcome: GestureOutcome | null): Preview {
  const span = outcome ?? gesture.origin;
  const dates = dayRangeName(span.startsOn, span.endsOn);
  if (outcome === null) {
    return {
      dates,
      unchanged: true,
      weeks: [],
      worseDays: [],
      worse: null,
      overlaps: null,
      onLeave: [],
      refusal: null,
      announcement: `${dates}. Where it was, nothing changes.`,
    };
  }
  const refusal =
    outcome.refusal === null ? null : refusalText(outcome.refusal, gesture.projectName);
  const own = new Map(outcome.minutesPerWeek.map((w) => [w.weekStart, w.minutes]));
  const weeks = outcome.weeks.map((cell): PreviewWeek => {
    const view = cellView(cell);
    const minutes = own.get(cell.weekStart);
    return {
      weekStart: cell.weekStart,
      name: `W${isoWeek(cell.weekStart)}`,
      figure: view.figure,
      label: view.label,
      note: view.note,
      own: minutes === undefined ? null : hours(minutes),
    };
  });
  const impact = outcome.impact;
  const worseDays = (impact?.overbookedDays ?? []).map(
    (d) => `${dayName(d.date)} +${hours(d.overMinutes)}h`,
  );
  const worse = impact
    ? worseText(impact.overbookedDays.length, impact.overbookedWeeks.length)
    : null;
  const overlaps = impact
    ? overlapText(
        firstName(gesture.personName),
        impact.timeOverlaps.map((o) => ({
          date: o.date,
          startMinute: o.startMinute,
          endMinute: o.endMinute,
          projects: [o.allocations[0].project.name, o.allocations[1].project.name] as const,
        })),
      )
    : null;
  const onLeave = (impact?.workOnLeaveDays ?? []).map(
    (w) => `${w.project.name} has hours on leave days: ${w.days.map(dayName).join(', ')}`,
  );
  const weekWords = outcome.weeks.map((cell) => {
    const view = cellView(cell);
    const capacity = cell.capacityMinutes === null ? 'unknown' : hours(cell.capacityMinutes);
    const state =
      view.kind === 'overbooked' || view.kind === 'needs-attention'
        ? `, ${view.label.toLowerCase()}`
        : '';
    return `W${isoWeek(cell.weekStart)}: ${hours(cell.allocatedMinutes)} of ${capacity} hours${state}.`;
  });
  const announcement = [
    `${dates}.`,
    ...(refusal ? [refusal] : [...weekWords, worse, overlaps, ...onLeave]),
  ]
    .filter(Boolean)
    .join(' ');
  return {
    dates,
    unchanged: false,
    weeks,
    worseDays,
    worse,
    overlaps,
    onLeave,
    refusal,
    announcement,
  };
}
