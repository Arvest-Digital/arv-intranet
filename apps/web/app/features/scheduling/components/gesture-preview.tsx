import type { GestureScale } from '@arv/contracts/scheduling';
import {
  ClockIcon,
  HistoryIcon,
  LoaderCircleIcon,
  MoveHorizontalIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  type Gesture,
  type GestureState,
  gestureKeysHelp,
  gestureModeText,
  gestureTitle,
  previewOf,
  STEP_NAME,
  spanName,
} from '../gesture';

const Key = ({ children }: { children: React.ReactNode }) => (
  <kbd className="rounded border border-border px-1 font-mono text-[11px] text-foreground">
    {children}
  </kbd>
);

/** At most this many moved neighbours are listed by name; the rest are counted. */
const SHIFTED_SHOWN = 5;

/**
 * What a gesture step shows (schedule-effort-allocations AC-09, AC-10, D-16): the new start and
 * end, the estimate (and how an end changes it), every other allocation the step moves, whether
 * the drop changes time before today (it asks to confirm, AC-06) or runs past a limit (marked needs
 * attention, AC-08) — or why letting go there is refused. Every line is a lookup in the outcome
 * table (ADR-0003). A floating layer at the bottom of the viewport, out of the grid's scroll;
 * `GestureAnnouncer` reads the step's result.
 */
export function GesturePreview({ state }: { state: GestureState }) {
  if (state.phase === 'idle' || state.phase === 'confirming') return null;
  if (typeof document === 'undefined') return null;
  const { gesture } = state;
  const loading = state.phase === 'loading';
  const preview = loading ? null : previewOf(gesture, state.outcome);
  return createPortal(
    <section
      aria-label="Change preview"
      className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2 rounded-lg border border-border bg-popover p-3 text-[13px] text-popover-foreground shadow-md"
    >
      <p className="flex items-center gap-2 font-medium">
        <MoveHorizontalIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 truncate">
          {gestureTitle(gesture)} · {gesture.personName}
        </span>
      </p>
      {preview === null ? (
        <p className="flex items-center gap-2 text-muted-foreground">
          <LoaderCircleIcon
            aria-hidden="true"
            className="size-4 animate-spin motion-reduce:animate-none"
          />
          Calculating where it can go…
        </p>
      ) : (
        <>
          {/* The dates line stays the second paragraph: the preview perf test reads it. */}
          <p className="num text-sm font-semibold">{preview.dates}</p>
          {preview.estimate ? <p className="num">{preview.estimate}</p> : null}
          {preview.unchanged ? (
            <p className="text-muted-foreground">Where it was — nothing changes.</p>
          ) : preview.refusal ? (
            <p className="flex items-start gap-2 text-destructive">
              <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{preview.refusal} Letting go here puts it back.</span>
            </p>
          ) : (
            <>
              {preview.shifted.length === 0 ? (
                <p className="text-muted-foreground">Nothing else moves.</p>
              ) : (
                <div className="flex flex-col gap-0.5">
                  <p className="font-medium">
                    Also moves {preview.shifted.length}{' '}
                    {preview.shifted.length === 1 ? 'allocation' : 'allocations'}:
                  </p>
                  <ul aria-label="Allocations that move" className="flex flex-col gap-0.5">
                    {preview.shifted.slice(0, SHIFTED_SHOWN).map((s) => (
                      <li key={s.key} className="flex items-baseline gap-2">
                        <span className="min-w-0 truncate">{s.name}</span>
                        <span className="num ml-auto shrink-0 text-muted-foreground">{s.to}</span>
                      </li>
                    ))}
                    {preview.shifted.length > SHIFTED_SHOWN ? (
                      <li className="text-muted-foreground">
                        and {preview.shifted.length - SHIFTED_SHOWN} more
                      </li>
                    ) : null}
                  </ul>
                </div>
              )}
              {preview.mode ? (
                <p className="flex items-start gap-2">
                  <ClockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>{preview.mode}</span>
                </p>
              ) : null}
              {preview.touchesPast ? (
                <p className="flex items-start gap-2">
                  <HistoryIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>Changes time before today: you will be asked to confirm.</span>
                </p>
              ) : null}
              {preview.overflow ? (
                <p className="flex items-start gap-2 text-underutilized">
                  <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>{preview.overflow}</span>
                </p>
              ) : null}
            </>
          )}
          {state.phase === 'saving' ? (
            <p className="text-muted-foreground">Saving…</p>
          ) : gesture.keyboard ? (
            <p className="text-xs text-muted-foreground">
              <Key>←</Key> <Key>→</Key> {STEP_NAME[gesture.scale]} · <Key>Enter</Key> to save ·{' '}
              <Key>Esc</Key> to cancel
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Let go to save · <Key>Esc</Key> to cancel
            </p>
          )}
        </>
      )}
    </section>,
    document.body,
  );
}

const noSubscribe = () => () => {};
/** True once hydrated: what only the client renders stays out of the server's markup. */
export const useHydrated = () =>
  useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );

/**
 * The layer's one polite live region and the bars' shared keyboard description (AC-19). It stays
 * mounted for the whole page, so a screen reader hears the chosen mode as soon as a key starts it,
 * each step's domain result, and that a cancelled gesture changed nothing. Saves and refusals are
 * announced by the view's own message (`report`), not repeated here.
 */
export function GestureAnnouncer({
  state,
  message,
  describedById,
  scale,
}: {
  state: GestureState;
  /** A one-off line, such as why a mode key did nothing; cleared when a gesture starts. */
  message: string | null;
  describedById: string;
  /** The view's step, for the keyboard description. */
  scale: GestureScale;
}) {
  const hydrated = useHydrated();
  // The keyboard gesture that has left its starting position: back there it says «nothing
  // changes» instead of repeating the mode.
  const stepped = useRef<Gesture | null>(null);
  const last = useRef<Gesture | null>(null);
  let text = '';
  if (state.phase === 'idle') {
    const ended = last.current;
    if (message) text = message;
    else if (ended?.keyboard && state.notice === null) {
      text = `Cancelled. ${ended.projectName} stays ${spanName(ended.origin, ended.scale, ended.leave)}.`;
    }
  } else {
    const { gesture } = state;
    last.current = gesture;
    const outcome = state.phase === 'loading' ? null : state.outcome;
    if (outcome !== null) stepped.current = gesture;
    if (gesture.keyboard && outcome === null && stepped.current !== gesture) {
      text = gestureModeText(gesture);
    } else if (state.phase !== 'loading') {
      text = previewOf(gesture, outcome).announcement;
    }
  }
  if (!hydrated) return null;
  return createPortal(
    <>
      <p data-testid="gesture-announcement" aria-live="polite" className="sr-only">
        {text}
      </p>
      <p id={describedById} hidden>
        {gestureKeysHelp(scale)}
      </p>
    </>,
    document.body,
  );
}
