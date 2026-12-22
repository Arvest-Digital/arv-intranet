import type { BoardAllocation } from '@arv/contracts/scheduling';
import {
  BanIcon,
  CalendarXIcon,
  CircleCheckIcon,
  CircleIcon,
  CircleQuestionMarkIcon,
  ContrastIcon,
  type LucideIcon,
  PlaneIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import type { CellView, StateKind } from '../board';

/** One icon per state, so states differ by shape as well as by text (QS-7). */
export const STATE_ICON: Record<StateKind, LucideIcon> = {
  free: CircleIcon,
  'partly-booked': ContrastIcon,
  'fully-booked': CircleCheckIcon,
  overbooked: TriangleAlertIcon,
  'non-working': BanIcon,
  'incomplete-record': CircleQuestionMarkIcon,
  'needs-attention': CalendarXIcon,
  away: PlaneIcon,
};

export function StateIcon({ kind, className }: { kind: StateKind; className?: string }) {
  const Icon = STATE_ICON[kind];
  return (
    <Icon
      aria-hidden="true"
      className={cn('size-3.5 shrink-0', kind === 'overbooked' && 'text-overload', className)}
    />
  );
}

/** A team total's «⚠ N over»: the icon carries the overload colour, the text stays readable on the tint. */
export function OverCount({ over }: { over: number }) {
  return (
    <span className="inline-flex items-center gap-0.5 font-medium">
      <TriangleAlertIcon aria-hidden="true" className="size-3 shrink-0 text-overload" />
      {over} over
    </span>
  );
}

/** Cell surface per state: non-working quiet, capacity unknown hatched (the load plaque on top). */
export const cellTone = (kind: StateKind) =>
  cn(
    kind === 'non-working' && 'bg-muted/50',
    kind === 'incomplete-record' &&
      'bg-[repeating-linear-gradient(135deg,var(--border)_0_1px,transparent_1px_6px)]',
  );

/**
 * The load plaque (2026-12-17, after Float): a person's booked share as a solid block in the
 * cell — neutral within capacity (lighter while partly booked), red over it, the time-off hatch on
 * leave. Free, non-working and unknown-capacity cells get none. `surface` paints the block, `text`
 * colours what lies on it.
 */
export const plaqueTone = (
  kind: StateKind,
): { readonly surface: string; readonly text: string } | null =>
  kind === 'overbooked'
    ? { surface: 'bg-overload', text: 'text-overload-foreground' }
    : kind === 'fully-booked'
      ? { surface: 'bg-primary', text: 'text-primary-foreground' }
      : kind === 'partly-booked'
        ? { surface: 'bg-primary/75', text: 'text-primary-foreground' }
        : kind === 'away'
          ? { surface: 'time-off-hatch bg-muted', text: 'text-foreground' }
          : null;

/**
 * The plaque of a week or a day cell on the grids: as `plaqueTone`, and a free one is a plaque too,
 * a quiet one (owner, 2026-12-19): «0%» over «0/40», the same block as a booked or overbooked one,
 * so the empty weeks and days of a row don't stand out. Half of --muted at most, so the muted text
 * on it keeps 4.5:1.
 */
export const cellPlaqueTone = (kind: StateKind) =>
  plaqueTone(kind) ??
  (kind === 'free' ? { surface: 'bg-muted/50', text: 'text-muted-foreground' } : null);

/** The plaque's block, inset 2 px in its cell. */
export function PlaqueSurface({ surface }: { surface: string }) {
  return (
    <span
      aria-hidden="true"
      data-plaque=""
      className={cn('absolute inset-0.5 rounded-sm', surface)}
    />
  );
}

/** «75%» on a plaque, or the figure («4/8», «Away») where there is no share to give. */
export const plaqueHeadline = (view: {
  readonly percent: number | null;
  readonly figure: string;
}) => (view.percent === null ? view.figure : `${view.percent}%`);

/** The plaque's second line: the hours under «75%», and what is over: «48/40 · Wed +4h». */
export const plaqueDetail = (view: {
  readonly percent: number | null;
  readonly figure: string;
  readonly note: string | null;
}): string | null =>
  [view.percent === null ? null : view.figure, view.note].filter(Boolean).join(' · ') || null;

const quietText = (kind: StateKind) =>
  kind === 'free' || kind === 'non-working' || kind === 'incomplete-record';

/** The thin booked-share bar along the bottom of a cell. */
function FillBar({ view, className }: { view: CellView; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('block overflow-hidden rounded-full bg-muted', className)}
    >
      <span
        className={cn(
          'block h-full',
          view.kind === 'overbooked'
            ? 'bg-overload'
            : view.kind === 'needs-attention'
              ? 'bg-foreground'
              : 'bg-ring',
        )}
        style={{ width: `${view.fill}%` }}
      />
    </span>
  );
}

