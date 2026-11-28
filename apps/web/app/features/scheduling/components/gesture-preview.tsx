import { LoaderCircleIcon, MoveHorizontalIcon, TriangleAlertIcon } from 'lucide-react';
import { useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '~/shared/lib/utils';
import { dayRangeName } from '../day-view';
import {
  GESTURE_KEYS_HELP,
  GESTURE_TITLE,
  type Gesture,
  type GestureState,
  gestureModeText,
  previewOf,
} from '../gesture';

const Key = ({ children }: { children: React.ReactNode }) => (
  <kbd className="rounded border border-border px-1 font-mono text-[11px] text-foreground">
    {children}
  </kbd>
);

/**
 * What a gesture step shows (schedule-daily-view AC-13, AC-19): the new dates, each affected
 * week's total against capacity with the allocation's own hours in it, the days it makes
 * overbooked or worse, the times it books twice, work on leave days — or why letting go there is
 * refused (AC-14, AC-16). Every line is a lookup in the outcome table (ADR-0004). A floating
 * layer at the bottom of the viewport, out of the grid's scroll; `GestureAnnouncer` reads the
 * step's result (ADR-0006).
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
          {GESTURE_TITLE[gesture.kind]} {gesture.projectName} · {gesture.personName}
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
          <p className="num text-sm font-semibold">{preview.dates}</p>
          {preview.unchanged ? (
            <p className="text-muted-foreground">Where it was — nothing changes.</p>
          ) : preview.refusal ? (
            <p className="flex items-start gap-2 text-destructive">
              <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{preview.refusal} Letting go here puts it back.</span>
            </p>
          ) : (
            <>
              <ul className="flex flex-col gap-0.5">
                {preview.weeks.map((week) => (
                  <li key={week.weekStart} className="flex items-baseline gap-2">
                    <span className="num w-10 shrink-0 text-muted-foreground">{week.name}</span>
                    <span
                      className={cn(
                        'num font-medium',
                        week.label === 'Overbooked' && 'text-overload',
                      )}
                    >
                      {week.figure}
                    </span>
                    <span className="min-w-0 truncate text-muted-foreground">
                      {[week.label, week.note, week.own ? `${week.own}h of this allocation` : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
              {preview.worse ? (
                <p className="font-medium text-overload">
                  {preview.worse} <span className="num">{preview.worseDays.join(', ')}</span>
                </p>
              ) : null}
              {preview.overlaps ? <p>{preview.overlaps}</p> : null}
              {preview.onLeave.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </>
          )}
          {state.phase === 'saving' ? (
            <p className="text-muted-foreground">Saving…</p>
          ) : gesture.keyboard ? (
            <p className="text-xs text-muted-foreground">
              <Key>←</Key> <Key>→</Key> one working day · <Key>Enter</Key> to save · <Key>Esc</Key>{' '}
              to cancel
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
 * The island's one polite live region and the bars' shared keyboard description (AC-20,
 * ADR-0006). It stays mounted for the whole page, so a screen reader hears the chosen mode as soon
 * as a key starts it, each step's domain result, and that a cancelled gesture changed nothing.
 * Saves and refusals are announced by the board's own message (`report`), not repeated here.
 */
export function GestureAnnouncer({
  state,
  message,
  describedById,
}: {
  state: GestureState;
  /** A one-off line, such as why a mode key did nothing; cleared when a gesture starts. */
  message: string | null;
  describedById: string;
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
      text = `Cancelled. ${ended.projectName} stays ${dayRangeName(ended.origin.startsOn, ended.origin.endsOn)}.`;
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
        {GESTURE_KEYS_HELP}
      </p>
    </>,
    document.body,
  );
}
