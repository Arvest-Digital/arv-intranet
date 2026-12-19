import { Layers2Icon, PlaneIcon } from 'lucide-react';
import { cn } from '~/shared/lib/utils';
import type { DayCellView } from '../day-view';
import {
  cellPlaqueTone,
  PlaqueSurface,
  plaqueDetail,
  plaqueHeadline,
  StateIcon,
} from './board-cell';

const quiet = (view: DayCellView) =>
  view.kind === 'free' || view.kind === 'non-working' || view.kind === 'incomplete-record';

/**
 * One resource-day on the day view (AC-01): the state icon and figure («4/8», «Away», «—»), and
 * the note under it («+8h over»). The state's text label is in the cell's text (sr-only) and in its
 * tooltip; a leave day that also carries work shows «Away · 4h» with the overbooked icon and the
 * plane (AC-01); a day with a time overlap carries «Booked twice» (schedule-daily-view AC-25).
 * Never colour alone (sad §8).
 */
export function DayCellContent({ view }: { view: DayCellView }) {
  const tone = cellPlaqueTone(view.kind);
  // On a plaque: «75%», then the hours and what is over; elsewhere the figure and the note.
  const second = tone ? plaqueDetail(view) : view.note;
  return (
    <div
      data-state={view.kind}
      title={view.description}
      className={cn(
        'relative flex min-h-11 min-w-0 flex-col justify-center px-1.5 pt-1 pb-1.5',
        tone ? tone.text : quiet(view) && 'text-muted-foreground',
        view.kind === 'needs-attention' &&
          'outline-1 -outline-offset-4 outline-foreground outline-dashed',
      )}
    >
      {tone ? <PlaqueSurface surface={tone.surface} /> : null}
      <span className="sr-only">
        {view.label}
        {view.away && view.kind !== 'away' ? ', Away' : ''}
      </span>
      <span className="relative flex min-w-0 items-center gap-1">
        <StateIcon kind={view.kind} className={cn('size-3', tone && 'text-current')} />
        {view.away && view.kind !== 'away' ? (
          <PlaneIcon aria-hidden="true" className="size-3 shrink-0" />
        ) : null}
        <span
          className={cn(
            'num truncate text-xs leading-5',
            view.kind === 'free' ? 'font-normal' : 'font-semibold',
          )}
        >
          {tone && view.kind !== 'away' ? plaqueHeadline(view) : view.figure}
        </span>
        <BookedTwice view={view} />
      </span>
      {second && !(view.kind === 'away' && second === view.figure) ? (
        <span
          className={cn(
            'num relative truncate text-xs leading-4',
            (view.kind === 'overbooked' || view.kind === 'needs-attention') && 'font-medium',
          )}
        >
          {second}
        </span>
      ) : null}
      {tone ? null : (
        <span
          aria-hidden="true"
          className="absolute inset-x-1.5 bottom-[3px] block h-0.5 overflow-hidden rounded-full bg-muted"
        >
          <span className="block h-full bg-ring" style={{ width: `${view.fill}%` }} />
        </span>
      )}
    </div>
  );
}

/**
 * The time-overlap mark on a day (schedule-daily-view AC-25): the icon, its label for screen
 * readers and in the cell's tooltip (the day columns are too narrow for the words).
 */
function BookedTwice({ view }: { view: DayCellView }) {
  if (!view.timeOverlap) return null;
  return (
    <span data-mark="booked-twice" className="ml-auto inline-flex shrink-0">
      <Layers2Icon aria-hidden="true" className="size-3" />
      <span className="sr-only">Booked twice</span>
    </span>
  );
}
