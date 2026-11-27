import type { TimelineBlock, TimelineRow } from '@arv/contracts/scheduling';
import { ClockFadingIcon, Layers2Icon, PlaneIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { Button } from '~/shared/ui/button';
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '~/shared/ui/popover';
import { firstName } from '../allocation';
import { TYPE_LABEL } from '../board';
import { halfHours } from '../day-view';
import {
  outsideParts,
  placeIn,
  type TimelineAxis,
  timelineDayName,
  timeSpanText,
} from '../timeline';
import { TypeChip } from './board-cell';

/** A block's lane height and the gap above it, in px: lanes stack work on leave and overlaps. */
export const LANE = 28;
export const LANE_GAP = 4;

/** «Atlas CRM», the leave type, or «Away» when the viewer may not see it (AC-29). */
export const blockName = (block: TimelineBlock) => block.project?.name ?? 'Away';

/**
 * One allocation on the timeline at its time (AC-21): the project block labelled with the project
 * and its hours, or the dashed leave block filling the working hours, «Away» or its type (AC-22,
 * AC-29). Work on a leave day carries the overbooked mark (AC-22); the part outside the working
 * hours is dotted and marked, with no warning (AC-26). Opens its details read only: the timeline
 * is view-only (the board's popover needs the allocation's segments and versions, which the
 * timeline read does not carry). Narrow blocks drop their hours, then truncate the name; the full
 * text is in the accessible name.
 */
export function TimelineBlockView({
  block,
  row,
  date,
  axis,
  lane,
}: {
  block: TimelineBlock;
  row: Pick<TimelineRow, 'employee' | 'day' | 'workingHours' | 'overlaps'>;
  date: string;
  axis: TimelineAxis;
  lane: number;
}) {
  const name = blockName(block);
  const time = timeSpanText(block.span);
  const hours = `${halfHours(block.minutes)}h`;
  const overbooked = row.day.away && !block.away;
  const outside = outsideParts(block, row.workingHours);
  const overlaps = block.away
    ? []
    : row.overlaps.filter((o) => o.allocations.some((a) => a.allocationId === block.allocationId));
  const label = [
    name,
    hours,
    time,
    overbooked ? 'overbooked' : null,
    outside.length > 0 ? 'outside working hours' : null,
    overlaps.length > 0 ? 'booked twice' : null,
  ]
    .filter(Boolean)
    .join(', ');
  const person = firstName(row.employee.fullName);

  return (
    <div
      data-block={block.away ? 'away' : 'work'}
      className="absolute"
      style={{
        ...placeIn(block.span, axis),
        top: LANE_GAP + lane * (LANE + LANE_GAP),
        height: LANE,
        zIndex: 2 + lane,
      }}
    >
      <Popover>
        <PopoverTrigger
          aria-label={`${label}. Open details`}
          title={label}
          // A size container: a short block drops its hours before it cuts the name short.
          className="@container block size-full min-w-0 cursor-pointer rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <span
            className={cn(
              'relative flex size-full min-w-0 items-center gap-1.5 overflow-hidden rounded-sm px-1.5 text-xs font-medium',
              block.away || !block.project
                ? 'border border-l-3 border-dashed border-ring bg-muted text-foreground'
                : 'project-block',
            )}
            style={block.away || !block.project ? undefined : projectColorStyle(block.project.id)}
          >
            {outside.map((part) => (
              <span
                key={part.startMinute}
                data-outside
                aria-hidden="true"
                className="absolute inset-y-0 border-x border-dotted border-current bg-[repeating-linear-gradient(90deg,currentColor_0_1px,transparent_1px_4px)] opacity-25"
                style={placeIn(part, block.span)}
              />
            ))}
            {overbooked ? (
              <span data-mark="overbooked" className="relative inline-flex shrink-0">
                <TriangleAlertIcon aria-hidden="true" className="size-3.5 text-overload" />
                <span className="sr-only">Overbooked</span>
              </span>
            ) : null}
            {block.away ? (
              <span data-mark="away" className="relative inline-flex min-w-0 items-center gap-1">
                <PlaneIcon aria-hidden="true" className="size-3 shrink-0" />
                {block.project ? <span className="sr-only">Away</span> : null}
                <span className="truncate">{name}</span>
              </span>
            ) : (
              <span className="relative truncate">{name}</span>
            )}{' '}
            <span data-block-hours className="num relative shrink-0 @max-[5rem]:hidden">
              {hours}
            </span>
            {outside.length > 0 ? (
              <span data-mark="outside-working-hours" className="relative inline-flex shrink-0">
                <ClockFadingIcon aria-hidden="true" className="size-3.5" />
                <span className="sr-only">Outside working hours</span>
              </span>
            ) : null}
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[300px] gap-0 rounded-lg p-3">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                'size-3 shrink-0 rounded-[2px]',
                block.project && !block.away
                  ? 'project-block'
                  : 'border border-dashed border-ring bg-muted/50',
              )}
              style={block.project && !block.away ? projectColorStyle(block.project.id) : undefined}
            />
            <PopoverTitle className="min-w-0 flex-1 truncate text-sm font-semibold">
              {name}
            </PopoverTitle>
            {block.project ? (
              <TypeChip leave={block.away}>{TYPE_LABEL[block.project.type]}</TypeChip>
            ) : null}
            <PopoverClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
              <XIcon aria-hidden="true" />
            </PopoverClose>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {row.employee.fullName} · {timelineDayName(date)}
          </p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-xs leading-5 text-muted-foreground">Time</dt>
            <dd className="num text-right text-[13px] leading-5">{time}</dd>
            <dt className="text-xs leading-5 text-muted-foreground">Hours</dt>
            <dd className="num text-right text-[13px] leading-5">{hours}</dd>
          </dl>
          {overbooked ? (
            <Note icon={<TriangleAlertIcon className="text-overload" />}>
              {person} is away this day: this work overbooks it.
            </Note>
          ) : null}
          {overlaps.map((overlap) => {
            const other = overlap.allocations.find((a) => a.allocationId !== block.allocationId);
            return (
              <Note key={`${overlap.startMinute}-${other?.allocationId}`} icon={<Layers2Icon />}>
                Booked twice{' '}
                {timeSpanText({
                  startMinute: overlap.startMinute,
                  endMinute: overlap.endMinute,
                })}
                , with {other?.project.name}.
              </Note>
            );
          })}
          {outside.length > 0 ? (
            <Note icon={<ClockFadingIcon />}>
              {row.workingHours
                ? `Partly or wholly outside ${person}’s working hours ${timeSpanText(row.workingHours)}.`
                : `Outside working hours: ${person} has none this day.`}
            </Note>
          ) : null}
          <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
            The timeline is view only.
          </p>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function Note({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className="mt-3 flex gap-2 rounded-md border border-border p-2 text-[13px] leading-5 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">
      <span aria-hidden="true">{icon}</span>
      <span>{children}</span>
    </p>
  );
}
