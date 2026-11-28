import { LoaderCircleIcon, MoveHorizontalIcon, TriangleAlertIcon } from 'lucide-react';
import { createPortal } from 'react-dom';
import { cn } from '~/shared/lib/utils';
import { type Gesture, type GestureState, previewOf } from '../gesture';

const TITLE: Record<Gesture['kind'], string> = {
  move: 'Moving',
  'start-edge': 'Changing the start of',
  'end-edge': 'Changing the end of',
};

/**
 * What a gesture step shows (schedule-daily-view AC-13, AC-19): the new dates, each affected
 * week's total against capacity with the allocation's own hours in it, the days it makes
 * overbooked or worse, the times it books twice, work on leave days — or why letting go there is
 * refused (AC-14, AC-16). Every line is a lookup in the outcome table (ADR-0004). A floating
 * layer at the bottom of the viewport, out of the grid's scroll; one polite live region reads the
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
          {TITLE[gesture.kind]} {gesture.projectName} · {gesture.personName}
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
          ) : (
            <p className="text-xs text-muted-foreground">
              Let go to save ·{' '}
              <kbd className="rounded border border-border px-1 font-mono text-[11px] text-foreground">
                Esc
              </kbd>{' '}
              to cancel
            </p>
          )}
        </>
      )}
      <p data-testid="gesture-announcement" aria-live="polite" className="sr-only">
        {preview ? preview.announcement : ''}
      </p>
    </section>,
    document.body,
  );
}
