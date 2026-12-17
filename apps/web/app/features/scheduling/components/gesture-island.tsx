import type { AllocationMove } from '@arv/contracts/scheduling';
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
import type { AllocationActionResult } from '../allocation';
import {
  type Aim,
  type BarRun,
  byClockOf,
  dropFields,
  failureText,
  GESTURE_KEYS,
  type Gesture,
  type GestureEvent,
  type GestureKind,
  type GestureState,
  type GestureTableResult,
  gestureOf,
  gestureReducer,
  gestureTableHref,
  IDLE,
  type Instant,
  outcomeOf,
  runAt,
  type Span,
  savedText,
  type TimeScale,
} from '../gesture';
import { ALLOCATION_ACTION, PastChangeView } from './allocation-dialog';
import { useAllocationEditing } from './allocation-popover';
import { useIsPhone } from './day-selection';
import { GestureAnnouncer, GesturePreview, useHydrated } from './gesture-preview';

// The shared gesture layer (schedule-effort-allocations ADR-0003; D-12–D-14, D-16; AC-06, AC-09–
// AC-11, AC-17, AC-19): one implementation for every view. An editor above the phone breakpoint
// drags a bar to move its start, or its right edge to change its estimate, by the view's step.
// Native Pointer Events, no drag-and-drop package.
//
// - `GestureScope` (one per grid) takes the grid's `TimeScale`, holds the one gesture's state
//   machine (`../gesture.ts`) in a small store, reads the outcome table once at gesture start,
//   sends the drop through the board's allocation action, and shows the preview and the past-change
//   confirmation. Bars subscribe to their own slice of the state, so a step re-renders the dragged
//   bar, the neighbours it shifts and the preview, never the grid's rows (300 ms per step).
// - `GestureBar` wraps one bar: pointer and key input in, an aim out; while a step shifts it, it
//   is drawn at its new span. On the views with hours a press takes the run of the day under the
//   pointer and every run has its own right-edge handle (planner-tracker D-11).
//
// Drop reliability (T13, ADR-0003 «Drop reliability»): the pointer is captured on the bar's root,
// which the layer owns and never re-renders away, not on the pressed element. A short press is
// handled on `pointerup` and activates the bar's own control. A capture lost mid-drag drops at the
// last aim — never a silent cancel; only `pointercancel` puts the bar back without a word.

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
  readonly scale: TimeScale;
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

/** The grid's gesture controls; null without the layer (viewers, phones, the own schedule). */
export const useGestureControls = () => useContext(GestureContext);

/**
 * The gesture state when it belongs to `allocationId`, else null: other bars keep the same
 * snapshot, so a step re-renders only the dragged bar.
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
 * Where the current step moves `allocationId` when it is a neighbour of the dragged one (D-05,
 * D-06), else null. The table's own objects are returned, so a bar the step does not move keeps
 * its snapshot and does not re-render.
 */
export function useShiftOf(controls: GestureControls, allocationId: string): AllocationMove | null {
  const { store } = controls;
  return useSyncExternalStore(
    store.subscribe,
    () => {
      const current = store.get();
      if (gestureOf(current)?.allocationId === allocationId) return null;
      return outcomeOf(current)?.shifted.find((m) => m.allocationId === allocationId) ?? null;
    },
    () => null,
  );
}

/**
 * Wraps a grid's rows with the layer, driven by the grid's time scale. Renders it only for
 * edit-allocations holders on a board that offers gestures and above the phone breakpoint;
 * otherwise it passes the rows through untouched.
 */
export function GestureScope({
  scale,
  children,
}: {
  /** The grid's time scale; null leaves the grid without gestures. */
  scale: TimeScale | null;
  children: React.ReactNode;
}) {
  const editing = useAllocationEditing();
  const phone = useIsPhone();
  const settings = editing?.canEdit ? editing.gestures : undefined;
  if (!settings || !scale || phone) return <>{children}</>;
  return <GestureIsland scale={scale}>{children}</GestureIsland>;
}

