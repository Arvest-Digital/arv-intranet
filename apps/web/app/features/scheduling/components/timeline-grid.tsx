import type { Timeline, TimelineRow, TimeSpan } from '@arv/contracts/scheduling';
import {
  BanIcon,
  CircleIcon,
  CircleQuestionMarkIcon,
  ClockFadingIcon,
  ClockIcon,
  Layers2Icon,
  type LucideIcon,
  PlaneIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { Fragment } from 'react';
import { cn } from '~/shared/lib/utils';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import { dayCellView } from '../day-view';
import {
  blockLanes,
  clockOf,
  placeIn,
  type TimelineAxis,
  timelineAxis,
  timelineDayName,
  timeSpanText,
} from '../timeline';
import { cellTone } from './board-cell';
import { nameCellClass, PersonName, rowClass, weekCellClass } from './board-grid';
import { DayCellContent } from './day-cell';
import { LANE, LANE_GAP, TimelineBlockView } from './timeline-block';

/** What the timeline marks, each with a text label and an icon, never colour alone (sad §8). */
export type TimelineMark =
  | 'working-hours'
  | 'free'
  | 'away'
  | 'non-working'
  | 'incomplete-record'
  | 'overbooked'
  | 'booked-twice'
  | 'outside-working-hours';

export const TIMELINE_MARK_LABEL: Record<TimelineMark, string> = {
  'working-hours': 'Working hours',
  free: 'Free',
  away: 'Away',
  'non-working': 'Non-working all day',
  'incomplete-record': 'Capacity unknown',
  overbooked: 'Overbooked',
  'booked-twice': 'Booked twice',
  'outside-working-hours': 'Outside working hours',
};

export const TIMELINE_MARK_ICON: Record<TimelineMark, LucideIcon> = {
  'working-hours': ClockIcon,
  free: CircleIcon,
  away: PlaneIcon,
  'non-working': BanIcon,
  'incomplete-record': CircleQuestionMarkIcon,
  overbooked: TriangleAlertIcon,
  'booked-twice': Layers2Icon,
  'outside-working-hours': ClockFadingIcon,
};

export function MarkIcon({ mark, className }: { mark: TimelineMark; className?: string }) {
  const Icon = TIMELINE_MARK_ICON[mark];
  return (
    <Icon
      aria-hidden="true"
      className={cn('size-3.5 shrink-0', mark === 'overbooked' && 'text-overload', className)}
    />
  );
}

/**
 * The narrowest an hour gets, in px: 15-minute steps stay 12px, on the 4px grid, and «08:00» still
 * fits. The axis takes whatever width is left beside the name and day columns, so on a desktop the
 * whole day fits without sideways scrolling; below this the table scrolls (a phone).
 */
const MIN_HOUR_WIDTH = 48;
/** The day-figure column at the row end, sticky on the right from `sm` up like the name column. */
const FIGURE_WIDTH = 96;

const placeOf = (span: TimeSpan, axis: TimelineAxis) => placeIn(span, axis);

/** Hour lines across a track; quarter-hour ticks too on the axis. */
const gridLines = (axis: TimelineAxis, quarters: boolean): React.CSSProperties => {
  const hourCount = (axis.endMinute - axis.startMinute) / 60;
  const hour = `linear-gradient(to right, var(--border) 1px, transparent 1px)`;
  const quarter = `linear-gradient(to right, color-mix(in oklch, var(--border) 60%, transparent) 1px, transparent 1px)`;
  return quarters
    ? {
        backgroundImage: `${hour}, ${quarter}`,
        backgroundSize: `${100 / hourCount}% 100%, ${100 / (hourCount * 4)}% 6px`,
        backgroundPosition: 'left top, left bottom',
        backgroundRepeat: 'repeat-x',
      }
    : { backgroundImage: hour, backgroundSize: `${100 / hourCount}% 100%` };
};

/**
 * The one-day timeline (AC-21): a sticky name column with each person's working hours, a time
 * axis of at least 08:00–18:00 widened to fit, and per person their working hours as a quiet band,
 * their free time, their allocations as blocks at their times, overlaps and the day's figure
 * («6/8») at the row end. Always one row per person. View only. The own timeline (AC-30) draws
 * its one row under its own `label`.
 */
export function TimelineGrid({ data, label }: { data: Timeline; label?: string }) {
  const axis = timelineAxis(data.rows);
  const trackWidth = ((axis.endMinute - axis.startMinute) / 60) * MIN_HOUR_WIDTH;
  const range = `${clockOf(axis.startMinute)}–${clockOf(axis.endMinute)}`;
  return (
    <table
      aria-label={label ?? `Timeline for ${timelineDayName(data.date)}, one row per person`}
      className="w-full table-fixed border-separate border-spacing-0 text-sm"
      style={{ minWidth: `calc(var(--namew) + ${trackWidth + FIGURE_WIDTH}px)` }}
    >
      <colgroup>
        <col style={{ width: 'var(--namew)' }} />
        <col />
        <col style={{ width: FIGURE_WIDTH }} />
      </colgroup>
      <TableHeader className="[&_tr]:border-b-0">
        <TableRow className={rowClass}>
          <TableHead className="sticky top-0 left-0 z-20 h-10 border-r border-b border-border bg-background px-3 text-xs font-normal text-muted-foreground">
            <span className="flex items-center justify-between">
              <span>People</span>
              <span className="num">{data.rows.length}</span>
            </span>
          </TableHead>
          <TableHead
            scope="col"
            className="sticky top-0 z-10 h-10 border-b border-l border-border bg-background p-0 text-xs font-normal"
          >
            <span className="sr-only">Time of day {range}</span>
            <div aria-hidden="true" className="relative h-full" style={gridLines(axis, true)}>
              {axis.hours.map((minute) => (
                <span
                  key={minute}
                  className="num absolute top-1.5 pl-1 text-muted-foreground"
                  style={{ left: placeOf({ startMinute: minute, endMinute: minute }, axis).left }}
                >
                  {clockOf(minute)}
                </span>
              ))}
            </div>
          </TableHead>
          <TableHead
            scope="col"
            data-day-figure
            className="sticky top-0 z-10 h-10 border-b border-l border-border bg-background px-1.5 text-xs font-normal text-muted-foreground sm:right-0 sm:z-20"
          >
            Day
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="[&_tr:last-child]:border-b-0">
        {data.rows.map((row) => (
          <TimelinePersonRow key={row.employee.id} row={row} date={data.date} axis={axis} />
        ))}
      </TableBody>
    </table>
  );
}

function TimelinePersonRow({
  row,
  date,
  axis,
}: {
  row: TimelineRow;
  date: string;
  axis: TimelineAxis;
}) {
  const lanes = blockLanes(row.blocks);
  const laneCount = Math.max(1, ...lanes.map((l) => l + 1));
  const height = LANE_GAP + laneCount * (LANE + LANE_GAP);
  const view = dayCellView(row.day);
  // No working hours: a holiday, a day off, after a hidden employment end (AC-22, AC-29), or an
  // incomplete record whose capacity is unknown.
  const dayMark: TimelineMark | null =
    row.workingHours !== null
      ? null
      : row.day.state === 'incomplete-record'
        ? 'incomplete-record'
        : 'non-working';
  return (
    <TableRow className={rowClass}>
      <TableHead scope="row" className={cn(nameCellClass, 'align-top font-normal')}>
        <PersonName row={row} board={{ to: date }} />
        {row.workingHours ? (
          <div className="-mt-1 pr-3 pb-1.5 pl-16 text-xs">
            <span
              data-mark="working-hours"
              className="inline-flex items-center gap-1 whitespace-nowrap"
            >
              <MarkIcon mark="working-hours" className="size-3 text-muted-foreground" />
              <span className="sr-only">Working hours</span>
              <span className="num">{timeSpanText(row.workingHours)}</span>
            </span>
          </div>
        ) : null}
      </TableHead>
      <TableCell
        className={cn(
          weekCellClass,
          // Its own stacking context: blocks never rise over the sticky name and day columns.
          'isolate p-0 align-top',
          dayMark === 'non-working' && 'bg-muted/50',
          dayMark === 'incomplete-record' &&
            'bg-[repeating-linear-gradient(135deg,var(--border)_0_1px,transparent_1px_6px)]',
        )}
      >
        <div className="relative" style={{ height, ...gridLines(axis, false) }}>
          {row.workingHours ? (
            <span
              aria-hidden="true"
              className="absolute inset-y-0 border-x border-border bg-muted/60"
              style={placeOf(row.workingHours, axis)}
            />
          ) : null}
          {dayMark ? (
            <span
              data-mark={dayMark}
              className="sticky left-0 z-[1] inline-flex items-center gap-1.5 px-2 text-xs whitespace-nowrap text-muted-foreground"
              style={{ height: LANE, marginTop: LANE_GAP }}
            >
              <MarkIcon mark={dayMark} />
              {TIMELINE_MARK_LABEL[dayMark]}
            </span>
          ) : null}
          {row.freeTime.map((free) => {
            const time = timeSpanText(free);
            return (
              <span
                key={free.startMinute}
                data-mark="free"
                title={`Free ${time}`}
                className="absolute z-[1] flex min-w-0 items-center gap-1 overflow-hidden rounded-sm border border-dashed border-border px-1.5 text-xs text-muted-foreground"
                style={{ ...placeOf(free, axis), top: LANE_GAP, height: LANE }}
              >
                <MarkIcon mark="free" className="size-3" />
                <span className="truncate">Free</span>
                <span className="sr-only"> {time}</span>
              </span>
            );
          })}
          {/* The overlap's hatch sits under the blocks (z-order), so it never strikes through a
              label; it shows in the lane gaps, and the band under the track carries it in full. */}
          {row.overlaps.map((overlap) => (
            <span
              key={`${overlap.startMinute}-${overlap.allocations[0].allocationId}-${overlap.allocations[1].allocationId}`}
              aria-hidden="true"
              data-overlap-hatch
              className="pointer-events-none absolute inset-y-0 z-[1] border-x border-foreground/40 bg-[repeating-linear-gradient(135deg,color-mix(in_oklch,var(--foreground)_40%,transparent)_0_1px,transparent_1px_5px)]"
              style={placeOf(
                { startMinute: overlap.startMinute, endMinute: overlap.endMinute },
                axis,
              )}
            />
          ))}
          {row.blocks.map((block, i) => (
            <TimelineBlockView
              key={block.allocationId}
              block={block}
              row={row}
              date={date}
              axis={axis}
              lane={lanes[i] ?? 0}
            />
          ))}
        </div>
        {row.overlaps.length > 0 ? (
          <div className="relative h-7">
            {row.overlaps.map((overlap) => {
              const time = timeSpanText({
                startMinute: overlap.startMinute,
                endMinute: overlap.endMinute,
              });
              const [a, b] = overlap.allocations;
              const place = placeOf(
                { startMinute: overlap.startMinute, endMinute: overlap.endMinute },
                axis,
              );
              return (
                <Fragment key={`${overlap.startMinute}-${a.allocationId}-${b.allocationId}`}>
                  {/* The overlap's time as a hatched band in the gap under the blocks. */}
                  <span
                    aria-hidden="true"
                    data-overlap-band
                    className="absolute top-0 h-1.5 border border-foreground/60 bg-[repeating-linear-gradient(135deg,var(--foreground)_0_1px,transparent_1px_4px)]"
                    style={place}
                  />
                  <span
                    data-mark="booked-twice"
                    title={`Booked twice ${time}: ${a.project.name} and ${b.project.name}`}
                    className="absolute top-2 inline-flex h-5 items-center gap-1 text-xs font-medium whitespace-nowrap"
                    style={{ left: place.left }}
                  >
                    <MarkIcon mark="booked-twice" className="size-3" />
                    Booked twice <span className="num">{time}</span>
                  </span>
                </Fragment>
              );
            })}
          </div>
        ) : null}
      </TableCell>
      <TableCell
        aria-label={`${row.employee.fullName}, ${timelineDayName(date)}: ${view.description}`}
        data-day-figure
        // Sticky on the right from `sm` up, so the day's figure is always in view; opaque, with
        // its state's tone on a layer beneath the figure.
        className={cn(weekCellClass, 'bg-background align-top sm:sticky sm:right-0 sm:z-[5]')}
      >
        <span aria-hidden="true" className={cn('absolute inset-0', cellTone(view.kind))} />
        <div className="relative">
          <DayCellContent view={view} />
        </div>
      </TableCell>
    </TableRow>
  );
}

/** What each mark on the timeline means (sad §8: text and icon, never colour alone). */
export function TimelineLegend() {
  return (
    <footer className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border px-4 py-2.5 text-xs">
      <span className="text-muted-foreground">Legend</span>
      {(Object.keys(TIMELINE_MARK_LABEL) as TimelineMark[]).map((mark) => (
        <span key={mark} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <MarkIcon mark={mark} />
          <span>{TIMELINE_MARK_LABEL[mark]}</span>
        </span>
      ))}
    </footer>
  );
}
