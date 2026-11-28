import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useFetcher, useRevalidator } from 'react-router';
import { cn } from '~/shared/lib/utils';
import { Dialog, DialogContent } from '~/shared/ui/dialog';
import { type AllocationActionResult, allocationTerms, timeText } from '../allocation';
import type { DayBarModel } from '../day-view';
import { dayRangeName } from '../day-view';
import {
  type Aim,
  failureText,
  GESTURE_KEYS,
  type Gesture,
  type GestureEvent,
  type GestureState,
  type GestureTableResult,
  gestureOf,
  gestureReducer,
  gestureTableHref,
  IDLE,
  type Span,
} from '../gesture';
import { ALLOCATION_ACTION } from './allocation-dialog';
import { useAllocationEditing } from './allocation-popover';
import { GestureAnnouncer, GesturePreview, useHydrated } from './gesture-preview';
import { OverbookingView } from './overbooking-tables';

// The gesture island over the day grid (schedule-daily-view stage 2, critical flow 3, flow 9;
// ADR-0001, ADR-0004, ADR-0006): an editor above the phone breakpoint drags a bar to move it, or
// its start or end edge to stretch or shorten it, by whole working days. Native Pointer Events, no
// drag-and-drop package (ADR-0006).
//
// - `GestureScope` (one per grid) holds the one gesture's state machine (`../gesture.ts`) in a
//   small store, reads the outcome table once at gesture start, sends the drop through the board's
//   allocation action and shows the preview and the confirm. Only the dragged bar subscribes to
//   the state, so a step re-renders one bar and the preview, never the board's rows (PRD §6).
// - `GestureBar` wraps one bar: pointer input in, an aim (the day under the pointer) out.
//
// Keyboard input (T32, AC-20) drives the same machine from the focused bar: M, S or E chooses
// move, change start or change end (Enter and Space on an idle bar keep opening its form, ADR-0006),
// ← → aim by `{ by: 'steps' }`, Enter drops, Escape or moving the focus away cancels. So keys get
// the same preview, rules and warnings; `GestureAnnouncer` reads the mode and each step, and the
// focus stays on (or comes back to) the bar after a save or a revert.

type Store = {
  readonly get: () => GestureState;
  readonly dispatch: (event: GestureEvent) => void;
  readonly subscribe: (listener: () => void) => () => void;
};