const TABLE_FAILED = 'Could not work out where the allocation can go. Nothing was changed.';

function GestureIsland({ scale, children }: { scale: TimeScale; children: React.ReactNode }) {
  const editing = useAllocationEditing();
  const settings = editing?.gestures;
  const [store] = useState(createStore);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const fetcher = useFetcher<AllocationActionResult>({ key: 'gesture-drop' });
  const revalidator = useRevalidator();
  const sent = useRef<{ readonly data: unknown } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const describedById = useId();

  const [base] = useState(() => ({
    start: (gesture: Gesture, aim: Aim) => {
      setMessage(null);
      store.dispatch({ type: 'start', gesture, aim });
    },
    aim: (aim: Aim) => store.dispatch({ type: 'aim', aim }),
    drop: () => store.dispatch({ type: 'drop' }),
    cancel: () => store.dispatch({ type: 'cancel' }),
    announce: setMessage,
    describedById,
    store,
  }));
  // The scale follows the grid's window; the controls change only with it.
  const controlsRef = useRef<GestureControls | null>(null);
  if (controlsRef.current?.scale !== scale) controlsRef.current = { ...base, scale };
  const controls = controlsRef.current;

  // Focus after a keyboard gesture ends (AC-19): the reload after a save or a refusal can render
  // the bar anew, which drops the focus to the page. Until the user focuses something else, a lost
  // focus goes back to that allocation's bar.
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
    controlOf(bar)?.focus();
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

  // The one table read per gesture, fired at gesture start (ADR-0003).
  const loading = state.phase === 'loading' ? state.gesture : null;
  const { from, weeks } = scale;
  useEffect(() => {
    if (!loading) return;
    const abort = new AbortController();
    const href = gestureTableHref(ALLOCATION_ACTION, {
      allocationId: loading.allocationId,
      kind: loading.kind,
      scale: loading.scale,
      from,
      weeks,
      date: loading.day,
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
        store.dispatch({ type: 'failed', text: TABLE_FAILED });
      });
    return () => abort.abort();
  }, [loading, from, weeks, store]);

  // The drop: the ordinary change with the version the bar showed (AC-17), then with `confirm`
  // once a past change is confirmed (AC-06).
  const saving = state.phase === 'saving' ? state : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one send per saving state
  useEffect(() => {
    if (!saving) return;
    const { gesture, outcome, confirm } = saving;
    sent.current = { data: fetcher.data };
    fetcher.submit(
      { ...dropFields(gesture, outcome), ...(confirm ? { confirm: 'true' } : {}) },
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
      store.dispatch({
        type: 'settled',
        notice: { tone: 'done', text: savedText(current.gesture, current.outcome) },
      });
    } else if (result.kind === 'confirm-past' && !current.confirm) {
      store.dispatch({ type: 'confirm-past', affected: result.affected });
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

  // The past-change confirmation stays open while the confirmed drop is sent.
  const confirming =
    state.phase === 'confirming'
      ? { gesture: state.gesture, affected: state.affected }
      : state.phase === 'saving' && state.affected
        ? { gesture: state.gesture, affected: state.affected }
        : null;

  return (
    <GestureContext.Provider value={controls}>
      {children}
      <GesturePreview state={state} />
      <GestureAnnouncer
        state={state}
        message={message}
        describedById={describedById}
        scale={scale.scale}
      />
      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) controls.cancel();
        }}
      >
        <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-[560px]">
          {confirming ? (
            <PastChangeView
              personName={confirming.gesture.personName}
              affected={confirming.affected}
              confirmLabel="Save change"
              backLabel="Put back"
              submitting={state.phase === 'saving'}
              onBack={controls.cancel}
              onConfirm={() => store.dispatch({ type: 'confirm' })}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </GestureContext.Provider>
  );
}

/** The bar's own focusable control: what a short press and the refocus reach. */
const controlOf = (root: Element | null | undefined) =>
  root?.querySelector<HTMLElement>('[data-gesture-control]') ??
  root?.querySelector<HTMLElement>('button, [role="button"], a[href]') ??
  null;

/**
 * The event happened in the bar's own DOM, not in a portal rendered from it (the details popover),
 * whose events React still bubbles through the bar.
 */
const insideBar = (event: React.SyntheticEvent) =>
  event.target instanceof Node && event.currentTarget.contains(event.target);

/** Pointer travel before a press becomes a drag: a shorter press stays a click. */
const DRAG_THRESHOLD = 4;

type Press = {
  readonly pointerId: number;
  readonly x: number;
  readonly kind: GestureKind;
  /** The views with hours: the run pressed and the day of it under the pointer (D-11). */
  readonly run: BarRun | null;
  readonly day: string | null;
  /** Past the threshold: the gesture runs. */
  started: boolean;
  /** Where the pointer last aimed, for a drop after a lost capture. */
  last: Aim | null;
};

/** What the bar's focusable control carries for keyboard gestures (AC-19). */
export type GestureKeyProps = {
  readonly 'aria-describedby'?: string;
  readonly 'aria-keyshortcuts'?: string;
  readonly onKeyDown?: (event: React.KeyboardEvent<HTMLElement>) => void;
  readonly onBlur?: (event: React.FocusEvent<HTMLElement>) => void;
};

/** One bar as the layer sees it, whatever the view: the allocation, where it lies, who it is for. */
export type GestureTarget = {
  readonly allocationId: string;
  /** The version the bar shows; the drop sends it (AC-17). */
  readonly version: number;
  readonly leave: boolean;
  /** The whole allocation, not clipped to the window. */
  readonly origin: Span;
  /** Work's estimate; null for leave. */
  readonly estimateMinutes: number | null;
  /** The project or leave type as the bar names it. */
  readonly projectName: string;
  readonly personName: string;
  /** The right edge lies inside the window: it has a handle and E works (the table covers the window). */
  readonly endInWindow: boolean;
  /** False: the bar shows where a neighbour's step moves it, but cannot be dragged itself. */
  readonly draggable?: boolean;
  /** Whose row and which project row the bar is on: where the step's outlines go (AC-09). */
  readonly employeeId?: string;
  readonly projectId?: string;
  /**
   * The views with hours (planner-tracker D-11; `runsOf`): the bar's runs in the window, each with
   * where its end lies across the bar. A press takes the run of the day under the pointer, and each
   * run whose end shows has its own right-edge handle. Absent on the weeks board and for leave: a
   * gesture takes the whole booking, with one handle at its end (`endInWindow`).
   */
  readonly runs?: ReadonlyArray<GestureRun>;
};

/** A run of a work bar as the layer draws it (planner-tracker D-11). */
export type GestureRun = BarRun & {
  /** Where its end lies across the bar, 0–1; null when it is outside the window (no handle). */
  readonly endAt: number | null;
};

/**
 * One bar with the layer: drag the bar to move its start, or its right edge to change its end
 * (the estimate; AC-09, AC-10); or, with the bar focused, M or E and the arrow keys (AC-19). There
 * is no left-edge handle (D-14). A press that travels becomes a drag; a short press activates the
 * bar's own control (the edit form or the details). While a gesture runs the bar shows where it
 * would land and the dashed outline where it was; a neighbour the step shifts is drawn at its new
 * span. `children` renders the bar's focusable control with the keyboard description it gets.
 */
export function GestureBar({
  target,
  scale,
  faceInset = 0,
  children,
}: {
  target: GestureTarget;
  /**
   * The bar's own geometry, where it differs per row (the week view's cells are each person's
   * working hours, T17); its step and window must be the grid's. Defaults to the grid's scale.
   */
  scale?: TimeScale;
  /**
   * Px between the bar's button and its coloured face, top and bottom (the day timeline's 36 px
   * face in a 48 px button): the drag frame, shadow and end handle follow the face. Default 0.
   */
  faceInset?: number;
  children: (keys: GestureKeyProps) => React.ReactNode;
}) {
  const controls = useGestureControls();
  const editing = useAllocationEditing();
  // Where leave stays as it is (own-schedule-editing AC-08), a leave bar is a plain bar.
  if (!controls || (target.leave && editing?.leaveStatic)) return <>{children({})}</>;
  return (
    <GestureBarIsland controls={controls} target={target} rowScale={scale} faceInset={faceInset}>
      {children}
    </GestureBarIsland>
  );
}

function GestureBarIsland({
  controls,
  target,
  rowScale,
  faceInset,
  children,
}: {
  controls: GestureControls;
  target: GestureTarget;
  rowScale?: TimeScale | undefined;
  faceInset: number;
  children: (keys: GestureKeyProps) => React.ReactNode;
}) {
  const hydrated = useHydrated();
  // Frame, shadow and handles at the face (none set where the face fills the bar).
  const faceBox = faceInset > 0 ? { top: faceInset, bottom: faceInset } : undefined;
  const scale = rowScale ?? controls.scale;
  const draggable = target.draggable !== false;
  const state = useGestureStateOf(controls, target.allocationId);
  const shift = useShiftOf(controls, target.allocationId);
  const root = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const swallowClick = useRef(false);
  const active = state !== null && state.phase !== 'idle';

  const cancel = useCallback(() => {
    press.current = null;
    controls.cancel();
  }, [controls]);

  // While a gesture of this bar runs: Escape and a lost window focus put it back. Escape in the
  // confirmation is the dialog's own.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || state?.phase === 'confirming' || state?.phase === 'saving') {
        return;
      }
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

  /**
   * The pointer read for a gesture: every hour of the day on the view's one scale (planner-tracker
   * D-07); the grab and the aim are read alike, so only their distance counts.
   */
  const pointAt = (clientX: number) => scale.at(clientX);

  /** Where the pointer at `clientX` aims: by steps on a stepping scale, else at an instant. */
  const aimAt = (clientX: number): Aim | null => {
    if (scale.stepAt) {
      const steps = scale.stepAt(clientX);
      return steps === null ? null : { by: 'steps', steps };
    }
    const at = pointAt(clientX);
    return at ? { by: 'point', at } : null;
  };

  const runs = target.leave || scale.scale === 'week' ? [] : (target.runs ?? []);
  /** The runs whose end shows: each has a handle, and E takes the last of them. */
  const ends = runs.filter((r) => r.endAt !== null);
  const endInWindow = runs.length > 0 ? ends.length > 0 : target.endInWindow;

  /**
   * A gesture of `kind`; on the views with hours it takes `run` as its origin and estimate, named by
   * `day` (planner-tracker D-11). A run of a booking with others stays put while the grid outlines
   * where it goes.
   */
  const gestureOfKind = (
    kind: GestureKind,
    grab: Instant | null,
    keyboard: boolean,
    run: BarRun | null = null,
    day: string | null = null,
  ): Gesture => ({
    allocationId: target.allocationId,
    version: target.version,
    kind,
    leave: target.leave,
    origin: run ? run.span : target.origin,
    estimateMinutes: run ? run.minutes : target.estimateMinutes,
    grab,
    scale: scale.scale,
    projectName: target.projectName,
    personName: target.personName,
    ...(keyboard ? { keyboard } : {}),
    ...(run ? { day: day ?? run.days[0] } : {}),
    ...(run && runs.length > 1 ? { runOnly: true } : {}),
    ...(target.employeeId ? { employeeId: target.employeeId } : {}),
    ...(target.projectId ? { projectId: target.projectId } : {}),
  });

  /** A trusted click right after a press of ours is the browser's own: the press handled it. */
  const swallowNextClick = () => {
    swallowClick.current = true;
    setTimeout(() => {
      swallowClick.current = false;
    }, 0);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (press.current) {
      // A second pointer while one drags: put it back.
      if (event.pointerId !== press.current.pointerId) cancel();
      return;
    }
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // React bubbles events from a portal (the bar's details popover) through the bar: a press
    // there is the popover's own, not a press on the bar.
    if (!insideBar(event)) return;
    if (active || controls.store.get().phase !== 'idle') return;
    const handle =
      event.target instanceof Element ? event.target.closest('[data-gesture-handle="end"]') : null;
    // The views with hours (planner-tracker D-11): the run of the day under the pointer, or the run
    // whose handle it is; its other days stay. The weeks board takes the whole booking (AC-04).
    let run: BarRun | null = null;
    let day: string | null = null;
    if (runs.length > 0) {
      if (handle) {
        const named = handle.getAttribute('data-run');
        run = runs.find((r) => r.days[0] === named) ?? ends[ends.length - 1] ?? null;
        day = run?.days[run.days.length - 1] ?? null;
      } else {
        const date = pointAt(event.clientX)?.date;
        run = date ? runAt(runs, date) : (runs[0] ?? null);
        day = run && date && run.days.includes(date) ? date : (run?.days[0] ?? null);
      }
    }
    press.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      kind: handle ? 'end' : 'move',
      run,
      day,
      started: false,
      last: null,
    };
    // Capture on the bar's root (T13): it is never replaced while the gesture runs, so the capture
    // holds; up, moves outside the bar and a release beyond the window all reach it.
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // The pointer may already be gone: the press then ends without a gesture.
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || event.pointerId !== p.pointerId) return;
    const aim = aimAt(event.clientX);
    if (!aim) return;
    if (!p.started) {
      // Only the horizontal travel counts: a gesture changes time only (D-12).
      if (Math.abs(event.clientX - p.x) < DRAG_THRESHOLD) return;
      p.started = true;
      const grab = p.kind !== 'end' && !scale.stepAt ? pointAt(p.x) : null;
      controls.start(gestureOfKind(p.kind, grab, false, p.run, p.day), aim);
    }
    p.last = aim;
    controls.aim(aim);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || event.pointerId !== p.pointerId) return;
    press.current = null;
    swallowNextClick();
    if (!p.started) {
      // A short press: the bar's own control, as its click would (T13: not the native click,
      // which the capture retargets to the root).
      controlOf(root.current)?.click();
      return;
    }
    const aim = aimAt(event.clientX) ?? p.last;
    if (aim) controls.aim(aim);
    controls.drop();
  };

  // A capture lost mid-drag drops where the pointer last aimed (ADR-0003 «Drop reliability»):
  // never a silent cancel. After `pointerup` the press is already gone, so this does nothing.
  const onLostPointerCapture = (event: React.PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || event.pointerId !== p.pointerId || !p.started) return;
    press.current = null;
    if (p.last) controls.aim(p.last);
    controls.drop();
  };

  const onPointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    if (press.current && event.pointerId === press.current.pointerId) cancel();
  };

  // The keys (AC-19). Escape is the window listener above, shared with the pointer.
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || press.current) return;
    const current = controls.store.get();
    if (current.phase === 'idle') {
      const kind = event.shiftKey ? undefined : GESTURE_KEYS[event.key.toLowerCase()];
      if (!kind) return;
      event.preventDefault();
      if (kind === 'end' && !endInWindow) {
        controls.announce(
          `The end of ${target.projectName} is outside the days shown. Show those days to change it.`,
        );
        return;
      }
      // The views with hours (D-11): M takes the first run shown, E the last one whose end shows.
      const run = kind === 'move' ? (runs[0] ?? null) : (ends[ends.length - 1] ?? null);
      const day = run ? (kind === 'move' ? run.days[0] : run.days[run.days.length - 1]) : null;
      controls.start(gestureOfKind(kind, null, true, run, day ?? null), { by: 'steps', steps: 0 });
      return;
    }
    if (current.gesture.allocationId !== target.allocationId || !current.gesture.keyboard) return;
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
      current.gesture.allocationId === target.allocationId
    ) {
      controls.cancel();
    }
  };

  // Where the bar shows: the aimed position while a move or an end of it runs; the shifted span
  // while a neighbour's step moves it, drawn there by the grid's outline (AC-09) while the bar
  // stays, dimmed. A run of a booking with others leaves the bar where it is, dimmed, and the grid
  // outlines the run's new place (planner-tracker D-11).
  const partial = state !== null && state.phase !== 'idle' && state.gesture.runOnly === true;
  const shown: Span | null =
    state && state.phase !== 'idle'
      ? partial
        ? null
        : state.phase === 'loading' || state.outcome === null
          ? target.origin
          : { ...state.outcome, ...byClockOf(state.outcome) }
      : shift?.after
        ? { ...shift.after, ...byClockOf(shift) }
        : null;
  const removed = shift !== null && shift.after === null;
  const moving = shown !== null && !shift;
  let style: React.CSSProperties | undefined;
  if (moving) {
    const was = scale.extent(target.origin);
    const now = scale.extent(shown);
    const width = root.current?.offsetWidth ?? 0;
    if (was && now && width > 0) {
      style = {
        transform: `translateX(${now.left - was.left}px)`,
        width: `${Math.max(8, width + (now.right - now.left) - (was.right - was.left))}px`,
      };
    }
  }
  const dragged = state !== null && state.phase !== 'idle' && !partial;
  const refused = state?.phase === 'stepping' && state.outcome?.refusal != null;
  const keys: GestureKeyProps = draggable
    ? {
        // The description lives in a client-only portal: referenced only once it exists.
        ...(hydrated
          ? {
              'aria-describedby': controls.describedById,
              'aria-keyshortcuts': endInWindow ? 'M E' : 'M',
            }
          : {}),
        onKeyDown,
        onBlur,
      }
    : {};

  return (
    <div
      ref={root}
      data-gesture-bar=""
      data-allocation-id={target.allocationId}
      data-shown-from={shown?.startsAt.date}
      data-shown-to={shown?.endsAt.date}
      data-shifted={shift ? '' : undefined}
      {...(draggable
        ? {
            onPointerDown,
            onPointerMove,
            onPointerUp,
            onPointerCancel,
            onLostPointerCapture,
            onClickCapture: (event: React.MouseEvent) => {
              if (!swallowClick.current || !event.nativeEvent.isTrusted || !insideBar(event)) {
                return;
              }
              swallowClick.current = false;
              event.preventDefault();
              event.stopPropagation();
            },
          }
        : {})}
      className={cn(
        'relative',
        draggable && 'touch-none select-none',
        draggable && (active ? 'cursor-grabbing' : 'cursor-grab'),
      )}
    >
      {moving ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-sm border border-dashed border-ring"
          style={faceBox}
        />
      ) : null}
      <div
        style={style}
        className={cn(
          'relative',
          dragged && 'z-[2]',
          (refused || removed || shift || partial) && 'opacity-50',
          'transition-[transform,width] duration-100 ease-out motion-reduce:transition-none',
        )}
      >
        {children(keys)}
        {dragged ? (
          // The lifted bar's shadow, around its face.
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 -z-[1] rounded-sm shadow-md"
            style={faceBox}
          />
        ) : null}
        {!draggable ? null : runs.length > 0 ? (
          // A handle at the end of every run that shows (planner-tracker D-11).
          ends.map((run) => (
            <span
              key={run.days[0]}
              aria-hidden="true"
              data-gesture-handle="end"
              data-run={run.days[0]}
              title="Drag to change the end of this day"
              className="absolute inset-y-0 z-[1] w-1.5 cursor-ew-resize touch-none rounded-r-sm hover:bg-ring/40"
              style={{
                left: `calc(${((run.endAt ?? 1) * 100).toFixed(3)}% - 0.375rem)`,
                ...faceBox,
              }}
            />
          ))
        ) : target.endInWindow ? (
          <span
            aria-hidden="true"
            data-gesture-handle="end"
            title="Drag to change the end"
            className="absolute inset-y-0 right-0 z-[1] w-1.5 cursor-ew-resize touch-none rounded-r-sm hover:bg-ring/40"
            style={faceBox}
          />
        ) : null}
      </div>
    </div>
  );
}
