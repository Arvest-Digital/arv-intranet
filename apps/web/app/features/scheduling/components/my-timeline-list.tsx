import type { MyTimeline, TimelineBlock, TimelineRow } from '@arv/contracts/scheduling';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { dayCellView, halfHours } from '../day-view';
import {
  type MyTimelineItem,
  myTimelineItems,
  outsideParts,
  timelineDayName,
  timeSpanText,
} from '../timeline';
import { StateIcon } from './board-cell';
import { READ_ONLY_NOTE } from './my-schedule';
import { blockName } from './timeline-block';
import { MarkIcon, TIMELINE_MARK_LABEL, type TimelineMark } from './timeline-grid';

/** A mark with its icon and its words, never colour alone (sad §8). */
function Mark({ mark, children }: { mark: TimelineMark; children?: React.ReactNode }) {
  return (
    <span data-mark={mark} className="inline-flex items-center gap-1 whitespace-nowrap">
      <MarkIcon mark={mark} className="size-3.5" />
      {TIMELINE_MARK_LABEL[mark]}
      {children}
    </span>
  );
}

/** What a block carries beyond its name: work on leave, outside the hours, a time overlap. */
function blockMarks(block: TimelineBlock, row: TimelineRow): ReadonlyArray<TimelineMark> {
  const marks: TimelineMark[] = [];
  if (row.day.away && !block.away) marks.push('overbooked');
  if (outsideParts(block, row.workingHours).length > 0) marks.push('outside-working-hours');
  if (
    !block.away &&
    row.overlaps.some((o) => o.allocations.some((a) => a.allocationId === block.allocationId))
  ) {
    marks.push('booked-twice');
  }
  return marks;
}

function BlockItem({ block, row }: { block: TimelineBlock; row: TimelineRow }) {
  const name = blockName(block);
  const hours = `${halfHours(block.minutes)}h`;
  const marks = blockMarks(block, row);
  const time = timeSpanText(block.span);
  const label = [name, hours, ...marks.map((m) => TIMELINE_MARK_LABEL[m].toLowerCase())].join(', ');
  const leave = block.away || !block.project;
  return (
    <li
      data-block={block.away ? 'away' : 'work'}
      aria-label={`${time}: ${label}`}
      className={cn(
        'flex flex-col gap-1 rounded-sm p-2 text-[13px] leading-5',
        leave ? 'border border-l-3 border-dashed border-ring bg-muted' : 'project-block',
      )}
      style={leave ? undefined : projectColorStyle(block.project?.id ?? '')}
    >
      <div className="flex items-center gap-2">
        <span className="num shrink-0 text-xs">{time}</span>
        {block.away ? (
          <span className="flex min-w-0 items-center gap-1 font-medium">
            <Mark mark="away" />
            {block.project ? <span className="truncate">· {block.project.name}</span> : null}
          </span>
        ) : (
          <span className="min-w-0 truncate font-medium">{name}</span>
        )}
        <span className="num ml-auto shrink-0 font-medium">{hours}</span>
      </div>
      {marks.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-foreground">
          {marks.map((mark) => (
            <Mark key={mark} mark={mark} />
          ))}
        </div>
      ) : null}
    </li>
  );
}

const itemKey = (item: MyTimelineItem) =>
  item.kind === 'block'
    ? item.block.allocationId
    : item.kind === 'overlap'
      ? `overlap-${item.span.startMinute}-${item.overlap.allocations.map((a) => a.allocationId).join('-')}`
      : `free-${item.span.startMinute}`;

function Item({ item, row }: { item: MyTimelineItem; row: TimelineRow }) {
  const time = timeSpanText(item.span);
  if (item.kind === 'block') return <BlockItem block={item.block} row={row} />;
  if (item.kind === 'overlap') {
    const [a, b] = item.overlap.allocations;
    const both = `${a.project.name} and ${b.project.name}`;
    return (
      <li
        aria-label={`${time}: Booked twice, ${both}`}
        className="flex flex-col gap-0.5 rounded-sm border border-foreground/40 bg-[repeating-linear-gradient(135deg,var(--border)_0_1px,transparent_1px_6px)] p-2 text-[13px] leading-5"
      >
        <div className="flex items-center gap-2 font-medium">
          <span className="num shrink-0 text-xs font-normal">{time}</span>
          <Mark mark="booked-twice" />
        </div>
        <span className="text-xs">{both}</span>
      </li>
    );
  }
  return (
    <li
      aria-label={`${time}: Free`}
      className="flex items-center gap-2 rounded-sm border border-dashed border-border p-2 text-[13px] leading-5 text-muted-foreground"
    >
      <span className="num shrink-0 text-xs">{time}</span>
      <Mark mark="free" />
    </li>
  );
}

/**
 * Phone (390 px): the own day as a vertical list of time blocks (schedule-daily-view AC-30, PRD §6
 * Device support), top to bottom by time. The day's figure and the working hours (or why there are
 * none) head it; each allocation shows its time, project and hours, the own leave its type, work on
 * a leave day the overbooked mark, a time overlap «Booked twice» with both projects, and the part
 * outside working hours its mark. Read only: nothing to press.
 */
export function MyTimelineList({ data }: { data: MyTimeline }) {
  const { row, date } = data;
  const day = dayCellView(row.day);
  const items = myTimelineItems(row);
  const dayMark: TimelineMark | null =
    row.workingHours !== null
      ? null
      : row.day.state === 'incomplete-record'
        ? 'incomplete-record'
        : 'non-working';
  return (
    <section aria-label="My day" className="flex flex-col gap-2">
      <div
        data-state={day.kind}
        className={cn(
          'flex flex-col gap-1 rounded-lg border border-border bg-background p-3 text-[13px] leading-5',
          day.kind === 'overbooked' && 'bg-overload/[0.05]',
        )}
      >
        <div className="flex items-center gap-2">
          <span className="num font-semibold">{timelineDayName(date)}</span>
          <span className="num ml-auto text-base font-semibold">{day.figure}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <StateIcon kind={day.kind} className="size-4" />
            {day.label}
          </span>
          {day.note ? <span className="num text-xs font-medium">{day.note}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {row.workingHours ? (
            <Mark mark="working-hours">
              <span className="num">{timeSpanText(row.workingHours)}</span>
            </Mark>
          ) : dayMark ? (
            <Mark mark={dayMark} />
          ) : null}
        </div>
      </div>
      {row.blocks.length === 0 ? (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          No allocations on this day.
        </p>
      ) : null}
      {items.length > 0 ? (
        <ol aria-label={`${timelineDayName(date)}, by time of day`} className="flex flex-col gap-2">
          {items.map((item) => (
            <Item key={itemKey(item)} item={item} row={row} />
          ))}
        </ol>
      ) : null}
      <p className="text-xs text-muted-foreground">{READ_ONLY_NOTE}</p>
    </section>
  );
}
