import type {
  AllocationBar,
  Board,
  BoardByPerson,
  BoardPersonRow,
  BoardRow,
  LeaveBar,
} from '@arv/contracts/scheduling';
import { CalendarXIcon, ChevronDownIcon, ClockIcon, PlaneIcon } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import { anchorDescription } from '../anchor';
import {
  addDays,
  cellView,
  type DayPlace,
  dayLanes,
  dayMonth,
  endsWithin,
  groupByTeam,
  hours,
  isoWeek,
  lastWorkDay,
  leavePlace,
  mondayOf,
  overflowShare,
  placeDays,
  type TeamGroup,
  weekdayIndex,
  weekdayShort,
  weekName,
  weekRange,
  windowDays,
  workPlace,
} from '../board';
import { dayName, dayRangeName } from '../day-view';
import { byClockOf, dayColumnsScale } from '../gesture';
import { barAllocation, leaveAllocation } from '../person-rows';
import { clockOf } from '../timeline';
import { AllocationPopover, NewAllocationCellButton } from './allocation-popover';
import { PushedLabel, WithFollowsMark } from './anchor-marks';
import { FACE_INSET } from './bar-size';
import { cellTone, OverCount, TypeChip, WeekCell, WeekDetailCell } from './board-cell';
import { FoldAllButton, FoldAllProvider, useFold, useFoldAll } from './fold-all';
import { GestureBar, GestureScope, type GestureTarget } from './gesture-island';
import { NameSearchField, NoMatchRow, useSearched } from './name-search';
import { StepOutlines } from './step-outlines';
import {
  stickyColumnShadow,
  stickyGroup,
  stickyHeadShadow,
  useStickyShadows,
} from './sticky-shadows';

/** Where a week sits relative to today, for its tint and «Past» mark (AC-01). */
export const weekWhen = (week: string, currentMonday: string) =>
  week < currentMonday ? 'past' : week === currentMonday ? 'current' : 'future';

/**
 * The current week's column tint: light enough that muted text on it keeps 4.5:1 (QS-7).
 */
export const currentTint = 'bg-[color-mix(in_oklch,var(--foreground)_1.5%,var(--background))]';

/**
 * A week column's least width (owner, 2026-12-19, after the first design): seven days of 36px, the
 * same at 4 and at 12 weeks, so a longer window scrolls sideways as the days do.
 */
export const WEEK_WIDTH = 7 * 36;

/**
 * The days inside a week column (owner, 2026-12-19, after the first design): a faint line at each
 * day and the weekend shaded, under the bars and the week's plaques.
 */
export const weekDaysBackground: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(to right, color-mix(in oklch, var(--border) 60%, transparent) 1px, transparent 1px), linear-gradient(to right, transparent calc(500% / 7), color-mix(in oklch, var(--muted) 70%, transparent) calc(500% / 7))',
  backgroundSize: 'calc(100% / 7) 100%, 100% 100%',
};

/**
 * A week's header (owner, 2026-12-19, after the first design): «W47 16 Nov», then its seven days
 * under it, today's date highlighted (no «This week» label).
 */
