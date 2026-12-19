import type {
  AllocationBar,
  TimelineByPerson,
  TimelinePersonRow,
  TimeSpan,
} from '@arv/contracts/scheduling';
import {
  BanIcon,
  ChevronsDownUpIcon,
  ChevronsRightIcon,
  ChevronsUpDownIcon,
  CircleIcon,
  CircleQuestionMarkIcon,
  ClockFadingIcon,
  ClockIcon,
  Layers2Icon,
  type LucideIcon,
  PlaneIcon,
  PlusIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { Button } from '~/shared/ui/button';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import { groupByProject, type Membership, type ProjectGroup, type ProjectGroupRow } from '../board';
import { dayRail } from '../day-rail';
import { dayCellView, halfHours } from '../day-view';
import {
  AXIS_OPEN_AT,
  blockLanes,
  clickRange,
  clockOf,
  type DayBlock,
  joinSpans,
  placeIn,
  selectionRange,
  spanOnDay,
  TIMELINE_AXIS,
  type TimelineAxis,
  type TimelineDay,
  type TimeSelection,
  timelineDay,
  timelineDayName,
  timelineLeaveScale,
  timelineScale,
  timeSpanText,
} from '../timeline';
import { ProjectGroupName } from './board-by-project';
import {
  groupNameClass,
  nameCellClass,
  type PersonFold,
  PersonName,
  personGroupClass,
  rowClass,
  SubRowLabel,
  weekCellClass,
} from './board-grid';
import { DayRailFigure, DayRailMarks, RailColourSwitch } from './day-rail';
import { useIsPhone } from './day-selection';
import { GestureScope } from './gesture-island';
import { FactStrip, NowLine, useNow } from './now';
import { StepOutlines } from './step-outlines';
import {
  type BarScales,
  FACE,
  FACE_INSET,
  LANE,
  LANE_GAP,
  TimelineBlockView,
} from './timeline-block';

/** What the timeline marks, each with a text label and an icon, never colour alone (sad §8). */
export type TimelineMark =
  | 'working-hours'
  | 'free'
  | 'away'
  | 'non-working'
  | 'incomplete-record'
  | 'overbooked'
  | 'booked-twice'
  | 'outside-working-hours'
  | 'continues';

export const TIMELINE_MARK_LABEL: Record<TimelineMark, string> = {
  'working-hours': 'Working hours',
  free: 'Free',
  away: 'Away',
  'non-working': 'Non-working all day',
  'incomplete-record': 'Capacity unknown',
  overbooked: 'Overtime',
  'booked-twice': 'Booked twice',
  'outside-working-hours': 'Outside working hours',
  continues: 'Continues',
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
  continues: ChevronsRightIcon,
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
 * The narrowest an hour gets, in px: 80, so 15-minute steps are 20px and half hours 40px, on the
 * 4px grid, and a day of many short bookings still reads by the minute (owner, 2026-12-18). The
 * axis takes whatever width is left beside the name column; the whole day at this width needs
 * 1920px of axis, so below that the table scrolls sideways (opened at 08:00).
 */
const MIN_HOUR_WIDTH = 80;

const placeOf = (span: TimeSpan, axis: TimelineAxis) => placeIn(span, axis);

/**
 * Hour lines across a track. On the axis, ticks too: the half hour 10px, each quarter 5px, from the
 * bottom edge (owner, 2026-12-18).
 */
const gridLines = (axis: TimelineAxis, ticks: boolean): React.CSSProperties => {
  const hourCount = (axis.endMinute - axis.startMinute) / 60;
  const hour = `linear-gradient(to right, var(--border) 1px, transparent 1px)`;
  const half = `linear-gradient(to right, var(--border) 1px, transparent 1px)`;
  const quarter = `linear-gradient(to right, color-mix(in oklch, var(--border) 60%, transparent) 1px, transparent 1px)`;
  return ticks
    ? {
        backgroundImage: `${hour}, ${half}, ${quarter}`,
        backgroundSize: `${100 / hourCount}% 100%, ${100 / (hourCount * 2)}% 10px, ${100 / (hourCount * 4)}% 5px`,
        backgroundPosition: 'left top, left bottom, left bottom',
        backgroundRepeat: 'repeat-x',
      }
    : { backgroundImage: hour, backgroundSize: `${100 / hourCount}% 100%` };
};

/** Where 08:00 sits along the axis, as a share of its width. */
const openShare = (axis: TimelineAxis) =>
  (AXIS_OPEN_AT - axis.startMinute) / (axis.endMinute - axis.startMinute);

/**
 * Opens the timeline's scroller (the table's parent) at 08:00, so 08:00 sits at the left edge of
 * the track, just right of the sticky name column (AC-21 as amended, S-3). The name column scrolls
 * with the table's content but stays stuck at the left, so the axis' x = width × share is the
 * scroll offset.
 *
 * Two halves, so the first paint already shows 08:00 (no jump from 00:00 after hydration):
 * - On a server-rendered page, `OpenAtWorkingDayScript`, an inline script right after the table,
 *   scrolls while the HTML is parsed, before the browser paints and before hydration.
 * - On a client render (navigating to the timeline from another page), React does not run inline
 *   scripts; this layout effect scrolls on mount, before the browser paints.
 * The effect leaves a scroller that is already scrolled alone (the script did it, or the reader
 * moved it before hydration). Later updates (another day, a save) keep the same table, so the
 * reader's scroll stays.
 */
function useOpenAtWorkingDay(table: React.RefObject<HTMLTableElement | null>, axis: TimelineAxis) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: on the first render only, by design
  useLayoutEffect(() => {
    const scroller = table.current?.parentElement;
    const track = table.current?.querySelector<HTMLElement>('thead th[data-axis]');
    if (!scroller || !track || scroller.scrollLeft !== 0) return;
    scroller.scrollLeft = track.getBoundingClientRect().width * openShare(axis);
  }, []);
}

/**
 * The server-rendered half of `useOpenAtWorkingDay`: scrolls the table's parent to 08:00 as soon
 * as the parser reaches it. Static apart from the share, a number of our own.
 */
function OpenAtWorkingDayScript({ axis }: { axis: TimelineAxis }) {
  const script = `(function(s){var t=s&&s.previousElementSibling,p=s&&s.parentElement,a=t&&t.querySelector('thead th[data-axis]');if(p&&a)p.scrollLeft=a.getBoundingClientRect().width*${openShare(axis)}})(document.currentScript)`;
  // biome-ignore lint/security/noDangerouslySetInnerHtml: static script, must run before first paint
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}

/**
 * The time cursor (owner, 2026-12-18): a line down the whole table at the pointer, as on a chart,
 * and its time on the axis. It moves with the mouse without a render: the table carries the place
 * in `--cursor-x` and shows the line while it has `data-cursor`; every track and the axis draw it
 * from those. Not for touch, and not over the sticky name column.
 */
function useTimeCursor(
  table: React.RefObject<HTMLTableElement | null>,
  label: React.RefObject<HTMLSpanElement | null>,
  axis: TimelineAxis,
) {
  const hide = () => table.current?.removeAttribute('data-cursor');
  const onPointerMove = (event: React.PointerEvent<HTMLTableElement>) => {
    const el = table.current;
    if (!el || event.pointerType === 'touch') return;
    const track = el.querySelector('thead th[data-axis]')?.getBoundingClientRect();
    const names = el.querySelector('thead th')?.getBoundingClientRect();
    if (!track || track.width <= 0) return hide();
    const share = (event.clientX - track.left) / track.width;
    if (share < 0 || share > 1 || (names && names.width > 0 && event.clientX < names.right)) {
      return hide();
    }
    el.style.setProperty('--cursor-x', `${share * 100}%`);
    el.setAttribute('data-cursor', '');
    const minute = Math.round(axis.startMinute + share * (axis.endMinute - axis.startMinute));
    if (label.current) label.current.textContent = clockOf(minute);
  };
  return { onPointerMove, onPointerLeave: hide };
}

/** The cursor's line in a track or on the axis: shown while the table has `data-cursor`. */
function CursorLine() {
  return (
    <span
      aria-hidden="true"
      data-cursor-line
      className="pointer-events-none absolute top-0 -bottom-px z-[7] hidden w-0 border-l border-dashed border-foreground/50 group-data-[cursor]/timeline:block"
      style={{ left: 'var(--cursor-x)' }}
    />
  );
}

/**
 * The sticky name column's shadow on its right edge (owner, 2026-12-18): only while the axis is
 * scrolled under it, so it reads as a layer above the rows, not as a border. A fading strip past
 * each cell's border, not a box shadow: strips of stacked cells meet without the blur of one
 * cell's shadow spilling over the next (the «waves»), down the 1px border under each row too.
 */
const nameShadow = cn(
  "after:pointer-events-none after:absolute after:top-0 after:-bottom-px after:left-[calc(100%+1px)] after:hidden after:w-2 after:bg-linear-to-r after:from-(--sticky-shadow) after:to-transparent after:content-['']",
  'group-data-[scrolled]/timeline:after:block',
);

/** Marks the table `data-scrolled` while its scroller (the table's parent) is scrolled sideways. */
function useScrolledMark(table: React.RefObject<HTMLTableElement | null>) {
  useEffect(() => {
    const el = table.current;
    const scroller = el?.parentElement;
    if (!el || !scroller) return;
    const mark = () => el.toggleAttribute('data-scrolled', scroller.scrollLeft > 0);
    mark();
    scroller.addEventListener('scroll', mark, { passive: true });
    return () => scroller.removeEventListener('scroll', mark);
  }, [table]);
}

/** A track's height for `lanes` lanes of blocks. */
const laneHeight = (lanes: number) => LANE_GAP + Math.max(1, lanes) * (LANE + LANE_GAP);

/** The rows the grid's header folds at once, and which of them are folded (owner, 2026-12-18). */
function useFolds(foldable: ReadonlyArray<string>) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const anyOpen = foldable.some((id) => !folded.has(id));
  return {
    isOpen: (id: string) => !folded.has(id),
    toggle: (id: string) =>
      setFolded((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    all:
      foldable.length === 0
        ? null
        : {
            anyOpen,
            onToggle: () => setFolded(anyOpen ? new Set(foldable) : new Set()),
          },
  };
}

/** The table, the axis' measure and the gesture scale both groupings of the timeline share. */
function useTimelineTable(date: string, rows: ReadonlyArray<TimelinePersonRow>) {
  const axis = TIMELINE_AXIS;
  const table = useRef<HTMLTableElement>(null);
  useOpenAtWorkingDay(table, axis);
  useScrolledMark(table);
  const track = useCallback(() => {
    const rect = table.current?.querySelector('thead th[data-axis]')?.getBoundingClientRect();
    return rect ? { left: rect.left, width: rect.width } : null;
  }, []);
  const scale = useMemo(() => timelineScale({ date, axis, track }), [date, track]);
  // Each person's bars: drawn against their own working hours (open questions 4 and 5).
  const scalesOf = useMemo(() => {
    const byPerson = new Map<string, BarScales>();
    for (const row of rows) {
      const hours = row.workingHours;
      byPerson.set(row.employee.id, {
        work: timelineScale({ date, axis, track, hours }),
        leave: timelineLeaveScale({ date, axis, track, hours }),
      });
    }
    return byPerson;
  }, [rows, date, track]);
  return { axis, table, scale, scalesOf };
}

/**
 * The timeline's frame: a sticky name column headed `title` and its count, with «Collapse all /
 * Expand all» (owner, 2026-12-18), and the axis of the whole day with the time cursor; the body
 * rows in the shared gesture layer.
 */
function TimelineTable({
  table,
  axis,
  scale,
  label,
  title,
  count,
  foldAll,
  children,
}: {
  table: React.RefObject<HTMLTableElement | null>;
  axis: TimelineAxis;
  scale: ReturnType<typeof timelineScale>;
  label: string;
  title: string;
  count: number;
  foldAll: { readonly anyOpen: boolean; readonly onToggle: () => void } | null;
  children: React.ReactNode;
}) {
  const trackWidth = ((axis.endMinute - axis.startMinute) / 60) * MIN_HOUR_WIDTH;
  const range = `${clockOf(axis.startMinute)}–${clockOf(axis.endMinute)}`;
  const cursorLabel = useRef<HTMLSpanElement>(null);
  const cursor = useTimeCursor(table, cursorLabel, axis);
  return (
    <>
      <table
        ref={table}
        aria-label={label}
        className="group/timeline w-full table-fixed border-separate border-spacing-0 text-sm"
        style={{ minWidth: `calc(var(--namew) + ${trackWidth}px)` }}
        {...cursor}
      >
        <colgroup>
          <col style={{ width: 'var(--namew)' }} />
          <col />
        </colgroup>
        <TableHeader className="[&_tr]:border-b-0">
          <TableRow className={rowClass}>
            <TableHead
              className={cn(
                'sticky top-0 left-0 z-20 h-10 border-r border-b border-border bg-background px-3 text-xs font-normal text-muted-foreground',
                nameShadow,
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  {title}
                  <span className="num text-foreground">{count}</span>
                </span>
                {foldAll ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    data-fold-all
                    aria-label={foldAll.anyOpen ? 'Collapse all' : 'Expand all'}
                    title={foldAll.anyOpen ? 'Collapse all' : 'Expand all'}
                    onClick={foldAll.onToggle}
                  >
                    {foldAll.anyOpen ? (
                      <ChevronsDownUpIcon aria-hidden="true" />
                    ) : (
                      <ChevronsUpDownIcon aria-hidden="true" />
                    )}
                  </Button>
                ) : null}
              </span>
            </TableHead>
            <TableHead
              scope="col"
              data-axis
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
                <CursorLine />
                <span
                  ref={cursorLabel}
                  data-cursor-label
                  className="num pointer-events-none absolute -bottom-px z-[8] hidden -translate-x-1/2 rounded-sm bg-primary px-1.5 py-0.5 text-primary-foreground group-data-[cursor]/timeline:block"
                  style={{ left: 'var(--cursor-x)' }}
                />
              </div>
            </TableHead>
          </TableRow>
        </TableHeader>
        <GestureScope scale={scale}>{children}</GestureScope>
      </table>
      <OpenAtWorkingDayScript axis={axis} />
    </>
  );
}

/**
 * The one-day timeline (AC-21; schedule-effort-allocations D-15, AC-14): a sticky name column and a
 * time axis of the whole day, 00:00–24:00, its scroller opened at 08:00 (AC-21 as amended, S-3).
 * Per person: the summary row (working hours in the name column; the day rail with the work, free
 * time and the day's figure «75% 6/8» after the window), one row per project with its bars at their
 * times, then the leave row when the person has leave that day (S-4). For editors (the board's
 * editing context) the rows sit in the shared gesture layer at 15 minutes (ADR-0003): a press on a
 * bar drags it, or its right edge. With `onSelect`, a press and drag on empty space in a person's
 * project row, or in the empty «New allocation» row under them, selects a time range on the
 * 15-minute grid (AC-12); the summary row is status only (owner, 2026-12-18). Viewers and phones
 * get none. The own timeline (AC-30) draws its one row under its own `label`: read only, or with
 * `canEdit` in the own schedule's editing context and selection (own-schedule-editing AC-01).
 */
export function TimelineGrid({
  data,
  label,
  onSelect,
}: {
  data: TimelineByPerson;
  label?: string;
  /** A time range selected on empty space: «New allocation» with it (editors only). */
  onSelect?: (selection: TimeSelection) => void;
}) {
  const { date } = data;
  const days = useMemo(
    () => data.rows.map((row) => ({ row, day: timelineDay(row, date) })),
    [data.rows, date],
  );
  const { axis, table, scale, scalesOf } = useTimelineTable(date, data.rows);
  const phone = useIsPhone();
  const select = phone ? undefined : onSelect;
  // Who is folded: kept here so «Collapse all» folds every person at once; each name block still
  // folds its own person.
  const folds = useFolds(
    days
      .filter(({ day }) => personRowCount(day, select !== undefined) > 0)
      .map(({ row }) => row.employee.id),
  );
  return (
    <TimelineTable
      table={table}
      axis={axis}
      scale={scale}
      label={label ?? `Timeline for ${timelineDayName(date)}, one row per person`}
      title="People"
      count={data.rows.length}
      foldAll={folds.all}
    >
      {days.map(({ row, day }) => (
        <TimelinePerson
          key={row.employee.id}
          row={row}
          day={day}
          date={date}
          axis={axis}
          scales={scalesOf.get(row.employee.id)}
          onSelect={select}
          open={folds.isOpen(row.employee.id)}
          onToggle={() => folds.toggle(row.employee.id)}
        />
      ))}
    </TimelineTable>
  );
}

/**
 * The one-day timeline by project (owner, 2026-12-19): the same person rows regrouped as on the
 * days by project (schedule-effort-allocations D-12, T19). Each project's header row carries, on
 * the axis, when anyone works on it that day (its bookings joined) and its hours; a leave group's,
 * when anyone under it is away. Under it, one row per person with their bars on the project, the
 * name with the team and the day's working hours. No day rail and no day figure: a person's figures
 * are the timeline by people's. With `membership`, an open project also lists its members who are
 * rows of the view, on empty rows (own-schedule-editing T12, AC-15). Editors drag bars as on the
 * timeline by people, and select on a person's row to book on that project; leave rows take no
 * selection. No group at all shows `empty`.
 */
export function TimelineProjectGrid({
  data,
  onSelect,
  membership,
  empty = null,
}: {
  data: TimelineByPerson;
  onSelect?: (selection: TimeSelection) => void;
  membership?: Omit<Membership, 'from'>;
  empty?: React.ReactNode;
}) {
  const { date } = data;
  const groups = useMemo(
    () => groupByProject(data.rows, membership ? { ...membership, from: date } : undefined),
    [data.rows, membership, date],
  );
  const days = useMemo(
    () => new Map(data.rows.map((row) => [row, timelineDay(row, date)])),
    [data.rows, date],
  );
  const { axis, table, scale, scalesOf } = useTimelineTable(date, data.rows);
  const phone = useIsPhone();
  const select = phone ? undefined : onSelect;
  const folds = useFolds(groups.filter((g) => g.rows.length > 0).map((g) => g.key));
  if (groups.length === 0) return empty;
  return (
    <TimelineTable
      table={table}
      axis={axis}
      scale={scale}
      label={`Timeline for ${timelineDayName(date)} by project`}
      title="Projects"
      count={groups.length}
      foldAll={folds.all}
    >
      {groups.map((group) => (
        <TimelineProjectGroup
          key={group.key}
          group={group}
          days={days}
          date={date}
          axis={axis}
          scalesOf={scalesOf}
          onSelect={select}
          open={folds.isOpen(group.key)}
          onToggle={() => folds.toggle(group.key)}
        />
      ))}
    </TimelineTable>
  );
}

/** A group's blocks that day, per person: their work on the project, or their leave under it. */
function groupBlocks(
  group: ProjectGroup<TimelinePersonRow>,
  { leave }: Pick<ProjectGroupRow<TimelinePersonRow>, 'leave'>,
  day: TimelineDay,
): ReadonlyArray<DayBlock> {
  if (group.leave) {
    const ids = new Set(leave.map((l) => l.id));
    return day.leave.filter((b) => b.source.kind === 'leave' && ids.has(b.source.leave.id));
  }
  return day.projects.find((p) => p.project.id === group.key)?.blocks ?? [];
}

function TimelineProjectGroup({
  group,
  days,
  date,
  axis,
  scalesOf,
  onSelect,
  open,
  onToggle,
}: {
  group: ProjectGroup<TimelinePersonRow>;
  days: ReadonlyMap<TimelinePersonRow, TimelineDay>;
  date: string;
  axis: TimelineAxis;
  scalesOf: ReadonlyMap<string, BarScales>;
  onSelect: ((selection: TimeSelection) => void) | undefined;
  open: boolean;
  onToggle: () => void;
}) {
  const people = group.rows.flatMap((r) => {
    const day = days.get(r.row);
    return day ? [{ ...r, day, blocks: groupBlocks(group, r, day) }] : [];
  });
  const all = people.flatMap((p) => p.blocks);
  const spans = joinSpans(all.map((b) => b.span));
  const minutes = all.reduce((sum, b) => sum + b.minutes, 0);
  const away = people.filter((p) => p.blocks.length > 0).length;
  const figure = group.leave
    ? away > 0
      ? `${away} away`
      : null
    : minutes > 0
      ? `${halfHours(minutes)}h`
      : null;
  const last = spans.at(-1);
  // A project's bookings in its edge colour, as the day rail draws work by project.
  const workStyle = group.leave
    ? undefined
    : ({
        ...projectColorStyle(group.key),
        color: 'oklch(var(--project-edge-l) var(--project-edge-c) var(--project-hue, 250))',
      } as React.CSSProperties);
  return (
    <TableBody data-project={group.key} className="[&_tr:last-child]:border-b-0">
      <TableRow className={rowClass}>
        <TableHead
          scope="rowgroup"
          className={cn(groupNameClass, nameShadow, 'align-top font-normal')}
        >
          <ProjectGroupName group={group} open={open} onToggle={onToggle} />
        </TableHead>
        <TableCell
          aria-label={`${group.name}, ${timelineDayName(date)}: ${
            group.leave
              ? `${figure ?? 'nobody away'} (not counted as work hours)`
              : `${figure ?? '0h'} booked`
          }`}
          // At least a lane high; the track fills it whatever the name makes the row.
          className={cn(weekCellClass, 'relative isolate h-12 bg-muted/50 p-0 align-top')}
          style={gridLines(axis, false)}
        >
          <Track axis={axis} date={date} height="fill" select={null}>
            {spans.map((span) => (
              <span
                key={span.startMinute}
                aria-hidden="true"
                data-project-span
                title={timeSpanText(span)}
                className={cn(
                  'pointer-events-auto absolute top-[calc(50%-4px)] z-[2] h-2 rounded-[2px]',
                  group.leave ? 'time-off-hatch bg-muted' : 'bg-current',
                )}
                style={{ ...placeOf(span, axis), ...workStyle }}
              />
            ))}
          </Track>
          {figure && last ? (
            <div className="pointer-events-none absolute inset-0 z-[5] flex items-center pr-1">
              <span
                aria-hidden="true"
                className="min-w-0 shrink"
                style={{
                  flexBasis: `calc(${placeOf({ startMinute: last.endMinute, endMinute: last.endMinute }, axis).left} + 8px)`,
                }}
              />
              <span
                data-project-figure
                className="num sticky right-1 left-[calc(var(--namew)+4px)] flex h-6 w-max shrink-0 items-center rounded-sm bg-background px-2 text-xs whitespace-nowrap text-muted-foreground shadow-[0_0_0_2px_var(--background)] ring-1 ring-border ring-inset"
              >
                {figure}
              </span>
            </div>
          ) : null}
        </TableCell>
      </TableRow>
      {open
        ? people.map(({ row, day, blocks }) => {
            const selectHere =
              onSelect && !group.leave
                ? (range: TimeSpan) =>
                    onSelect({ employeeId: row.employee.id, projectId: group.key, date, ...range })
                : null;
            return (
              <BlockRow
                key={row.employee.id}
                label={`${group.name} · ${row.employee.fullName}`}
                header={
                  <PersonName
                    row={row}
                    board={{ to: date }}
                    showTeam
                    detail={<DayHoursMark row={row} />}
                  />
                }
                blocks={blocks}
                row={row}
                day={day}
                date={date}
                axis={axis}
                scales={scalesOf.get(row.employee.id)}
                select={selectHere}
                {...(group.leave
                  ? {}
                  : {
                      projectId: group.key,
                      facts: row.projects.find((p) => p.project.id === group.key)?.allocations,
                    })}
              />
            );
          })
        : null}
    </TableBody>
  );
}

/** The day's working hours under a name, or the day's state where there are none. */
function DayHoursMark({ row }: { row: TimelinePersonRow }) {
  if (row.workingHours) {
    return (
      <span
        data-mark="working-hours"
        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-foreground"
      >
        <MarkIcon mark="working-hours" className="size-3 text-muted-foreground" />
        <span className="sr-only">Working hours</span>
        <span className="num">{timeSpanText(row.workingHours)}</span>
      </span>
    );
  }
  const mark = dayMarkOf(row);
  return (
    <span data-mark={mark} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap">
      <MarkIcon mark={mark} className="size-3" />
      {TIMELINE_MARK_LABEL[mark]}
    </span>
  );
}

/**
 * A day without working hours: a holiday, a day off, after a hidden employment end (AC-22, AC-29),
 * or an incomplete record whose capacity is unknown.
 */
const dayMarkOf = (row: TimelinePersonRow): TimelineMark =>
  row.day.state === 'incomplete-record' ? 'incomplete-record' : 'non-working';

/**
 * A track across the axis. With `select`, a press on its empty space (not on a block) and a drag
 * selects a range on the 15-minute grid, shown while the pointer is down; on release a range of at
 * least 15 minutes is handed on. A press on a bar is the gesture layer's (AC-12 Notes).
 */
function Track({
  axis,
  date,
  height,
  select,
  busy = [],
  className,
  children,
}: {
  axis: TimelineAxis;
  /** The day shown: the «now» line is drawn on today (planner-tracker D-08). */
  date: string;
  /**
   * In px, or `fill`: the whole cell, however tall its name makes the row, so the «now» line and
   * the hour lines run unbroken to the next row (a project's header, two lines high).
   */
  height: number | 'fill';
  select: ((range: TimeSpan) => void) | null;
  /** The row's bookings: an hour cell any of them touches shows no hover (owner, 2026-12-18). */
  busy?: ReadonlyArray<TimeSpan>;
  className?: string;
  children: React.ReactNode;
}) {
  const press = useRef<{ readonly pointerId: number; readonly anchor: number } | null>(null);
  const [selected, setSelected] = useState<TimeSpan | null>(null);
  // The hour cell a click would take, under the pointer while nothing is pressed.
  const [hovered, setHovered] = useState<TimeSpan | null>(null);
  const now = useNow();
  const minuteAt = (el: Element, clientX: number) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const share = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return axis.startMinute + share * (axis.endMinute - axis.startMinute);
  };
  const end = () => {
    press.current = null;
    setSelected(null);
  };
  const handlers = select
    ? {
        onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
          if (press.current || event.button !== 0) return;
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          if (
            event.target instanceof Element &&
            event.target.closest('[data-block],button,a,[role="button"]')
          ) {
            return;
          }
          const minute = minuteAt(event.currentTarget, event.clientX);
          if (minute === null) return;
          event.preventDefault();
          press.current = { pointerId: event.pointerId, anchor: minute };
          try {
            event.currentTarget.setPointerCapture?.(event.pointerId);
          } catch {
            // The pointer may already be gone: the next move or release still ends the press.
          }
          setSelected(selectionRange(axis, minute, minute));
        },
        onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
          const p = press.current;
          if (!p) {
            const overBar =
              event.target instanceof Element &&
              event.target.closest('[data-block],button,a,[role="button"]');
            const minute = overBar ? null : minuteAt(event.currentTarget, event.clientX);
            const range = minute === null ? null : clickRange(axis, minute);
            const cell =
              range &&
              busy.some((b) => b.startMinute < range.endMinute && b.endMinute > range.startMinute)
                ? null
                : range;
            setHovered((h) =>
              h?.startMinute === cell?.startMinute && h?.endMinute === cell?.endMinute ? h : cell,
            );
            return;
          }
          if (event.pointerId !== p.pointerId) return;
          const minute = minuteAt(event.currentTarget, event.clientX) ?? p.anchor;
          setSelected(selectionRange(axis, p.anchor, minute));
        },
        onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
          const p = press.current;
          if (!p || event.pointerId !== p.pointerId) return;
          const minute = minuteAt(event.currentTarget, event.clientX) ?? p.anchor;
          const range = selectionRange(axis, p.anchor, minute);
          end();
          // A click without a drag takes the hour cell under it, as a day cell's click does.
          select(range.endMinute > range.startMinute ? range : clickRange(axis, p.anchor));
        },
        onPointerLeave: () => setHovered(null),
        onPointerCancel: end,
        onLostPointerCapture: () => {
          if (press.current) end();
        },
      }
    : {};
  return (
    <div
      data-track
      className={cn(
        height === 'fill' ? 'absolute inset-0' : 'relative',
        select && 'cursor-cell select-none',
        className,
      )}
      style={{ ...(height === 'fill' ? {} : { height }), ...gridLines(axis, false) }}
      {...handlers}
    >
      {hovered && !selected ? (
        <span
          aria-hidden="true"
          data-hover-cell
          // The size and corners of a booking's face, so the cell reads as the bar a click makes.
          className="pointer-events-none absolute z-[1] rounded-sm bg-ring/10"
          style={{ ...placeOf(hovered, axis), top: FACE_INSET, height: FACE }}
        >
          <PlusIcon className="absolute top-1/2 right-1.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        </span>
      ) : null}
      {children}
      <CursorLine />
      {now !== null && now.date === date ? (
        <NowLine
          left={placeOf({ startMinute: now.minute, endMinute: now.minute }, axis).left}
          // Over the 1px border under the row too, so the line runs unbroken down the table.
          className="-bottom-px"
        />
      ) : null}
      {selected && selected.endMinute > selected.startMinute ? (
        <span
          data-selection
          className="pointer-events-none absolute inset-y-0 z-[6] flex items-start overflow-hidden rounded-sm border border-ring bg-ring/15 px-1 text-xs"
          style={placeOf(selected, axis)}
        >
          <span className="num whitespace-nowrap">{timeSpanText(selected)}</span>
        </span>
      ) : null}
    </div>
  );
}

