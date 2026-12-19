import type { TimelinePersonRow, TimeOverlap } from '@arv/contracts/scheduling';
import {
  ChevronsLeftIcon,
  ChevronsRightIcon,
  ClockFadingIcon,
  ClockIcon,
  Layers2Icon,
  PlaneIcon,
  TimerIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';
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
import { anchorDescription, anchorOf, pushedLabel } from '../anchor';
import { lastWorkDay, mondayOf, TYPE_LABEL } from '../board';
import { dayName } from '../day-view';
import { byClockOf, type TimeScale } from '../gesture';
import { barAllocation, leaveAllocation } from '../person-rows';
import {
  blockHours,
  type DayBlock,
  outsideParts,
  placeIn,
  type TimelineAxis,
  timelineDayName,
  timeSpanText,
} from '../timeline';
import { AllocationPopover, useAllocationEditing } from './allocation-popover';
import { FollowsMark, PushedLabel, WithFollowsMark } from './anchor-marks';
import { FACE, FACE_INSET, LANE, LANE_GAP } from './bar-size';
import { TypeChip } from './board-cell';
import { leaveTarget } from './board-grid';
import {
  GestureBar,
  type GestureKeyProps,
  type GestureRun,
  type GestureTarget,
} from './gesture-island';

export { FACE, FACE_INSET, LANE, LANE_GAP } from './bar-size';

/** «CRM discovery» (its title, AC-16), the project, the leave type, or «Away» when redacted (AC-29). */
export const blockName = (block: DayBlock) =>
  block.source.kind === 'work'
    ? (block.source.bar.title ?? block.source.bar.project.name)
    : (block.project?.name ?? 'Away');

/** The person's row as a block needs it. */
type BlockRow = Pick<TimelinePersonRow, 'employee' | 'employmentEnd' | 'day' | 'workingHours'>;

/**
 * The run a block is on (planner-tracker D-11): the day's piece, and, for by-clock work glued to
 * the days around it through midnight, the booking's start before it and its end after it — the
 * timeline reads one day, so it takes them from the bar's span. Its right edge has a handle only
 * when the run ends this day: the outcome table of the one-day window lists ends inside the day.
 */
const blockRun = (block: DayBlock, date: string): GestureRun | null => {
  if (block.source.kind !== 'work' || block.minutes <= 0) return null;
  const { bar } = block.source;
  const clock = bar.byClock === true;
  const gluedBefore = clock && block.continuesBefore && block.span.startMinute === 0;
  const gluedAfter = clock && block.continuesAfter && block.span.endMinute === 1440;
  const startsAt = gluedBefore ? bar.startsAt : { date, minute: block.span.startMinute };
  const endsAt = gluedAfter ? bar.endsAt : { date, minute: block.span.endMinute };
  return {
    days: [date],
    span: { startsAt, endsAt, ...byClockOf(bar) },
    minutes: gluedBefore || gluedAfter ? bar.estimateMinutes : block.minutes,
    endAt: gluedAfter ? null : 1,
  };
};

/**
 * A work bar's part on the day as the gesture layer sees it (ADR-0003): start + estimate (D-01).
 * A gesture takes the run of this day (planner-tracker D-11), the booking's other days staying where
 * they are. Ended bars drag too (owner ruling 2026-11-29).
 */
const workTarget = (block: DayBlock, row: BlockRow, date: string): GestureTarget | null => {
  if (block.source.kind !== 'work') return null;
  const { bar } = block.source;
  const run = blockRun(block, date);
  return {
    allocationId: bar.id,
    version: bar.version,
    leave: false,
    origin: { startsAt: bar.startsAt, endsAt: bar.endsAt, ...byClockOf(bar) },
    estimateMinutes: bar.estimateMinutes,
    projectName: bar.project.name,
    personName: row.employee.fullName,
    endInWindow: lastWorkDay(bar) <= date,
    employeeId: row.employee.id,
    projectId: bar.project.id,
    ...(run ? { runs: [run] } : {}),
  };
};

/** A person's bar geometry on the timeline: work by 15 minutes, leave by whole days. */
export type BarScales = { readonly work: TimeScale; readonly leave: TimeScale };

/**
 * A leave block as the gesture layer sees it: whole days (D-11), dragged past the day's edge a
 * working day at a time (owner ruling 2026-12-03 on open question 5). Its end has a handle when it
 * ends this day.
 */
const leaveBlockTarget = (block: DayBlock, row: BlockRow, date: string): GestureTarget | null =>
  block.source.kind === 'leave' ? leaveTarget(block.source.leave, row, date) : null;

/** A span kept on the axis. */
const clip = (span: DayBlock['span'], axis: TimelineAxis) => ({
  startMinute: Math.max(axis.startMinute, span.startMinute),
  endMinute: Math.min(axis.endMinute, span.endMinute),
});

/**
 * One allocation's part on the timeline at its time (AC-21; schedule-effort-allocations D-15): a
 * work bar in its project's row, labelled with its title or project and its hours that day, or the
 * dashed leave block filling the working hours, «Away» or its type (AC-22, AC-29). The part of an
 * allocation that runs on other days carries the «continues» mark on that side. Work on a leave
 * day carries the overbooked mark (AC-22); the part outside the working hours is dotted and marked,
 * with no warning (AC-26). With the board's editing context (editors on the team timeline) it opens
 * the allocation's details with «Edit», «Remove» and «History», and a work bar plugs into the
 * shared gesture layer at 15 minutes (AC-09, AC-10), leave by whole days past the day's edge;
 * otherwise it opens its details read only. Narrow blocks drop their
 * hours, then truncate the name; the full text is in the accessible name.
 */
export function TimelineBlockView({
  block,
  row,
  date,
  axis,
  lane,
  overlaps,
  scales,
}: {
  block: DayBlock;
  row: BlockRow;
  date: string;
  axis: TimelineAxis;
  lane: number;
  /** The person's overlaps that day, for the «booked twice» mark. */
  overlaps: ReadonlyArray<TimeOverlap>;
  /** The person's bar geometry; the grid's scale without it. */
  scales?: BarScales | undefined;
}) {
  const editing = useAllocationEditing();
  const name = blockName(block);
  const time = timeSpanText(block.span);
  const hours = `${blockHours(block.minutes)}h`;
  const overbooked = row.day.away && !block.away;
  const outside = outsideParts(block, row.workingHours);
  const mine = block.away
    ? []
    : overlaps.filter((o) => o.allocations.some((a) => a.allocationId === block.allocationId));
  const { source } = block;
  // Booked by the clock (overtime D-01): the mark tells why it sits outside the window.
  const byClock = source.kind === 'work' && source.bar.byClock === true;
  const firstDay = source.kind === 'work' ? source.bar.startsAt.date : source.leave.startsOn;
  const lastDay = source.kind === 'work' ? lastWorkDay(source.bar) : source.leave.endsOn;
  // Anchor marks (planner-tracker D-04, D-05) sit on the bar's first day: its left edge is there.
  const startDay = source.kind === 'work' && source.bar.startsAt.date === date;
  const anchor = source.kind === 'work' ? anchorOf(source.bar) : null;
  // The words in the order the bar shows them (WCAG 2.5.3): «+15m» sits between name and hours.
  const label = [
    name,
    source.kind === 'work' && startDay ? pushedLabel(source.bar) || null : null,
    hours,
    time,
    ...(source.kind === 'work' && startDay ? anchorDescription(source.bar) : []),
    block.continuesBefore ? `continues from ${dayName(firstDay)}` : null,
    block.continuesAfter ? `continues to ${dayName(lastDay)}` : null,
    overbooked ? 'overtime' : null,
    byClock ? 'booked by the clock' : null,
    outside.length > 0 ? 'outside working hours' : null,
    mine.length > 0 ? 'booked twice' : null,
  ]
    .filter(Boolean)
    .join(', ');

  const face = (
    <span
      className={cn(
        'relative flex h-9 w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-sm px-1.5 text-xs font-medium',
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
      {block.continuesBefore ? (
        <span data-mark="continues" className="relative inline-flex shrink-0">
          <ChevronsLeftIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Continues</span>
        </span>
      ) : null}
      {overbooked ? (
        <span data-mark="overbooked" className="relative inline-flex shrink-0">
          <TriangleAlertIcon aria-hidden="true" className="size-3.5 text-overload" />
          <span className="sr-only">Overtime</span>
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
      {source.kind === 'work' && startDay ? (
        <PushedLabel bar={source.bar} className="@max-[5rem]:hidden" />
      ) : null}{' '}
      <span data-block-hours className="num relative shrink-0 @max-[5rem]:hidden">
        {hours}
      </span>
      {source.kind === 'work' && source.bar.timerStartedAt ? (
        <span data-mark="timer" className="relative inline-flex shrink-0">
          <TimerIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Timer running</span>
        </span>
      ) : null}
      {byClock ? (
        <span data-mark="by-clock" className="relative inline-flex shrink-0">
          <ClockIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">By the clock</span>
        </span>
      ) : null}
      {outside.length > 0 ? (
        <span data-mark="outside-working-hours" className="relative inline-flex shrink-0">
          <ClockFadingIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Outside working hours</span>
        </span>
      ) : null}
      {block.continuesAfter ? (
        <span data-mark="continues" className="relative ml-auto inline-flex shrink-0">
          <ChevronsRightIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Continues</span>
        </span>
      ) : null}
    </span>
  );

  return (
    <>
      {anchor &&
      anchor.date === date &&
      anchor.minute >= axis.startMinute &&
      anchor.minute <= axis.endMinute ? (
        <span
          aria-hidden="true"
          data-anchor=""
          className="pointer-events-none absolute w-px bg-foreground/60"
          style={{
            left: placeIn({ startMinute: anchor.minute, endMinute: anchor.minute }, axis).left,
            top: LANE_GAP + lane * (LANE + LANE_GAP) + FACE_INSET,
            height: FACE,
            zIndex: 2 + lane,
          }}
        />
      ) : null}
      <div
        data-block={block.away ? 'away' : 'work'}
        className="absolute"
        style={{
          ...placeIn(clip(block.span, axis), axis),
          top: LANE_GAP + lane * (LANE + LANE_GAP),
          height: LANE,
          zIndex: 2 + lane,
        }}
      >
        {editing ? (
          <EditableBlock
            block={block}
            row={row}
            date={date}
            label={label}
            target={
              editing.canEdit
                ? block.away
                  ? leaveBlockTarget(block, row, date)
                  : workTarget(block, row, date)
                : null
            }
            scale={block.away ? scales?.leave : scales?.work}
            face={face}
          />
        ) : (
          <Popover>
            <PopoverTrigger
              aria-label={`${label}. Open details`}
              title={label}
              // A size container: a short block drops its hours before it cuts the name short.
              className="@container flex size-full min-w-0 cursor-pointer items-center rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
            >
              {face}
            </PopoverTrigger>
            <ReadOnlyDetails
              block={block}
              row={row}
              date={date}
              name={name}
              time={time}
              hours={hours}
              overbooked={overbooked}
              outside={outside.length > 0}
              overlaps={mine}
            />
            {source.kind === 'work' && startDay && source.bar.follows === true ? (
              <FollowsMark />
            ) : null}
          </Popover>
        )}
      </div>
    </>
  );
}

/**
 * On the team timeline (the board's editing context): the allocation's details as the board shows
 * them (title, start, end, estimate); for editors a work bar drags by 15 minutes through the
 * shared layer, a short press opening the details.
 */
function EditableBlock({
  block,
  row,
  date,
  label,
  target,
  scale,
  face,
}: {
  block: DayBlock;
  row: BlockRow;
  date: string;
  label: string;
  target: GestureTarget | null;
  scale: TimeScale | undefined;
  face: React.ReactNode;
}) {
  const allocation =
    block.source.kind === 'work'
      ? barAllocation(block.source.bar)
      : leaveAllocation(block.source.leave);
  const popover = (keys: GestureKeyProps) => (
    <WithFollowsMark
      bar={block.source.kind === 'work' ? block.source.bar : {}}
      show={block.source.kind === 'work' && block.source.bar.startsAt.date === date}
    >
      <AllocationPopover
        allocation={allocation}
        employeeId={row.employee.id}
        employeeName={row.employee.fullName}
        employmentEnd={row.employmentEnd}
        week={mondayOf(date)}
        cell={undefined}
        label={`${label}. Open details`}
        triggerClassName="@container flex h-12 w-full items-center"
        triggerProps={keys}
        windowOn={(day) => (day === date ? row.workingHours : undefined)}
      >
        <span title={label} className="block w-full">
          {face}
        </span>
      </AllocationPopover>
    </WithFollowsMark>
  );
  return target ? (
    <GestureBar target={target} scale={scale} faceInset={FACE_INSET}>
      {popover}
    </GestureBar>
  ) : (
    popover({})
  );
}

/** The read-only details: the own timeline and tests that render the grid alone. */
function ReadOnlyDetails({
  block,
  row,
  date,
  name,
  time,
  hours,
  overbooked,
  outside,
  overlaps,
}: {
  block: DayBlock;
  row: BlockRow;
  date: string;
  name: string;
  time: string;
  hours: string;
  overbooked: boolean;
  outside: boolean;
  overlaps: ReadonlyArray<TimeOverlap>;
}) {
  const person = firstName(row.employee.fullName);
  return (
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
          {person} is away this day: this work is overtime.
        </Note>
      ) : null}
      {overlaps.map((overlap) => {
        const other = overlap.allocations.find((a) => a.allocationId !== block.allocationId);
        return (
          <Note key={`${overlap.startMinute}-${other?.allocationId}`} icon={<Layers2Icon />}>
            Booked twice{' '}
            {timeSpanText({ startMinute: overlap.startMinute, endMinute: overlap.endMinute })}, with{' '}
            {other?.project.name}.
          </Note>
        );
      })}
      {outside ? (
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
