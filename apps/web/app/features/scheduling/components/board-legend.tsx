import { HistoryIcon, Layers2Icon, PlaneIcon } from 'lucide-react';
import type { StateKind } from '../board';
import { STATE_LABEL } from '../board';
import { StateIcon } from './board-cell';

type Example = readonly [StateKind, string];

const WEEK_STATES: ReadonlyArray<Example> = [
  ['free', '0/40'],
  ['partly-booked', '24/40'],
  ['fully-booked', '40/40'],
  ['overbooked', '48/40'],
  ['non-working', '—'],
  ['incomplete-record', '?'],
];

/** The day view's states (schedule-daily-view AC-01): daily figures, and «away» is a day state. */
const DAY_STATES: ReadonlyArray<Example> = [
  ['free', '0/8'],
  ['partly-booked', '4/8'],
  ['fully-booked', '8/8'],
  ['overbooked', '16/8'],
  ['away', 'Away'],
  ['non-working', '—'],
  ['incomplete-record', '?'],
];

/**
 * What the icons mean, for the weekly board (`zoom="week"`, the default) or the day view
 * (`zoom="day"`). «Needs attention» is listed only for viewers who can see the mark (AC-22).
 */
export function BoardLegend({
  showAttention,
  zoom = 'week',
}: {
  showAttention: boolean;
  zoom?: 'week' | 'day';
}) {
  const base = zoom === 'day' ? DAY_STATES : WEEK_STATES;
  const states: ReadonlyArray<Example> = showAttention
    ? [...base, ['needs-attention', 'past end date']]
    : base;
  return (
    <footer className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border px-4 py-2.5 text-xs">
      <span className="text-muted-foreground">Legend</span>
      {states.map(([kind, example]) => (
        <span key={kind} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <StateIcon kind={kind} />
          {STATE_LABEL[kind]}
          <span className="num text-muted-foreground">{example}</span>
        </span>
      ))}
      {zoom === 'week' ? (
        <>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <PlaneIcon aria-hidden="true" className="size-3.5" />
            Away
            <span className="num text-muted-foreground">· 3d</span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <HistoryIcon aria-hidden="true" className="size-3.5" />
            Past, changes ask to confirm
          </span>
        </>
      ) : (
        <>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <StateIcon kind="overbooked" />
            <PlaneIcon aria-hidden="true" className="size-3.5" />
            Work on a leave day
            <span className="num text-muted-foreground">Away · 4h</span>
          </span>
          {/* schedule-daily-view AC-25: two allocations at the same time of day. */}
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Layers2Icon aria-hidden="true" className="size-3.5" />
            Booked twice
          </span>
        </>
      )}
    </footer>
  );
}