/**
 * One row under a person (D-15): its header and a track with its blocks, stacked in lanes where
 * they share time (old date-range rows).
 */
function BlockRow({
  label,
  header,
  blocks,
  row,
  day,
  date,
  axis,
  scales,
  select,
  projectId,
  facts,
}: {
  label: string;
  header: React.ReactNode;
  blocks: ReadonlyArray<DayBlock>;
  row: TimelinePersonRow;
  day: TimelineDay;
  date: string;
  axis: TimelineAxis;
  scales: BarScales | undefined;
  select: ((range: TimeSpan) => void) | null;
  /** A project row: the gesture step's outlines (AC-09) go over its first lane. */
  projectId?: string;
  /** A project row: its bars' logged time (D-09), a strip under the first lane's blocks. */
  facts?: ReadonlyArray<AllocationBar> | undefined;
}) {
  const lanes = blockLanes(blocks);
  const laneCount = Math.max(1, ...lanes.map((l) => l + 1));
  return (
    <TableRow data-row={label} className={rowClass}>
      <TableHead
        scope="row"
        aria-label={label}
        className={cn(nameCellClass, nameShadow, 'align-top font-normal')}
      >
        {header}
      </TableHead>
      <TableCell
        className={cn(weekCellClass, 'isolate p-0 align-top')}
        // The hour lines run the cell's full height, so they meet the next row's.
        style={gridLines(axis, false)}
      >
        <Track
          axis={axis}
          date={date}
          height={laneHeight(laneCount)}
          select={select}
          busy={blocks.map((block) => block.span)}
        >
          {blocks.map((block, i) => (
            <TimelineBlockView
              key={block.allocationId}
              block={block}
              row={row}
              date={date}
              axis={axis}
              lane={lanes[i] ?? 0}
              overlaps={day.overlaps}
              scales={scales}
            />
          ))}
          {projectId ? (
            <StepOutlines
              employeeId={row.employee.id}
              projectId={projectId}
              className="top-1.5 z-[6] h-9"
              place={(span) => {
                const part = spanOnDay(span, date, row.workingHours);
                return part ? placeOf(part, axis) : null;
              }}
            />
          ) : null}
          {facts ? (
            // Under the first lane's blocks (36 px from 6 px): the logged time that day, 42–46 px.
            <FactStrip
              bars={facts}
              className="top-[42px] h-1"
              place={(piece) =>
                piece.date === date
                  ? placeOf({ startMinute: piece.startMinute, endMinute: piece.endMinute }, axis)
                  : null
              }
            />
          ) : null}
        </Track>
      </TableCell>
    </TableRow>
  );
}