function WeekHead({
  week,
  one,
  past,
  today,
}: {
  week: string;
  one: boolean;
  past: boolean;
  today: string | undefined;
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex min-w-0 items-baseline gap-1.5 overflow-hidden px-2 pt-1.5 whitespace-nowrap">
        <span className={cn('num font-medium', past && 'text-muted-foreground')}>
          W{isoWeek(week)}
        </span>
        <span className="truncate text-muted-foreground">
          {one ? weekRange(week) : dayMonth(week)}
          {past ? ' · Past' : ''}
        </span>
      </span>
      <span className="grid grid-cols-7 pt-1 pb-1">
        {Array.from({ length: 7 }, (_, i) => {
          const date = addDays(week, i);
          const isToday = date === today;
          return (
            <span
              key={date}
              data-day={date}
              aria-current={isToday ? 'date' : undefined}
              className="flex min-w-0 flex-col items-center leading-4"
            >
              <span className="text-muted-foreground">{weekdayShort(date).slice(0, 2)}</span>
              <span
                className={cn(
                  'num rounded-sm px-1',
                  isToday
                    ? 'bg-primary font-medium text-primary-foreground'
                    : (past || weekdayIndex(date) >= 5) && 'text-muted-foreground',
                )}
              >
                {Number(date.slice(8))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}

/** A row without the list table's hover and divider (the board draws borders per cell). */
export const rowClass = 'border-b-0 hover:bg-transparent has-aria-expanded:bg-transparent';

/** The sticky first column of a body row. */
export const nameCellClass = cn(
  'sticky left-0 z-[5] border-r border-b border-border bg-background p-0 whitespace-normal',
  stickyColumnShadow,
);
export const nameInnerClass = 'flex min-h-11 min-w-0 items-center gap-2 py-1.5 pr-3 pl-2';

/** A week cell's frame. */
export const weekCellClass =
  'relative min-w-0 border-b border-l border-b-border border-l-border/60 p-0 whitespace-normal';

/** Group header rows (a team, a project) sit on the quiet surface. */
// Opaque (it is sticky) and no darker than half of --muted, so muted text keeps 4.5:1.
export const groupNameClass = cn(
  nameCellClass,
  'bg-[color-mix(in_oklch,var(--muted)_50%,var(--background))]',
);
export const groupCellClass =
  'h-9 border-b border-l border-b-border border-l-border/60 bg-muted/50 px-2 text-xs whitespace-nowrap text-muted-foreground';

/**
 * One person's rows as one group (the summary, then a row per project, then leave): no divider
 * between them, one under the group, so the project rows read as the person's (Float's look).
 */
export const personGroupClass = '[&>tr:not(:last-child)>*]:border-b-transparent';

/**
 * A row's label under a person: the name right-aligned against the timeline, with a bar in the
 * project's colour at its right edge (leave: the time-off grey).
 */
export function SubRowLabel({
  projectId,
  bar = true,
  className,
  children,
}: {
  /** The project whose colour the bar takes; none for the leave row. */
  projectId: string | null;
  /** Without the bar, its space kept: a row of no project and no leave (the day timeline). */
  bar?: boolean;
  /** Its padding where the row's bars sit inset (the day timeline). */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex min-h-12 min-w-0 items-stretch justify-end gap-2 py-1.5 pr-2 pl-10',
        className,
      )}
    >
      <span
        className={cn(
          'flex min-w-0 items-center justify-end gap-1.5 truncate text-right',
          projectId === null && 'text-muted-foreground',
        )}
      >
        {children}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'w-1 shrink-0 rounded-full',
          bar && (projectId === null ? 'bg-time-off' : 'project-edge'),
        )}
        style={bar && projectId !== null ? projectColorStyle(projectId) : undefined}
      />
    </div>
  );
}

/** Up to two initials: «Olena Kovalenko» → «OK». */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');

export function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-6 shrink-0 place-items-center rounded-full border border-border bg-secondary text-xs font-medium"
    >
      {initials(name)}
    </span>
  );
}

/**
 * A group's header block that folds the group (a team's people, a project's people): the whole
 * block is the button, as a person's name block is (owner, 2026-12-19), the chevron at its left.
 */