function createStore(): Store {
  let state = IDLE;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    dispatch: (event) => {
      const next = gestureReducer(state, event);
      if (next === state) return;
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** What a bar uses to run a gesture, by pointer or keys. */
export type GestureControls = {
  readonly start: (gesture: Gesture, aim: Aim) => void;
  readonly aim: (aim: Aim) => void;
  readonly drop: () => void;
  readonly cancel: () => void;
  /** Says one line in the live region, such as why a mode key did nothing. */
  readonly announce: (text: string) => void;
  /** The id of the bars' shared keyboard description. */
  readonly describedById: string;
  readonly store: Pick<Store, 'get' | 'subscribe'>;
};

const GestureContext = createContext<GestureControls | null>(null);

/** The grid's gesture controls; null without the island (viewers, phones, the own schedule). */
export const useGestureControls = () => useContext(GestureContext);

/**
 * The gesture state when it belongs to `allocationId`, else null: other bars keep the same
 * snapshot, so a step re-renders only the dragged bar (PRD §6: 300 ms per step).
 */
export function useGestureStateOf(
  controls: GestureControls,
  allocationId: string,
): GestureState | null {
  const { store } = controls;
  return useSyncExternalStore(
    store.subscribe,
    () => {
      const current = store.get();
      return gestureOf(current)?.allocationId === allocationId ? current : null;
    },
    () => null,
  );
}

/**
 * Wraps a day grid's rows. Renders the island only for edit-allocations holders on a board that
 * offers gestures and above the phone breakpoint (the day selection scope already turns editing
 * off on phones); otherwise it passes the rows through untouched.
 */
export function GestureScope({ children }: { children: React.ReactNode }) {
  const editing = useAllocationEditing();
  const settings = editing?.canEdit ? editing.gestures : undefined;
  if (!settings) return <>{children}</>;
  return <GestureIsland>{children}</GestureIsland>;
}

function GestureIsland({ children }: { children: React.ReactNode }) {
  const editing = useAllocationEditing();
  const settings = editing?.gestures;
  const [store] = useState(createStore);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const fetcher = useFetcher<AllocationActionResult>({ key: 'gesture-drop' });
  const revalidator = useRevalidator();
  const sent = useRef<{ readonly data: unknown } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const describedById = useId();

  const [controls] = useState<GestureControls>(() => ({
    start: (gesture, aim) => {
      setMessage(null);
      store.dispatch({ type: 'start', gesture, aim });
    },
    aim: (aim) => store.dispatch({ type: 'aim', aim }),
    drop: () => store.dispatch({ type: 'drop' }),
    cancel: () => store.dispatch({ type: 'cancel' }),
    announce: setMessage,
    describedById,
    store,
  }));

  // Focus after a keyboard gesture ends (AC-20, QS-7): the reload after a save or a refusal can
  // render the bar anew (another lane, another cell), which drops the focus to the page. Until the
  // user focuses something else, a lost focus goes back to that allocation's bar.
  const ran = useRef<Gesture | null>(null);
  const refocus = useRef<string | null>(null);
  if (state.phase !== 'idle') {
    ran.current = state.gesture;
    refocus.current = null;
  } else if (ran.current) {
    if (ran.current.keyboard) refocus.current = ran.current.allocationId;
    ran.current = null;
  }
  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const bar = [...document.querySelectorAll<HTMLElement>('[data-gesture-bar]')].find(
      (el) => el.dataset.allocationId === id,
    );
    bar?.querySelector<HTMLElement>('button')?.focus();
  });
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const id = refocus.current;
      if (!id || !(event.target instanceof Element)) return;
      if (event.target.closest('[data-gesture-bar]')?.getAttribute('data-allocation-id') !== id) {
        refocus.current = null;
      }
    };
    // A press elsewhere means the user has moved on, even where it focuses nothing.
    const onPointerDown = () => {
      refocus.current = null;
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, []);

  // The one table read per gesture, fired at gesture start (ADR-0004).
  const loading = state.phase === 'loading' ? state.gesture : null;
  const from = settings?.from ?? '';
  const weeks = settings?.weeks ?? 0;
  useEffect(() => {
    if (!loading) return;
    const abort = new AbortController();
    const href = gestureTableHref(ALLOCATION_ACTION, {
      allocationId: loading.allocationId,
      kind: loading.kind,
      from,
      weeks,
    });
    fetch(href, { signal: abort.signal, headers: { Accept: 'application/json' } })
      .then((res) => res.json() as Promise<GestureTableResult>)
      .then((result) => {
        store.dispatch(
          result.ok
            ? { type: 'loaded', table: result.table }
            : { type: 'failed', text: result.text },
        );
      })
      .catch(() => {
        if (abort.signal.aborted) return;
        store.dispatch({
          type: 'failed',
          text: 'Could not work out where the allocation can go. Nothing was changed.',
        });
      });
    return () => abort.abort();
  }, [loading, from, weeks, store]);

  // The drop: the ordinary change with the version the bar showed (AC-17), then with `confirm` (AC-15).
  const saving = state.phase === 'saving' ? state : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one send per saving state
  useEffect(() => {
    if (!saving) return;
    const { gesture, outcome, confirm } = saving;
    sent.current = { data: fetcher.data };
    fetcher.submit(
      {
        intent: 'gesture',
        kind: gesture.kind,
        allocationId: gesture.allocationId,
        version: String(gesture.version),
        ...(gesture.kind === 'end-edge' ? {} : { startsOn: outcome.startsOn }),
        endsOn: outcome.endsOn,
        projectName: gesture.projectName,
        ...(confirm ? { confirm: 'true' } : {}),
      },
      { method: 'post', action: ALLOCATION_ACTION },
    );
  }, [saving]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per answer
  useEffect(() => {
    const pending = sent.current;
    const result = fetcher.data;
    if (!pending || fetcher.state !== 'idle' || !result || result === pending.data) return;
    sent.current = null;
    const current = store.get();
    if (current.phase !== 'saving') return;
    if (result.ok) {
      const { gesture, outcome } = current;
      store.dispatch({
        type: 'settled',
        notice: {
          tone: 'done',
          text: `${gesture.projectName} for ${gesture.personName} now runs ${dayRangeName(outcome.startsOn, outcome.endsOn)}.`,
        },
      });
    } else if (result.kind === 'confirm') {
      store.dispatch({ type: 'confirm-required', impact: result });
    } else {
      // A refusal is answered with 4xx, which does not reload the board: reload it so it shows
      // the allocation where it is now — where another user left it (AC-17).
      store.dispatch({ type: 'settled', notice: { tone: 'refused', text: failureText(result) } });
      revalidator.revalidate();
    }
  }, [fetcher.state, fetcher.data]);

  const report = settings?.report;
  useEffect(() => {
    if (state.phase === 'idle' && state.notice) report?.(state.notice);
  }, [state, report]);

  const confirming =
    state.phase === 'confirming' || (state.phase === 'saving' && state.confirm) ? state : null;
  const impact =
    state.phase === 'confirming'
      ? state.impact
      : fetcher.data && !fetcher.data.ok && fetcher.data.kind === 'confirm'
        ? fetcher.data
        : null;

  return (
    <GestureContext.Provider value={controls}>
      {children}
      <GesturePreview state={state} />
      <GestureAnnouncer state={state} message={message} describedById={describedById} />
      <Dialog
        open={confirming !== null && impact !== null}
        onOpenChange={(open) => {
          if (!open) controls.cancel();
        }}
      >
        <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-[560px]">
          {confirming && impact ? (
            <OverbookingView
              personName={confirming.gesture.personName}
              projectId={confirming.gesture.projectId ?? undefined}
              projectName={confirming.gesture.projectName}
              time={confirming.gesture.time}
              startsOn={confirming.outcome.startsOn}
              endsOn={confirming.outcome.endsOn}
              days={impact.days}
              weeks={impact.weeks}
              onLeave={impact.onLeave}
              overlaps={impact.overlaps}
              submitting={state.phase === 'saving'}
              backLabel="Put back"
              onBack={controls.cancel}
              onConfirm={() => store.dispatch({ type: 'confirm' })}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </GestureContext.Provider>
  );
}

/** Pointer travel before a press becomes a drag: a shorter press stays a click (AC-10). */
const DRAG_THRESHOLD = 4;
const DAY = 86_400_000;
const dayDiff = (a: string, b: string) =>
  Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY);

type Press = {
  readonly pointerId: number;
  readonly x: number;
  readonly kind: Gesture['kind'];
  /** Past the threshold: the gesture runs. */
  started: boolean;
};

/** What the bar's focusable control carries for keyboard gestures (AC-20). */
export type GestureKeyProps = {
  readonly 'aria-describedby'?: string;
  readonly 'aria-keyshortcuts'?: string;
  readonly onKeyDown?: (event: React.KeyboardEvent<HTMLElement>) => void;
  readonly onBlur?: (event: React.FocusEvent<HTMLElement>) => void;
};

/**
 * One bar with the island: drag the bar to move it, or an edge handle to change its start or end
 * (AC-13, AC-19); or, with the bar focused, M, S or E and the arrow keys (AC-20). The bar keeps
 * its own click and Enter (the edit form or the details); a press that travels becomes a drag, and
 * the click after it is swallowed. While a gesture runs the bar shows where it would land, the
 * dashed outline where it was. Pointer cancel, a second pointer, a lost capture, the window or the
 * bar losing focus and Escape put it back without sending anything (ADR-0006). `children` renders
 * the bar's focusable control with the keyboard description it gets.
 */
export function GestureBar({
  bar,
  days,
  personName,
  children,
}: {
  bar: DayBarModel;
  /** The window's days, one column each. */
  days: ReadonlyArray<string>;
  personName: string;
  children: (keys: GestureKeyProps) => React.ReactNode;
}) {
  const controls = useGestureControls();
  if (!controls) return <>{children({})}</>;
  return (
    <GestureBarIsland controls={controls} bar={bar} days={days} personName={personName}>
      {children}
    </GestureBarIsland>
  );
}

function GestureBarIsland({
  controls,
  bar,
  days,
  personName,
  children,
}: {
  controls: GestureControls;
  bar: DayBarModel;
  days: ReadonlyArray<string>;
  personName: string;
  children: (keys: GestureKeyProps) => React.ReactNode;
}) {
  const editing = useAllocationEditing();
  const hydrated = useHydrated();
  const { allocation } = bar;
  const state = useGestureStateOf(controls, allocation.id);
  const root = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const swallowClick = useRef(false);
  const [colWidth, setColWidth] = useState(0);
  const terms = allocationTerms(allocation, editing?.today ?? '');
  const origin: Span = { startsOn: terms.startsOn, endsOn: terms.endsOn };
  // Only an edge inside the window can be dragged or keyed: the outcome table covers the window.
  const startEdge = bar.from === terms.startsOn;
  const endEdge = bar.to === terms.endsOn;
  const active = state !== null && state.phase !== 'idle';

  /** The bar's cell: not moved by the preview, so it measures the columns (and follows scroll). */
  const geometry = useCallback(() => {
    const cell = root.current?.closest('td') ?? root.current;
    const rect = cell?.getBoundingClientRect();
    if (!rect || bar.span === 0) return null;
    return { left: rect.left, width: rect.width / bar.span };
  }, [bar.span]);

  /** The day column under `clientX`, kept inside the window (no auto-scroll, ADR-0006). */
  const dateAt = useCallback(
    (clientX: number) => {
      const g = geometry();
      if (!g || g.width <= 0) return days[bar.start] ?? null;
      const index = bar.start + Math.floor((clientX - g.left) / g.width);
      return days[Math.min(days.length - 1, Math.max(0, index))] ?? null;
    },
    [geometry, days, bar.start],
  );

  const cancel = useCallback(() => {
    if (press.current?.started) swallowClick.current = true;
    press.current = null;
    controls.cancel();
  }, [controls]);

  // While a gesture of this bar runs: Escape and a lost window focus put it back.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || state?.phase === 'confirming') return;
      event.preventDefault();
      cancel();
    };
    const onBlur = () => {
      if (press.current) cancel();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [active, state?.phase, cancel]);

  const begin = (event: React.PointerEvent<HTMLElement>, kind: Gesture['kind']) => {
    if (press.current) {
      // A second pointer while one drags: put it back (ADR-0006).
      if (event.pointerId !== press.current.pointerId) cancel();
      return;
    }
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    if (active) return;
    press.current = { pointerId: event.pointerId, x: event.clientX, kind, started: false };
    swallowClick.current = false;
    // Capture from the press on, so a drag that leaves the bar (an edge pulled outward) still
    // reaches it. The pressed element itself captures: up lands on it too, so a short press stays
    // the bar's own click.
    try {
      if (event.target instanceof Element) event.target.setPointerCapture?.(event.pointerId);
    } catch {
      // The pointer may already be gone: the press then ends without a gesture.
    }
  };

  const gestureOfKind = (
    kind: Gesture['kind'],
    grab: string | null,
    keyboard: boolean,
  ): Gesture => ({
    allocationId: allocation.id,
    version: allocation.version,
    kind,
    origin,
    grab,
    projectName: bar.name,
    projectId: allocation.project?.id ?? null,
    personName,
    time: timeText(terms.startsAtMinute, terms.endsAtMinute),
    ...(keyboard ? { keyboard } : {}),
  });

  const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p || event.pointerId !== p.pointerId) return;
    const date = dateAt(event.clientX);
    if (!date) return;
    if (!p.started) {
      if (Math.abs(event.clientX - p.x) < DRAG_THRESHOLD) return;
      p.started = true;
      setColWidth(geometry()?.width ?? 0);
      controls.start(gestureOfKind(p.kind, p.kind === 'move' ? dateAt(p.x) : null, false), {
        by: 'date',
        date,
      });
    }
    controls.aim({ by: 'date', date });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p || event.pointerId !== p.pointerId) return;
    press.current = null;
    if (!p.started) return;
    swallowClick.current = true;
    const date = dateAt(event.clientX);
    if (date) controls.aim({ by: 'date', date });
    controls.drop();
  };

  const onPointerCancel = (event: React.PointerEvent<HTMLElement>) => {
    if (press.current && event.pointerId === press.current.pointerId) cancel();
  };

  // The keys (AC-20). Escape is the window listener above, shared with the pointer.
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || press.current) return;
    const current = controls.store.get();
    if (current.phase === 'idle') {
      const kind = event.shiftKey ? undefined : GESTURE_KEYS[event.key.toLowerCase()];
      if (!kind) return;
      event.preventDefault();
      if ((kind === 'start-edge' && !startEdge) || (kind === 'end-edge' && !endEdge)) {
        controls.announce(
          `The ${kind === 'start-edge' ? 'start' : 'end'} of ${bar.name} is outside the days shown. Show those days to change it.`,
        );
        return;
      }
      setColWidth(geometry()?.width ?? 0);
      controls.start(gestureOfKind(kind, null, true), { by: 'steps', steps: 0 });
      return;
    }
    if (current.gesture.allocationId !== allocation.id || !current.gesture.keyboard) return;
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0 && event.key !== 'Enter' && event.key !== ' ') return;
    // While a keyboard gesture runs, Enter and Space never reach the bar's own form.
    event.preventDefault();
    if (current.phase === 'loading' || current.phase === 'stepping') {
      if (step !== 0) {
        const at =
          current.phase === 'loading'
            ? current.aim.by === 'steps'
              ? current.aim.steps
              : 0
            : (current.outcome?.steps ?? 0);
        controls.aim({ by: 'steps', steps: at + step });
      } else if (event.key === 'Enter') controls.drop();
    }
  };

  // Tabbing away from a keyboard gesture puts it back, like a pointer leaving the window.
  const onBlur = (event: React.FocusEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof Node && root.current?.contains(event.relatedTarget)) {
      return;
    }
    const current = controls.store.get();
    if (
      (current.phase === 'loading' || current.phase === 'stepping') &&
      current.gesture.keyboard &&
      current.gesture.allocationId === allocation.id
    ) {
      controls.cancel();
    }
  };

  // Where the bar shows: the aimed position while a gesture of it runs, clipped to the window.
  const shown: Span | null =
    state && state.phase !== 'idle'
      ? state.phase === 'loading'
        ? origin
        : (state.outcome ?? origin)
      : null;
  const index = (date: string) =>
    Math.min(days.length - 1, Math.max(0, dayDiff(date, days[0] ?? date)));
  const left = shown ? index(shown.startsOn) : bar.start;
  const right = shown ? index(shown.endsOn) : bar.start + bar.span - 1;
  const moved = shown !== null && colWidth > 0;
  const style: React.CSSProperties | undefined = moved
    ? {
        transform: `translateX(${(left - bar.start) * colWidth}px)`,
        width: `${(right - left + 1) * colWidth}px`,
      }
    : undefined;
  const refused = state?.phase === 'stepping' && state.outcome?.refusal != null;
  // The description lives in a client-only portal: referenced only once it exists.
  const keys: GestureKeyProps = {
    ...(hydrated
      ? {
          'aria-describedby': controls.describedById,
          'aria-keyshortcuts': ['M', startEdge ? 'S' : null, endEdge ? 'E' : null]
            .filter(Boolean)
            .join(' '),
        }
      : {}),
    onKeyDown,
    onBlur,
  };

  return (
    <div
      ref={root}
      data-gesture-bar=""
      data-allocation-id={allocation.id}
      data-shown-from={shown?.startsOn}
      data-shown-to={shown?.endsOn}
      onPointerDown={(event) => begin(event, 'move')}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
      onClickCapture={(event) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
      className={cn('relative touch-none select-none', active ? 'cursor-grabbing' : 'cursor-grab')}
    >
      {shown ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-sm border border-dashed border-ring"
        />
      ) : null}
      <div
        style={style}
        className={cn(
          'relative',
          shown && 'z-[2] rounded-sm shadow-md',
          refused && 'opacity-60',
          'transition-transform duration-100 ease-out motion-reduce:transition-none',
        )}
      >
        {children(keys)}
        {startEdge ? (
          <span
            aria-hidden="true"
            data-gesture-handle="start"
            title="Drag to change the start"
            onPointerDown={(event) => {
              event.stopPropagation();
              begin(event, 'start-edge');
            }}
            className="absolute inset-y-0 left-0 z-[1] w-1.5 cursor-ew-resize touch-none rounded-l-sm hover:bg-ring/40"
          />
        ) : null}
        {endEdge ? (
          <span
            aria-hidden="true"
            data-gesture-handle="end"
            title="Drag to change the end"
            onPointerDown={(event) => {
              event.stopPropagation();
              begin(event, 'end-edge');
            }}
            className="absolute inset-y-0 right-0 z-[1] w-1.5 cursor-ew-resize touch-none rounded-r-sm hover:bg-ring/40"
          />
        ) : null}
      </div>
    </div>
  );
}