/** A row label level with the first lane's blocks: 36 px, 6 px from the top (FACE, FACE_INSET). */
const faceAligned = 'min-h-12 py-1.5';

/** The rows under a person's summary: one per project, the empty «New allocation» row, leave. */
const personRowCount = (day: TimelineDay, canBook: boolean) =>
  day.projects.length + (canBook ? 1 : 0) + (day.leave.length > 0 ? 1 : 0);

function TimelinePerson({
  row,
  day,
  date,
  axis,
  scales,
  onSelect,
  open,
  onToggle,
}: {
  row: TimelinePersonRow;
  day: TimelineDay;
  date: string;
  axis: TimelineAxis;
  scales: BarScales | undefined;
  onSelect: ((selection: TimeSelection) => void) | undefined;
  /** The person's rows are shown (the grid keeps who is folded, for «Collapse all»). */
  open: boolean;
  onToggle: () => void;
}) {
  const name = row.employee.fullName;
  // The summary row is the day's status only (owner, 2026-12-18): a click or a selection books in
  // a project row, or in the empty «New allocation» row under them, there for every person, its
  // project picked in the form; only for editors, who can book.
  const emptyRow = onSelect !== undefined;
  const fold: PersonFold | null = personRowCount(day, emptyRow) === 0 ? null : { open, onToggle };
  const selectIn = (projectId: string | null) =>
    onSelect
      ? (range: TimeSpan) =>
          onSelect({
            employeeId: row.employee.id,
            projectId,
            date,
            ...range,
          })
      : null;
  return (
    <TableBody data-person={row.employee.id} className={personGroupClass}>
      <TimelineSummaryRow row={row} day={day} date={date} axis={axis} fold={fold} />
      {fold === null || fold.open ? (
        <>
          {day.projects.map(({ project, blocks }) => (
            <BlockRow
              key={project.id}
              label={`${name} · ${project.name}`}
              header={
                <SubRowLabel projectId={project.id} className={faceAligned}>
                  {project.name}
                </SubRowLabel>
              }
              blocks={blocks}
              row={row}
              day={day}
              date={date}
              axis={axis}
              scales={scales}
              select={selectIn(project.id)}
              projectId={project.id}
              facts={row.projects.find((p) => p.project.id === project.id)?.allocations}
            />
          ))}
          {emptyRow ? (
            <BlockRow
              label={`${name} · New allocation`}
              header={
                <SubRowLabel projectId={null} bar={false} className={faceAligned}>
                  <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
                  New allocation
                </SubRowLabel>
              }
              blocks={[]}
              row={row}
              day={day}
              date={date}
              axis={axis}
              scales={scales}
              select={selectIn(null)}
            />
          ) : null}
          {day.leave.length === 0 ? null : (
            <BlockRow
              label={`${name} · Leave`}
              header={
                <SubRowLabel projectId={null} className={faceAligned}>
                  <PlaneIcon aria-hidden="true" className="size-3.5 shrink-0" />
                  Leave
                </SubRowLabel>
              }
              blocks={day.leave}
              row={row}
              day={day}
              date={date}
              axis={axis}
              scales={scales}
              select={null}
            />
          )}
        </>
      ) : null}
    </TableBody>
  );
}

