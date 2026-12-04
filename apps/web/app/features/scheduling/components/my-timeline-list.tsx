import type {
  AllocationBar,
  BarPiece,
  LeaveBar,
  MyTimelineByPerson,
  ProjectRef,
  TimelinePersonRow,
  TimeSpan,
} from '@arv/contracts/scheduling';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { dayCellView, halfHours } from '../day-view';
import { timelineDayName, timeSpanText } from '../timeline';
import { StateIcon } from './board-cell';
import { leaveName, phoneNote, projectDay } from './my-schedule';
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

/** Whether `span` reaches outside the working hours; on a day with none, any work does (AC-26). */
const outsideHours = (span: TimeSpan, row: TimelinePersonRow) =>
  row.workingHours === null
    ? !row.incomplete
    : span.startMinute < row.workingHours.startMinute ||
      span.endMinute > row.workingHours.endMinute;

/** What a piece of work carries beyond its name: work on leave, outside the hours. */
function pieceMarks(piece: BarPiece, row: TimelinePersonRow): ReadonlyArray<TimelineMark> {
  const marks: TimelineMark[] = [];
  if (row.day.away) marks.push('overbooked');
  if (outsideHours(piece, row)) marks.push('outside-working-hours');
  return marks;
}

function WorkItem({
  bar,
  piece,
  row,
}: {
  bar: AllocationBar;
  piece: BarPiece;
  row: TimelinePersonRow;
}) {
  const name = bar.title ?? bar.project.name;
  const hours = `${halfHours(piece.endMinute - piece.startMinute)}h`;
  const marks = pieceMarks(piece, row);
  const time = timeSpanText(piece);
  const label = [name, hours, ...marks.map((m) => TIMELINE_MARK_LABEL[m].toLowerCase())].join(', ');
  return (
    <li
      data-block="work"
      aria-label={`${time}: ${label}`}
      className="project-block flex flex-col gap-1 rounded-sm p-2 text-[13px] leading-5"
      style={projectColorStyle(bar.project.id)}
    >
      <div className="flex items-center gap-2">
        <span className="num shrink-0 text-xs">{time}</span>
        <span className="min-w-0 truncate font-medium">{name}</span>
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

function LeaveItem({ leave, span }: { leave: LeaveBar; span: TimeSpan | null }) {
  const time = span ? timeSpanText(span) : 'All day';
  const name = leaveName(leave);
  return (
    <li
      data-block="away"
      aria-label={`${time}: ${name}`}
      className="flex items-center gap-2 rounded-sm border border-l-3 border-dashed border-ring bg-muted p-2 text-[13px] leading-5"
    >
      <span className="num shrink-0 text-xs">{time}</span>
      <span className="flex min-w-0 items-center gap-1 font-medium">
        <Mark mark="away" />
        {leave.project ? <span className="truncate">· {leave.project.name}</span> : null}
      </span>
    </li>
  );
}

/** A row of the day (D-15): a project, or leave, and what it holds that day. */
function RowGroup({
  name,
  project,
  total,
  children,
}: {
  name: string;
  project: ProjectRef | null;
  total: string | null;
  children: React.ReactNode;
}) {
  return (
    <li aria-label={name} className="flex flex-col gap-1">
      <div className="flex items-center gap-2 px-1 text-[13px] leading-5 font-medium">
        {project ? (
          <span
            aria-hidden="true"
            className="project-block size-3 shrink-0 rounded-[2px]"
            style={projectColorStyle(project.id)}
          />
        ) : (
          <span
            aria-hidden="true"
            className="size-3 shrink-0 rounded-[2px] border border-l-3 border-dashed border-ring bg-muted/50"
          />
        )}
        <span className="min-w-0 truncate">{name}</span>
        {total ? <span className="num ml-auto">{total}</span> : null}
      </div>
      <ol aria-label={`${name}, by time of day`} className="flex flex-col gap-1">
        {children}
      </ol>
    </li>
  );
}

/**
 * Phone (390 px): the own day as a vertical list (schedule-daily-view AC-30, PRD §6 Device
 * support), kept in the project rows of the other views (D-15, AC-15): one group per project with
 * its work that day by time, each piece with its title (AC-16) and hours, then the own leave by its
 * type, then the free time. The day's figure and the working hours (or why there are none) head
 * it; work on a leave day carries the overbooked mark and the part outside working hours its mark.
 * Read only: nothing to press.
 */
export function MyTimelineList({ data }: { data: MyTimelineByPerson }) {
  const { row, date } = data;
  const day = dayCellView(row.day);
  const dayLabel = timelineDayName(date);
  const projects = row.projects
    .map((project) => ({ project: project.project, items: projectDay(project, date) }))
    .filter((g) => g.items.length > 0);
  const leave = row.day.away ? row.leave.filter((l) => l.startsOn <= date && date <= l.endsOn) : [];
  const dayMark: TimelineMark | null =
    row.workingHours !== null
      ? null
      : row.day.state === 'incomplete-record'
        ? 'incomplete-record'
        : 'non-working';
  const empty = projects.length === 0 && leave.length === 0;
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
          <span className="num font-semibold">{dayLabel}</span>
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
      {empty ? (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          No allocations on this day.
        </p>
      ) : (
        <ol aria-label={`${dayLabel}, by project`} className="flex flex-col gap-3">
          {projects.map(({ project, items }) => (
            <RowGroup
              key={project.id}
              name={project.name}
              project={project}
              total={`${halfHours(items.reduce((sum, { piece }) => sum + piece.endMinute - piece.startMinute, 0))}h`}
            >
              {items.map(({ bar, piece }) => (
                <WorkItem
                  key={`${bar.id}-${piece.startMinute}`}
                  bar={bar}
                  piece={piece}
                  row={row}
                />
              ))}
            </RowGroup>
          ))}
          {leave.length > 0 ? (
            <RowGroup name="Leave" project={null} total={null}>
              {leave.map((l) => (
                <LeaveItem key={l.id} leave={l} span={row.workingHours} />
              ))}
            </RowGroup>
          ) : null}
        </ol>
      )}
      {row.freeTime.length > 0 ? (
        <ul aria-label="Free time" className="flex flex-col gap-1">
          {row.freeTime.map((span) => {
            const time = timeSpanText(span);
            return (
              <li
                key={span.startMinute}
                aria-label={`${time}: Free`}
                className="flex items-center gap-2 rounded-sm border border-dashed border-border p-2 text-[13px] leading-5 text-muted-foreground"
              >
                <span className="num shrink-0 text-xs">{time}</span>
                <Mark mark="free" />
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">{phoneNote(data.canEdit)}</p>
    </section>
  );
}