export function GroupFold({
  open,
  what,
  onToggle,
  className,
  children,
}: {
  open: boolean;
  /** What folds, for the title: «team Delivery», «Atlas CRM people». */
  what: string;
  onToggle: () => void;
  /** The block's own layout: its height and padding. */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      title={`${open ? 'Hide' : 'Show'} ${what}`}
      onClick={onToggle}
      className={cn(
        'flex w-full min-w-0 cursor-pointer gap-2 text-left outline-none transition-colors duration-150 ease-out hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="grid size-6 shrink-0 place-items-center text-muted-foreground"
      >
        <ChevronDownIcon
          className={cn('size-4 transition-transform duration-150 ease-out', !open && '-rotate-90')}
        />
      </span>
      {children}
    </button>
  );
}

/** The person's name column: avatar, name, «Ends 15 Dec» (AC-21) and team. */
export function PersonName({
  row,
  board,
  lead,
  detail,
  showTeam = false,
  fold,
}: {
  row: Pick<BoardRow, 'employee' | 'employmentEnd'>;
  board: Pick<Board, 'to'>;
  lead?: React.ReactNode;
  /**
   * Folds the person's project rows away: the whole name block is then the button, with a chevron
   * at its right edge (2026-12-17, after Float). Absent: a plain name block.
   */
  fold?: PersonFold | null;
  /**
   * The team under the name: only where rows are not grouped by team (the by-project views). The
   * people views group by team already.
   */
  showTeam?: boolean;
  /** Shown after the team on its line, such as the day's working hours. */
  detail?: React.ReactNode;
}) {
  const end = endsWithin(row, board);
  const name = row.employee.fullName;
  const content = (
    <>
      {lead}
      <Avatar name={name} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium">{name}</span>
          {end ? (
            <TypeChip title={`Employment ends ${end}`}>
              Ends <span className="num">{dayMonth(end)}</span>
            </TypeChip>
          ) : null}
        </span>
        {showTeam || detail ? (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {showTeam ? (
              <span className="truncate">{row.employee.team?.name ?? 'No team'}</span>
            ) : null}
            {showTeam && detail ? <span aria-hidden="true">·</span> : null}
            {detail}
          </span>
        ) : null}
      </span>
    </>
  );
  if (!fold) return <div className={nameInnerClass}>{content}</div>;
  return (
    <button
      type="button"
      aria-expanded={fold.open}
      title={fold.open ? 'Hide their projects' : 'Show their projects'}
      onClick={fold.onToggle}
      className={cn(
        nameInnerClass,
        'w-full cursor-pointer text-left outline-none transition-colors duration-150 ease-out hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset',
      )}
    >
      {content}
      <ChevronDownIcon
        aria-hidden="true"
        className={cn(
          'size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out',
          !fold.open && '-rotate-90',
        )}
      />
    </button>
  );
}

/**
 * A person's rows fold under their name (2026-12-17, after Float): open by default; folded, only
 * the summary row shows. `fold` goes to `PersonName`; null when they have no rows to fold.
 */
export type PersonFold = { readonly open: boolean; readonly onToggle: () => void };

export function usePersonFold(key: string, rows: number) {
  const { open, onToggle } = useFold(key, rows > 0);
  const fold: PersonFold | null = rows === 0 ? null : { open, onToggle };
  return { open, fold };
}

/**
 * The board's table: a sticky name column and sticky week header (both inside the board's scroll
 * box), one column per week — one wide one at the 1-week zoom. The rows sit in the shared gesture
 * layer (schedule-effort-allocations ADR-0003) on a working-day step, grouped by people or by
 * project (T19): each week column holds seven days, measured from the first week header at each
 * pointer move.
 */
export function BoardTable({
  board,
  currentMonday,
  today,
  label,
  title,
  count,
  children,
}: {
  board: Pick<Board, 'weeks'>;
  currentMonday: string;
  /** Today, highlighted among the week's days in the header. */
  today?: string | undefined;
  label: string;
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  const one = board.weeks.length === 1;
  const table = useRef<HTMLTableElement>(null);
  useStickyShadows(table);
  // Who is folded: the header's «Collapse all» folds every person, or every project by project.
  const folds = useFoldAll();
  const scale = useMemo(
    () =>
      dayColumnsScale({
        scale: 'week',
        days: windowDays(board.weeks),
        weeks: board.weeks.length,
        columns: () => {
          const first = table.current?.querySelector('thead th[scope="col"]');
          const rect = first?.getBoundingClientRect();
          return rect ? { left: rect.left, width: rect.width / 7 } : null;
        },
      }),
    [board.weeks],
  );
  return (
    <table
      ref={table}
      aria-label={label}
      className={cn('w-full table-fixed border-separate border-spacing-0 text-sm', stickyGroup)}
      style={{
        minWidth: one
          ? 'calc(var(--namew) + 640px)'
          : `calc(var(--namew) + ${board.weeks.length * WEEK_WIDTH}px)`,
      }}
    >
      <colgroup>
        <col style={{ width: 'var(--namew)' }} />
        {board.weeks.map((week) => (
          <col key={week} />
        ))}
      </colgroup>
      <TableHeader className="[&_tr]:border-b-0">
        <TableRow className={rowClass}>
          <TableHead
            className={cn(
              'sticky top-0 left-0 z-20 h-16 border-r border-b border-border bg-background px-3 text-xs font-normal text-muted-foreground',
              stickyColumnShadow,
              stickyHeadShadow,
            )}
          >
            <span className="flex flex-col gap-1">
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  {title}
                  <span className="num text-foreground">{count}</span>
                </span>
                <FoldAllButton control={folds.control} />
              </span>
              <NameSearchField title={title} />
            </span>
          </TableHead>
          {board.weeks.map((week) => {
            const when = weekWhen(week, currentMonday);
            return (
              <TableHead
                key={week}
                scope="col"
                title={`${weekName(week)} · ${weekRange(week)}${when === 'past' ? ' · Past week, changes ask to confirm' : ''}`}
                className={cn(
                  'sticky top-0 z-10 h-16 border-b border-l border-border bg-background p-0 text-xs leading-4 font-normal',
                  stickyHeadShadow,
                  when === 'current' && currentTint,
                )}
              >
                <WeekHead week={week} one={one} past={when === 'past'} today={today} />
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <FoldAllProvider value={folds.value}>
        <GestureScope scale={scale}>{children}</GestureScope>
      </FoldAllProvider>
    </table>
  );
}

// ---------- bars across weeks (schedule-effort-allocations D-15, AC-08, AC-14, AC-16) ----------

/** What a work bar is called: its title (AC-16), or its project when it has none. */
export const barName = (bar: Pick<AllocationBar, 'title' | 'project'>) =>
  bar.title ?? bar.project.name;

/** «Wed 18 Nov 09:00 – Tue 24 Nov 17:00»: the whole span, start to computed end. */
const barSpanText = (bar: Pick<AllocationBar, 'startsAt' | 'endsAt'>) =>
  `${dayName(bar.startsAt.date)} ${clockOf(bar.startsAt.minute)} – ${dayName(bar.endsAt.date)} ${clockOf(bar.endsAt.minute)}`;

/**
 * Everything a work bar says, for its tooltip and accessible name. It starts with the words the bar
 * shows, in their order — its name and estimate (WCAG 2.5.3) — then the project when the bar is
 * titled, the span, «booked by the clock» (overtime) and the needs-attention mark: «CRM discovery 40h estimate, Atlas CRM, Wed 18 Nov
 * 09:00 – Tue 24 Nov 17:00».
 */
export const barDescription = (bar: AllocationBar) =>
  [
    `${barName(bar)} ${hours(bar.estimateMinutes)}h estimate`,
    bar.title === null ? null : bar.project.name,
    barSpanText(bar),
    bar.byClock === true ? 'booked by the clock' : null,
    ...anchorDescription(bar),
    bar.needsAttention === true ? 'needs attention' : null,
  ]
    .filter((part): part is string => part !== null)
    .join(', ');

/** Leave by its type, or «Away» when the viewer may not see it (AC-21, AC-29). */
export const leaveName = (leave: Pick<LeaveBar, 'project'>) => leave.project?.name ?? 'Away';

/** The person's row as the bars need it. */
export type BarsRow = Pick<BoardPersonRow, 'employee' | 'employmentEnd' | 'cells'>;

/** A work bar as the gesture layer sees it: start + estimate (D-01), its end the layout's. */
const workTarget = (bar: AllocationBar, row: BarsRow, to: string): GestureTarget => ({
  allocationId: bar.id,
  version: bar.version,
  leave: false,
  origin: { startsAt: bar.startsAt, endsAt: bar.endsAt, ...byClockOf(bar) },
  estimateMinutes: bar.estimateMinutes,
  projectName: bar.project.name,
  personName: row.employee.fullName,
  endInWindow: lastWorkDay(bar) <= to,
  employeeId: row.employee.id,
  projectId: bar.project.id,
});

/** A leave bar as the gesture layer sees it: whole days (D-11). Its end has a handle up to `to`. */
export const leaveTarget = (
  leave: LeaveBar,
  row: Pick<BarsRow, 'employee'>,
  to: string,
): GestureTarget => ({
  allocationId: leave.id,
  version: leave.version,
  leave: true,
  origin: {
    startsAt: { date: leave.startsOn, minute: 0 },
    endsAt: { date: leave.endsOn, minute: 1440 },
  },
  estimateMinutes: null,
  projectName: leaveName(leave),
  personName: row.employee.fullName,
  endInWindow: leave.endsOn <= to,
});

/**
 * A work bar across the days it runs (D-15): the project block with its title (AC-16) and estimate.
 * The part past the employment end or the project close date is hatched and the bar carries the
 * needs-attention icon (D-17, AC-08), in words too in its name. Pressing it opens the details
 * (title, start, end, estimate); for editors the shared layer drags it (move) or its right edge
 * (estimate) by working days (AC-09, AC-10), ended bars too (owner ruling 2026-11-29).
 */
export function WorkBar({
  bar,
  row,
  days,
  place,
  to,
}: {
  bar: AllocationBar;
  row: BarsRow;
  days: ReadonlyArray<string>;
  place: DayPlace;
  to: string;
}) {
  const description = barDescription(bar);
  const overflow = overflowShare(days, bar);
  const week = mondayOf(days[place.start] ?? bar.startsAt.date);
  const allocation = barAllocation(bar);
  return (
    <GestureBar target={workTarget(bar, row, to)} faceInset={FACE_INSET}>
      {(keys) => (
        <WithFollowsMark bar={bar}>
          <AllocationPopover
            allocation={allocation}
            employeeId={row.employee.id}
            employeeName={row.employee.fullName}
            employmentEnd={row.employmentEnd}
            week={week}
            cell={row.cells.find((c) => c.weekStart === week)}
            label={`${description}. Open details`}
            triggerClassName="flex h-12 w-full items-center"
            triggerProps={keys}
          >
            <span
              data-bar="work"
              title={description}
              className="project-block relative flex h-9 w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-sm px-1.5 text-xs font-medium"
              style={projectColorStyle(bar.project.id)}
            >
              {overflow ? (
                <span
                  aria-hidden="true"
                  data-overflow=""
                  className="absolute inset-y-0 right-0 rounded-r-sm border border-l-2 border-dashed border-foreground bg-background/50"
                  style={{ left: `${overflow.left * 100}%` }}
                />
              ) : null}
              {bar.needsAttention === true ? (
                <CalendarXIcon
                  aria-hidden="true"
                  className="relative size-3 shrink-0 @max-[2.5rem]:hidden"
                />
              ) : null}
              {bar.byClock === true ? (
                <ClockIcon
                  aria-hidden="true"
                  data-mark="by-clock"
                  className="relative size-3 shrink-0 @max-[2.5rem]:hidden"
                />
              ) : null}
              {/* Spaces keep the words apart in the text (WCAG 2.5.3); a flex row hides them. */}
              <span className="relative truncate @max-[2.5rem]:hidden">{barName(bar)}</span>{' '}
              <span className="relative ml-auto flex shrink-0 items-center gap-1.5 @max-[5rem]:hidden">
                <PushedLabel bar={bar} /> <span className="num">{hours(bar.estimateMinutes)}h</span>
              </span>
            </span>
          </AllocationPopover>
        </WithFollowsMark>
      )}
    </GestureBar>
  );
}

/** A leave bar: the dashed block with its type, «Away» when redacted (AC-21, AC-29). */
export function LeaveBlock({
  leave,
  row,
  days,
  place,
  to,
}: {
  leave: LeaveBar;
  row: BarsRow;
  days: ReadonlyArray<string>;
  place: DayPlace;
  to: string;
}) {
  const name = leaveName(leave);
  const description = `${name}, ${dayRangeName(leave.startsOn, leave.endsOn)}`;
  const week = mondayOf(days[place.start] ?? leave.startsOn);
  return (
    <GestureBar target={leaveTarget(leave, row, to)} faceInset={FACE_INSET}>
      {(keys) => (
        <AllocationPopover
          allocation={leaveAllocation(leave)}
          employeeName={row.employee.fullName}
          employmentEnd={row.employmentEnd}
          week={week}
          cell={row.cells.find((c) => c.weekStart === week)}
          label={`${description}. Open details`}
          triggerClassName="flex h-12 w-full items-center"
          triggerProps={keys}
        >
          <span
            data-bar="leave"
            title={description}
            className="flex h-9 w-full min-w-0 items-center gap-1.5 rounded-sm border border-l-3 border-dashed border-ring bg-muted/50 px-1.5 text-xs font-medium text-foreground"
          >
            <PlaneIcon aria-hidden="true" className="size-3 shrink-0 @max-[2.5rem]:hidden" />
            <span className="truncate @max-[2.5rem]:hidden">{name}</span>
          </span>
        </AllocationPopover>
      )}
    </GestureBar>
  );
}

export type Placed<T> = { readonly item: T; readonly place: DayPlace };

export const isPlaced = <T,>(p: {
  readonly item: T;
  readonly place: DayPlace | null;
}): p is Placed<T> => p.place !== null;

/**
 * One row under a person (D-15): its header, then one cell across every week with the bars placed
 * by day — a week column holds seven days, so a bar from Wednesday to the next Tuesday covers the
 * last five days of one week and the first two of the next. Bars that share a day (old date-range
 * rows) stack in lanes under the one header; a row with no bar still shows (the leave row).
 */
export function BarRows<T>({
  label,
  header,
  placed,
  weeks,
  days,
  currentMonday,
  itemKey,
  renderBar,
  outlines,
}: {
  /** The row's name, «Olena Kovalenko · Atlas CRM». */
  label: string;
  header: React.ReactNode;
  placed: ReadonlyArray<Placed<T>>;
  weeks: ReadonlyArray<string>;
  days: ReadonlyArray<string>;
  currentMonday: string;
  itemKey: (item: T) => string;
  renderBar: (item: T, place: DayPlace) => React.ReactNode;
  /** A work row: whose and which project, for the gesture step's outlines (AC-09). */
  outlines?: { readonly employeeId: string; readonly projectId: string };
}) {
  const lanes = dayLanes(placed);
  const rows = lanes.length > 0 ? lanes : [[]];
  return (
    <>
      {rows.map((lane, l) => (
        <TableRow
          // A lane has no identity beyond its place under the row header.
          // biome-ignore lint/suspicious/noArrayIndexKey: a lane is its position
          key={l}
          data-row={label}
          className={rowClass}
        >
          {l === 0 ? (
            <TableHead
              scope="row"
              rowSpan={rows.length}
              aria-label={label}
              className={cn(nameCellClass, 'align-top font-normal')}
            >
              {header}
            </TableHead>
          ) : null}
          <TableCell
            colSpan={weeks.length}
            className="relative h-12 border-b border-b-border/40 p-0 whitespace-normal"
          >
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex">
              {weeks.map((week) => (
                <span
                  key={week}
                  className={cn(
                    'h-full flex-1 border-l border-l-border/60',
                    weekWhen(week, currentMonday) === 'current' && currentTint,
                  )}
                  style={weekDaysBackground}
                />
              ))}
            </span>
            <div className="relative h-12">
              {lane.map(({ item, place }) => (
                <div
                  key={itemKey(item)}
                  data-place={`${place.start}+${place.span}`}
                  // A size container: a bar too narrow for words is a stripe (its title keeps them).
                  className="@container absolute inset-y-0 px-0.5"
                  style={{
                    left: `${(place.start / days.length) * 100}%`,
                    width: `${(place.span / days.length) * 100}%`,
                  }}
                >
                  {renderBar(item, place)}
                </div>
              ))}
              {l === 0 && outlines ? (
                <StepOutlines
                  {...outlines}
                  className="top-1.5 h-9"
                  place={(span) => {
                    const p = placeDays(days, span.startsAt.date, lastWorkDay(span));
                    return p
                      ? {
                          left: `${(p.start / days.length) * 100}%`,
                          width: `${(p.span / days.length) * 100}%`,
                        }
                      : null;
                  }}
                />
              ) : null}
            </div>
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}

/**
 * One resource on the weeks board (D-15, AC-14): the summary row (each week's allocated/capacity
 * with its state in text and icon, QS-7), then one row per project with allocations in the window
 * and its bars across the weeks, then the leave row. Always expanded.
 */
export function PersonRows({
  row,
  board,
  currentMonday,
}: {
  row: BoardPersonRow;
  board: BoardByPerson;
  currentMonday: string;
}) {
  const one = board.weeks.length === 1;
  const name = row.employee.fullName;
  const days = windowDays(board.weeks);
  const leave = row.leave.map((l) => ({ item: l, place: leavePlace(days, l) })).filter(isPlaced);
  const fold = usePersonFold(row.employee.id, row.projects.length + (leave.length > 0 ? 1 : 0));
  return (
    <TableBody data-person={row.employee.id} className={personGroupClass}>
      <TableRow className={rowClass}>
        <TableHead scope="row" className={cn(nameCellClass, 'font-normal')}>
          <PersonName row={row} board={board} fold={fold.fold} />
        </TableHead>
        {board.weeks.map((week, i) => {
          const cell = row.cells[i];
          if (!cell) return <TableCell key={week} className={weekCellClass} />;
          const view = cellView(cell);
          const when = weekWhen(week, currentMonday);
          return (
            <TableCell
              key={week}
              aria-label={`${name}, ${weekName(week)}: ${view.description}`}
              style={weekDaysBackground}
              className={cn(
                weekCellClass,
                when === 'current' && currentTint,
                cellTone(view.kind),
                // Past weeks read quieter, but not over the overbooked tint (contrast, QS-7).
                when === 'past' && view.kind !== 'overbooked' && 'text-muted-foreground',
              )}
            >
              {one ? (
                <WeekDetailCell view={view} />
              ) : (
                <>
                  <WeekCell view={view} />
                  {when === 'past' ? null : (
                    <NewAllocationCellButton
                      employeeId={row.employee.id}
                      employeeName={name}
                      week={week}
                    />
                  )}
                </>
              )}
            </TableCell>
          );
        })}
      </TableRow>
      {fold.open ? (
        <>
          {row.projects.map((projectRow) => (
            <BarRows
              key={projectRow.project.id}
              label={`${name} · ${projectRow.project.name}`}
              header={
                <SubRowLabel projectId={projectRow.project.id}>
                  {projectRow.project.name}
                </SubRowLabel>
              }
              placed={projectRow.allocations
                .map((bar) => ({ item: bar, place: workPlace(days, bar) }))
                .filter(isPlaced)}
              weeks={board.weeks}
              days={days}
              currentMonday={currentMonday}
              itemKey={(bar) => bar.id}
              renderBar={(bar, place) => (
                <WorkBar bar={bar} row={row} days={days} place={place} to={board.to} />
              )}
              outlines={{ employeeId: row.employee.id, projectId: projectRow.project.id }}
            />
          ))}
          {leave.length === 0 ? null : (
            <BarRows
              label={`${name} · Leave`}
              header={
                <SubRowLabel projectId={null}>
                  <PlaneIcon aria-hidden="true" className="size-3.5 shrink-0" />
                  Leave
                </SubRowLabel>
              }
              placed={leave}
              weeks={board.weeks}
              days={days}
              currentMonday={currentMonday}
              itemKey={(l) => l.id}
              renderBar={(l, place) => (
                <LeaveBlock leave={l} row={row} days={days} place={place} to={board.to} />
              )}
            />
          )}
        </>
      ) : null}
    </TableBody>
  );
}

function TeamRows({
  group,
  board,
  currentMonday,
}: {
  group: TeamGroup<BoardPersonRow>;
  board: BoardByPerson;
  currentMonday: string;
}) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <TableBody>
        <TableRow className={rowClass}>
          <TableHead scope="rowgroup" className={cn(groupNameClass, 'font-normal')}>
            <GroupFold
              open={open}
              what={`team ${group.name}`}
              onToggle={() => setOpen(!open)}
              className="h-9 items-center pr-3 pl-2"
            >
              <span className="truncate font-semibold">{group.name}</span>
              <span className="shrink-0 text-muted-foreground">
                {group.rows.length} {group.rows.length === 1 ? 'person' : 'people'}
              </span>
            </GroupFold>
          </TableHead>
          {group.totals.map((total, i) => (
            <TableCell key={board.weeks[i]} title={total.title} className={groupCellClass}>
              <span className="flex items-center gap-1.5">
                <span className="num">{total.figure}</span>
                {total.over > 0 ? <OverCount over={total.over} /> : null}
              </span>
            </TableCell>
          ))}
        </TableRow>
      </TableBody>
      {open
        ? group.rows.map((row) => (
            <PersonRows
              key={row.employee.id}
              row={row}
              board={board}
              currentMonday={currentMonday}
            />
          ))
        : null}
    </>
  );
}

/**
 * The board by people (AC-01; schedule-effort-allocations D-15, AC-14): resources grouped by team
 * with each team's weekly total; per resource the summary row, one row per project with its bars
 * across the weeks, and the leave row. Editors drag a bar to move its start, or its right edge to
 * change its estimate, by one working day (ADR-0003, D-13).
 */
export function PeopleGrid({
  board,
  currentMonday,
  today,
}: {
  board: BoardByPerson;
  currentMonday: string;
  today?: string | undefined;
}) {
  const { shown } = useSearched(board.rows, (row) => row.employee.fullName);
  return (
    <BoardTable
      board={board}
      currentMonday={currentMonday}
      today={today}
      label="Team schedule, one column per week"
      title="People"
      count={shown.length}
    >
      {shown.length === 0 && board.rows.length > 0 ? (
        <NoMatchRow what="people" colSpan={board.weeks.length + 1} />
      ) : (
        groupByTeam({ ...board, rows: shown }).map((group) => (
          <TeamRows key={group.name} group={group} board={board} currentMonday={currentMonday} />
        ))
      )}
    </BoardTable>
  );
}