/**
 * A person's summary row: name and working hours, the day rail (the working window, the work on it
 * by the clock, free time, where the capacity runs out; owner ruling 2026-12-18, variant A), the
 * day's state when there are no working hours, overlaps, and the day's figure after the window.
 * The figure replaces the day-figure column at the row end.
 */
function TimelineSummaryRow({
  row,
  day,
  date,
  axis,
  fold,
}: {
  row: TimelinePersonRow;
  day: TimelineDay;
  date: string;
  axis: TimelineAxis;
  /** Folds the person's project rows away. */
  fold: PersonFold | null;
}) {
  const view = dayCellView(row.day);
  const rail = dayRail(row, day, date);
  // The figure after the window or the last work; a day with neither (a holiday, nothing booked)
  // shows its state under the name only.
  const figureAt = rail.endMinute;
  const dayMark: TimelineMark | null = row.workingHours !== null ? null : dayMarkOf(row);
  return (
    <TableRow className={rowClass}>
      <TableHead scope="row" className={cn(nameCellClass, nameShadow, 'align-top font-normal')}>
        <PersonName
          row={row}
          board={{ to: date }}
          fold={fold}
          detail={<DayHoursMark row={row} />}
        />
      </TableHead>
      <TableCell
        aria-label={`${row.employee.fullName}, ${timelineDayName(date)}: ${view.description}`}
        className={cn(
          weekCellClass,
          // Its own stacking context: marks never rise over the sticky name column.
          'relative isolate p-0 align-top',
          dayMark === 'non-working' && 'bg-muted/50',
          dayMark === 'incomplete-record' &&
            'bg-[repeating-linear-gradient(135deg,var(--border)_0_1px,transparent_1px_6px)]',
        )}
        // The hour lines run the cell's full height (the hatch of an unknown capacity has its own).
        style={dayMark === 'incomplete-record' ? undefined : gridLines(axis, false)}
      >
        {/* The day's status only: nothing to click or select here (owner, 2026-12-18). */}
        <Track axis={axis} date={date} height={laneHeight(1)} select={null}>
          <DayRailMarks rail={rail} free={row.freeTime} place={(span) => placeOf(span, axis)} />
          {day.overlaps.map((overlap) => (
            <span
              key={`${overlap.startMinute}-${overlap.allocations[0].allocationId}-${overlap.allocations[1].allocationId}`}
              aria-hidden="true"
              data-overlap-hatch
              className="pointer-events-none absolute inset-y-0 z-[2] border-x border-foreground/40 bg-[repeating-linear-gradient(135deg,color-mix(in_oklch,var(--foreground)_40%,transparent)_0_1px,transparent_1px_5px)]"
              style={placeOf(
                { startMinute: overlap.startMinute, endMinute: overlap.endMinute },
                axis,
              )}
            />
          ))}
        </Track>
        {day.overlaps.length > 0 ? (
          <div className="relative h-7">
            {day.overlaps.map((overlap) => {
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
                  {/* The overlap's time as a hatched band under the summary track. */}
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
        {figureAt === null ? null : (
          <DayRailFigure
            view={view}
            left={placeOf({ startMinute: figureAt, endMinute: figureAt }, axis).left}
          />
        )}
      </TableCell>
    </TableRow>
  );
}

/** Whether a person has nothing on the day: no work and no leave drawn. */
export const emptyDay = (day: TimelineDay) =>
  day.leave.length === 0 && day.projects.every((r) => r.blocks.length === 0);

/** Whether nobody has anything on the timeline's day. */
export const nothingOn = (data: TimelineByPerson) =>
  data.rows.every((row) => emptyDay(timelineDay(row, data.date)));

/** What each mark on the timeline means (sad §8: text and icon, never colour alone). */
/**
 * Marks the legend leaves out: «Booked twice», since saves no longer produce overlaps (the queue,
 * D-04; owner ruling 2026-12-04, as on the days legend; a stray overlap in old data still carries
 * its own text).
 */
const UNLISTED: ReadonlySet<TimelineMark> = new Set(['booked-twice']);

export function TimelineLegend({ railSwitch = true }: { railSwitch?: boolean } = {}) {
  return (
    // Two parts: the legend wraps in its own space; the rail's switch keeps its place on the right.
    <footer className="flex items-start gap-5 border-t border-border px-4 py-2.5 text-xs">
      <div
        data-legend
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-2 self-center"
      >
        <span className="text-muted-foreground">Legend</span>
        {/* The summary row's rail (owner ruling 2026-12-18, variant A). */}
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden="true" className="h-2 w-6 rounded-[2px] bg-chart-3" />
          Booked
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden="true" className="h-2 w-6 rounded-[2px] bg-overload" />
          Over the window
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden="true" className="h-3.5 w-0.5 rounded-full bg-foreground" />
          Capacity used up
        </span>
        {(Object.keys(TIMELINE_MARK_LABEL) as TimelineMark[])
          .filter((mark) => !UNLISTED.has(mark))
          .map((mark) => (
            <span key={mark} className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <MarkIcon mark={mark} />
              <span>{TIMELINE_MARK_LABEL[mark]}</span>
            </span>
          ))}
      </div>
      {/* By project there is no day rail to colour (owner, 2026-12-19). */}
      {railSwitch ? (
        <div data-rail-switch className="flex shrink-0 items-center gap-2 whitespace-nowrap">
          <span className="text-muted-foreground">Rail</span>
          <RailColourSwitch />
        </div>
      ) : null}
    </footer>
  );
}