/**
 * A week cell in the multi-week grid: state icon, «allocated/capacity», the note (over, capacity
 * unknown, past end) and «away · N days». The state's text label is part of the cell's text.
 * Always two lines and one height (owner, 2026-12-19): the figure, then the hours, what is over
 * and the days away on one truncated line, so every week's plaque in a row is the same block; the
 * whole of it is the cell's title.
 */
export function WeekCell({ view }: { view: CellView }) {
  const tone = cellPlaqueTone(view.kind);
  // On a plaque: «75%», then the hours and what is over; elsewhere the figure and the note.
  const second = tone ? plaqueDetail(view) : view.note;
  return (
    <div
      data-state={view.kind}
      title={view.description}
      className={cn(
        'relative flex h-14 flex-col justify-center px-2 py-1',
        tone ? tone.text : quietText(view.kind) && 'text-muted-foreground',
        view.kind === 'needs-attention' &&
          'outline-1 -outline-offset-4 outline-foreground outline-dashed',
      )}
    >
      {tone ? <PlaqueSurface surface={tone.surface} /> : null}
      <span className="sr-only">{view.label}</span>
      <span className="relative flex min-w-0 items-center gap-1.5">
        <StateIcon kind={view.kind} className={tone ? 'text-current' : undefined} />
        <span
          className={cn(
            'num text-[13px] leading-5 whitespace-nowrap',
            view.kind === 'free' ? 'font-normal' : 'font-semibold',
          )}
        >
          {tone ? plaqueHeadline(view) : view.figure}
        </span>
      </span>
      {second || view.away ? (
        <span className="relative flex min-w-0 items-center gap-1 text-xs whitespace-nowrap">
          {second ? (
            <span
              className={cn(
                'num min-w-0 truncate',
                (view.kind === 'overbooked' || view.kind === 'needs-attention') && 'font-medium',
              )}
            >
              {second}
            </span>
          ) : null}
          {second && view.away ? <span aria-hidden="true">·</span> : null}
          {view.away ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <PlaneIcon aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{view.away}</span>
            </span>
          ) : null}
        </span>
      ) : null}
      {tone ? null : <FillBar view={view} className="absolute inset-x-2 bottom-[3px] h-0.5" />}
    </div>
  );
}

/** A project's coloured block, or the dashed «Away» block for leave. */
export function AllocationBlock({
  allocation,
  children,
  className,
}: {
  allocation: BoardAllocation;
  children: React.ReactNode;
  className?: string;
}) {
  const leave = allocation.away;
  return (
    <span
      className={cn(
        'flex min-w-0 items-center gap-1.5 rounded-sm',
        leave
          ? 'border border-l-3 border-dashed border-ring bg-muted/50 text-foreground'
          : 'project-block',
        className,
      )}
      style={leave || !allocation.project ? undefined : projectColorStyle(allocation.project.id)}
    >
      {children}
    </span>
  );
}

/**
 * The 1-week zoom's wide cell: the state label and figure with a bar, and «away · N days». The
 * allocations themselves are on the project rows below (open question 11, 2026-12-03).
 */
export function WeekDetailCell({ view }: { view: CellView }) {
  return (
    <div
      data-state={view.kind}
      className="grid grid-cols-[minmax(0,15rem)_auto] items-start gap-x-8 gap-y-2 py-2.5 pr-4 pl-3 max-md:grid-cols-1"
    >
      <div
        className={cn(
          'flex flex-col gap-1.5 pt-1.5',
          view.kind === 'needs-attention' &&
            'rounded-xs outline-1 outline-offset-4 outline-foreground outline-dashed',
        )}
      >
        <div className="flex items-center gap-2">
          <StateIcon kind={view.kind} className="size-4" />
          <span className={cn('font-medium', quietText(view.kind) && 'text-muted-foreground')}>
            {view.label}
          </span>
          {view.kind === 'incomplete-record' ? null : (
            <span className="num ml-auto font-semibold">{view.figure}</span>
          )}
        </div>
        <FillBar view={view} className="h-1" />
        {view.note ? <span className="text-xs font-medium">{view.note}</span> : null}
      </div>
      {view.away ? (
        <span className="inline-flex h-8 items-center gap-1.5 text-[13px] font-medium whitespace-nowrap">
          <PlaneIcon aria-hidden="true" className="size-3.5" />
          {view.away}
        </span>
      ) : null}
    </div>
  );
}

/** A small bordered label: a project type, «Ends 15 Dec». Leave gets a dashed border. */
export function TypeChip({
  children,
  leave = false,
  title,
}: {
  children: React.ReactNode;
  leave?: boolean;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border border-border px-1.5 text-xs font-medium whitespace-nowrap',
        leave && 'border-dashed',
      )}
    >
      {children}
    </span>
  );
}
