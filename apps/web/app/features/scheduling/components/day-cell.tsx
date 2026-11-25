import { PlaneIcon } from 'lucide-react';
import { cn } from '~/shared/lib/utils';
import type { DayCellView } from '../day-view';
import { StateIcon } from './board-cell';

const quiet = (view: DayCellView) =>
  view.kind === 'free' || view.kind === 'non-working' || view.kind === 'incomplete-record';

/**
 * One resource-day on the day view (AC-01): the state icon and figure («4/8», «Away», «—»), and
 * the note under it («+8h over»). The state's text label is in the cell's text (sr-only) and in its
 * tooltip; a leave day that also carries work shows «Away · 4h» with the overbooked icon and the
 * plane (AC-01). Never colour alone (sad §8).
 */
export function DayCellContent({ view }: { view: DayCellView }) {
  return (
    <div
      data-state={view.kind}
      title={view.description}
      className={cn(
        'relative flex min-h-11 min-w-0 flex-col justify-center px-1.5 pt-1 pb-1.5',
        quiet(view) && 'text-muted-foreground',
        view.kind === 'needs-attention' &&
          'outline-1 -outline-offset-4 outline-foreground outline-dashed',
      )}
    >
      <span className="sr-only">
        {view.label}
        {view.away && view.kind !== 'away' ? ', Away' : ''}
      </span>
      <span className="flex min-w-0 items-center gap-1">
        <StateIcon kind={view.kind} className="size-3" />
        {view.away && view.kind !== 'away' ? (
          <PlaneIcon aria-hidden="true" className="size-3 shrink-0" />
        ) : null}
        <span
          className={cn(
            'num truncate text-xs leading-5',
            view.kind === 'free' ? 'font-normal' : 'font-medium',
          )}
        >
          {view.figure}
        </span>
      </span>
      {view.note ? (
        <span
          className={cn(
            'num truncate text-xs leading-4',
            view.kind === 'overbooked' && 'font-medium text-overload',
            view.kind === 'needs-attention' && 'font-medium',
          )}
        >
          {view.note}
        </span>
      ) : null}
      <span
        aria-hidden="true"
        className="absolute inset-x-1.5 bottom-[3px] block h-0.5 overflow-hidden rounded-full bg-muted"
      >
        <span
          className={cn('block h-full', view.kind === 'overbooked' ? 'bg-overload' : 'bg-ring')}
          style={{ width: `${view.fill}%` }}
        />
      </span>
    </div>
  );
}

/**
 * The whole-day figure beside a resource's hours on a project (AC-01b): quieter, the icon and
 * figure only, its label for screen readers.
 */
export function DayFigure({ view }: { view: DayCellView }) {
  return (
    <span
      title={view.description}
      className={cn(
        'flex min-w-0 items-center gap-1 text-xs whitespace-nowrap',
        view.kind === 'overbooked' || view.kind === 'needs-attention'
          ? 'font-medium'
          : 'text-muted-foreground',
      )}
    >
      <StateIcon kind={view.kind} className="size-3" />
      <span className="sr-only">{view.label}</span>
      <span className="num truncate">{view.figure}</span>
    </span>
  );
}
