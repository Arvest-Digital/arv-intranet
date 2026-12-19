import type {
  AllocationBar,
  AllocationInstant,
  BarPiece,
  BoardByPerson,
  DayViewPersonRow,
  LeaveBar,
  MyDayViewByPerson,
  MyScheduleByPerson,
  ProjectRef,
  ProjectRow,
} from '@arv/contracts/scheduling';
import { ClockIcon, Layers2Icon, LockIcon, PlaneIcon, UserXIcon } from 'lucide-react';
import { useRef } from 'react';
import { Link } from 'react-router';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { Badge } from '~/shared/ui/badge';
import { ScrollArea } from '~/shared/ui/scroll-area';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import {
  cellView,
  dayMonth,
  hours,
  isoWeek,
  mondayOf,
  TYPE_LABEL,
  weekName,
  weekRange,
} from '../board';
import { dayCellView, dayName, halfHours } from '../day-view';
import { clockOf, myTimelineHref, timeSpanText } from '../timeline';
import { cellTone, StateIcon, TypeChip, WeekCell } from './board-cell';
import {
  BoardTable,
  currentTint,
  nameCellClass,
  PersonName,
  PersonRows,
  personGroupClass,
  rowClass,
  SubRowLabel,
  weekCellClass,
  weekWhen,
} from './board-grid';
import { DayCellContent } from './day-cell';
import { DayPersonRows, DayTable } from './day-grid';
import { stickyGroup, useStickyShadows } from './sticky-shadows';

/** Shown under the own schedule when the viewer may not change it (AC-17, AC-12). */
export const READ_ONLY_NOTE = 'Your schedule is read-only. Ask a planner to change an allocation.';

/**
 * Shown under the phone views of an own schedule the viewer may change (own-schedule-editing
 * AC-14): phones have no gestures, on the board either.
 */
export const PHONE_NOTE = 'Change your schedule on a larger screen.';

/** The note under a phone view: where to change it, or that it can't be changed. */
export const phoneNote = (canEdit: boolean) => (canEdit ? PHONE_NOTE : READ_ONLY_NOTE);

// ---------- bars (schedule-effort-allocations AC-15, AC-16) ----------

/** What a work bar is called: its title (AC-16), or its project when it has none. */
export const barName = (bar: Pick<AllocationBar, 'title' | 'project'>) =>
  bar.title ?? bar.project.name;

/** «Mon 16 Nov 09:00». */
export const instantText = (instant: AllocationInstant) =>
  `${dayName(instant.date)} ${clockOf(instant.minute)}`;

/** «Mon 16 Nov 09:00 – Wed 18 Nov 17:00»: the whole span, start to computed end. */
export const barSpanText = (bar: Pick<AllocationBar, 'startsAt' | 'endsAt'>) =>
  `${instantText(bar.startsAt)} – ${instantText(bar.endsAt)}`;

/** «24h»: the estimate, exact minutes shown to one decimal. */
export const estimateText = (bar: Pick<AllocationBar, 'estimateMinutes'>) =>
  `${hours(bar.estimateMinutes)}h`;

/** Everything a bar says, for its tooltip and accessible name: title, project, span, estimate. */
export const barDescription = (bar: AllocationBar) =>
  [
    bar.title,
    bar.project.name,
    barSpanText(bar),
    `${estimateText(bar)} estimate`,
    bar.byClock === true ? 'booked by the clock' : null,
    bar.needsAttention === true ? 'needs attention' : null,
  ]
    .filter((part): part is string => part !== null)
    .join(', ');

/** The own leave is always named with its type (AC-17); «Away» only if the api redacted it. */
export const leaveName = (leave: Pick<LeaveBar, 'project'>) => leave.project?.name ?? 'Away';

/** «Fri 20 Nov», or «Wed 25 Nov – Thu 26 Nov». */
export const leaveSpanText = (leave: Pick<LeaveBar, 'startsOn' | 'endsOn'>) =>
  leave.startsOn === leave.endsOn
    ? dayName(leave.startsOn)
    : `${dayName(leave.startsOn)} – ${dayName(leave.endsOn)}`;

const minutesInWeek = (bar: Pick<AllocationBar, 'minutesPerWeek'>, week: string) =>
  bar.minutesPerWeek.find((w) => w.weekStart === week)?.minutes ?? 0;

const windowMinutes = (bar: Pick<AllocationBar, 'minutesPerWeek'>) =>
  bar.minutesPerWeek.reduce((sum, w) => sum + w.minutes, 0);

const pieceMinutes = (piece: BarPiece) => piece.endMinute - piece.startMinute;

const covers = (leave: Pick<LeaveBar, 'startsOn' | 'endsOn'>, date: string) =>
  leave.startsOn <= date && date <= leave.endsOn;

/** A project row's work on `date`, piece by piece, earliest first. */
export function projectDay(row: ProjectRow, date: string) {
  return row.allocations
    .flatMap((bar) => bar.pieces.filter((p) => p.date === date).map((piece) => ({ bar, piece })))
    .sort((a, b) => a.piece.startMinute - b.piece.startMinute);
}

// ---------- rows of bars across columns ----------

/** An item drawn across columns `start` … `start + span − 1` of a grid. */
type Placed<T> = { readonly item: T; readonly start: number; readonly span: number };

/** Items stacked into lanes: an item takes the first lane free on all its columns. */
function packLanes<T>(placed: ReadonlyArray<Placed<T>>): ReadonlyArray<ReadonlyArray<Placed<T>>> {
  const sorted = [...placed].sort((a, b) => a.start - b.start || b.span - a.span);
  const lanes: Placed<T>[][] = [];
  for (const p of sorted) {
    const lane = lanes.find((l) => {
      const last = l[l.length - 1];
      return last !== undefined && last.start + last.span <= p.start;
    });
    if (lane) lane.push(p);
    else lanes.push([p]);
  }
  return lanes;
}

type LanePiece<T> =
  | { readonly kind: 'bar'; readonly placed: Placed<T> }
  | { readonly kind: 'gap'; readonly index: number };

function lanePieces<T>(lane: ReadonlyArray<Placed<T>>, count: number): ReadonlyArray<LanePiece<T>> {
  const pieces: LanePiece<T>[] = [];
  let i = 0;
  for (const placed of lane) {
    for (; i < placed.start; i++) pieces.push({ kind: 'gap', index: i });
    pieces.push({ kind: 'bar', placed });
    i = placed.start + placed.span;
  }
  for (; i < count; i++) pieces.push({ kind: 'gap', index: i });
  return pieces;
}

/** First and last column of the given column indexes, or null when none is in the grid. */
function placeOn<T>(item: T, columns: ReadonlyArray<number>): Placed<T> | null {
  const inGrid = columns.filter((c) => c >= 0);
  if (inGrid.length === 0) return null;
  const start = Math.min(...inGrid);
  return { item, start, span: Math.max(...inGrid) - start + 1 };
}

const isPlaced = <T,>(p: Placed<T> | null): p is Placed<T> => p !== null;

/** Each date from `from` to `to`, both included. */
function datesBetween(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; ) {
    dates.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dates;
}

/**
 * One row of the own grid (D-15): a project row with its bars, or the leave row. Bars that share a
 * column stack in lanes under the one row header; a row with no bar still shows (the leave row).
 */
function BarRows<T>({
  header,
  placed,
  count,
  columnKey,
  gapClassName,
  itemKey,
  renderBar,
}: {
  header: React.ReactNode;
  placed: ReadonlyArray<Placed<T>>;
  count: number;
  columnKey: (index: number) => string;
  gapClassName: (index: number) => string;
  itemKey: (item: T) => string;
  renderBar: (item: T) => React.ReactNode;
}) {
  const lanes = packLanes(placed);
  const rows = lanes.length > 0 ? lanes : [[]];
  return (
    <>
      {rows.map((lane, l) => (
        <TableRow
          // A lane has no identity beyond its place under the row header.
          // biome-ignore lint/suspicious/noArrayIndexKey: a lane is its position
          key={l}
          className={rowClass}
        >
          {l === 0 ? (
            <TableHead
              scope="row"
              rowSpan={rows.length}
              className={cn(nameCellClass, 'align-top font-normal')}
            >
              {header}
            </TableHead>
          ) : null}
          {lanePieces(lane, count).map((piece) =>
            piece.kind === 'gap' ? (
              <TableCell
                key={columnKey(piece.index)}
                className={cn(gapClassName(piece.index), 'h-12 border-b-border/40')}
              />
            ) : (
              <TableCell
                key={itemKey(piece.placed.item)}
                colSpan={piece.placed.span}
                className={cn(weekCellClass, 'h-12 border-b-border/40 px-0.5 py-1.5')}
              >
                {renderBar(piece.placed.item)}
              </TableCell>
            ),
          )}
        </TableRow>
      ))}
    </>
  );
}

/** A project's colour square, or the dashed one for leave. */
function Swatch({ project }: { project: ProjectRef | null }) {
  return project === null || project.type === 'leave' ? (
    <span
      aria-hidden="true"
      className="size-3 shrink-0 rounded-[2px] border border-l-3 border-dashed border-ring bg-muted/50"
    />
  ) : (
    <span
      aria-hidden="true"
      className="project-block size-3 shrink-0 rounded-[2px]"
      style={projectColorStyle(project.id)}
    />
  );
}

/** A project row's header: the project and its type. */
function ProjectHeader({ project }: { project: ProjectRef }) {
  return <SubRowLabel projectId={project.id}>{project.name}</SubRowLabel>;
}

/** The leave row's header. */
function LeaveHeader() {
  return (
    <SubRowLabel projectId={null}>
      <PlaneIcon aria-hidden="true" className="size-3.5 shrink-0" />
      Leave
    </SubRowLabel>
  );
}

/**
 * A work bar, read only (AC-15): the project block with the bar's title (AC-16) and estimate; the
 * span is in the tooltip and the accessible name. Nothing to press.
 */
function WorkBar({ bar }: { bar: AllocationBar }) {
  const description = barDescription(bar);
  return (
    <span
      data-bar="work"
      role="img"
      aria-label={description}
      title={description}
      className="project-block flex h-9 w-full min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-xs font-medium"
      style={projectColorStyle(bar.project.id)}
    >
      {bar.byClock === true ? (
        <ClockIcon aria-hidden="true" data-mark="by-clock" className="size-3 shrink-0" />
      ) : null}
      <span className="truncate">{barName(bar)}</span>
      <span className="num ml-auto shrink-0">{estimateText(bar)}</span>
    </span>
  );
}

/** A leave bar: the dashed block named with the own leave type (AC-17). */
function LeaveBlock({ leave }: { leave: LeaveBar }) {
  const description = `${leaveName(leave)}, ${leaveSpanText(leave)}`;
  return (
    <span
      data-bar="leave"
      role="img"
      aria-label={description}
      title={description}
      className="flex h-9 w-full min-w-0 items-center gap-1.5 rounded-sm border border-l-3 border-dashed border-ring bg-muted/50 px-1.5 text-xs font-medium text-foreground"
    >
      <PlaneIcon aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{leaveName(leave)}</span>
    </span>
  );
}

// ---------- weeks ----------

/**
 * Desktop: the window's weeks side by side, as on the board, with one load row and under it one
 * row per project with its bars across the weeks they touch, then the leave row (D-15, AC-15).
 * No editing (AC-17).
 */
export function MyWeekStrip({
  schedule,
  currentMonday,
  today,
}: {
  schedule: MyScheduleByPerson;
  currentMonday: string;
  /** Today, highlighted among the week's days. */
  today?: string | undefined;
}) {
  const table = useRef<HTMLTableElement>(null);
  useStickyShadows(table);
  if (schedule.canEdit)
    return <MyWeekBoard schedule={schedule} currentMonday={currentMonday} today={today} />;
  const { weeks } = schedule;
  const weekOf = (date: string) => weeks.indexOf(mondayOf(date));
  const gapClass = (i: number) => {
    const week = weeks[i] ?? '';
    return cn(weekCellClass, weekWhen(week, currentMonday) === 'current' && currentTint);
  };
  const leave = schedule.leave
    .map((l) => {
      const from = l.startsOn < schedule.from ? schedule.from : l.startsOn;
      const to = l.endsOn > schedule.to ? schedule.to : l.endsOn;
      return from > to ? null : placeOn(l, [weekOf(from), weekOf(to)]);
    })
    .filter(isPlaced);
  return (
    // Read only (AC-15), so nothing inside takes the focus: the region itself is the tab stop that
    // lets the keyboard scroll it (WCAG 2.1.1), as on «My days».
    <ScrollArea
      orientation="horizontal"
      className="overflow-hidden rounded-lg border border-border bg-background"
      viewportClassName="overscroll-x-none"
      // A scrollable region needs a tab stop (WCAG 2.1.1).
      viewportProps={{ render: <section />, 'aria-label': 'My weeks', tabIndex: 0 }}
    >
      <table
        ref={table}
        aria-label="My schedule, one column per week"
        className={cn('w-full table-fixed border-separate border-spacing-0 text-sm', stickyGroup)}
        style={{ minWidth: `calc(200px + ${weeks.length * 88}px)` }}
      >
        <colgroup>
          <col style={{ width: '200px' }} />
          {weeks.map((week) => (
            <col key={week} />
          ))}
        </colgroup>
        <TableHeader className="[&_tr]:border-b-0">
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-14 border-r border-b border-border bg-background px-3 text-xs font-normal text-muted-foreground">
              Weeks
            </TableHead>
            {weeks.map((week, i) => {
              const when = weekWhen(week, currentMonday);
              return (
                <TableHead
                  key={week}
                  scope="col"
                  title={`${weekName(week)} · ${weekRange(week)}`}
                  className={cn(
                    'h-14 overflow-hidden border-b border-border bg-background px-2 text-xs leading-4 font-normal',
                    i > 0 && 'border-l',
                    when === 'current' && currentTint,
                  )}
                >
                  <span className="flex flex-col">
                    {/* The current week's number highlighted, no «This week» label (owner, 2026-12-19). */}
                    <span
                      aria-current={when === 'current' ? 'date' : undefined}
                      className={cn(
                        'num w-max rounded-sm font-medium',
                        when === 'past' && 'text-muted-foreground',
                        when === 'current' && 'bg-primary px-1 text-primary-foreground',
                      )}
                    >
                      W{isoWeek(week)}
                    </span>
                    <span className="text-muted-foreground">{dayMonth(week)}</span>
                    {when === 'past' ? (
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <LockIcon aria-hidden="true" className="size-3" />
                        Past
                      </span>
                    ) : null}
                  </span>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody className={personGroupClass}>
          <TableRow className={rowClass}>
            <TableHead scope="row" className={cn(nameCellClass, 'font-normal')}>
              <PersonName
                row={{ employee: schedule.employee, employmentEnd: null }}
                board={schedule}
              />
            </TableHead>
            {weeks.map((week, i) => {
              const cell = schedule.cells[i];
              if (!cell) return <TableCell key={week} className={gapClass(i)} />;
              const view = cellView(cell);
              const when = weekWhen(week, currentMonday);
              return (
                <TableCell
                  key={week}
                  aria-label={`${weekName(week)}: ${view.description}`}
                  className={cn(
                    'relative p-0 whitespace-normal',
                    gapClass(i),
                    cellTone(view.kind),
                    when === 'past' && view.kind !== 'overbooked' && 'text-muted-foreground',
                  )}
                >
                  <WeekCell view={view} />
                </TableCell>
              );
            })}
          </TableRow>
          {schedule.projects.map((row) => (
            <BarRows
              key={row.project.id}
              header={<ProjectHeader project={row.project} />}
              placed={row.allocations
                .map((bar) =>
                  placeOn(
                    bar,
                    bar.pieces.map((p) => weekOf(p.date)),
                  ),
                )
                .filter(isPlaced)}
              count={weeks.length}
              columnKey={(i) => weeks[i] ?? String(i)}
              gapClassName={gapClass}
              itemKey={(bar) => bar.id}
              renderBar={(bar) => <WorkBar bar={bar} />}
            />
          ))}
          {leave.length === 0 ? null : (
            <BarRows
              header={<LeaveHeader />}
              placed={leave}
              count={weeks.length}
              columnKey={(i) => weeks[i] ?? String(i)}
              gapClassName={gapClass}
              itemKey={(l) => l.id}
              renderBar={(l) => <LeaveBlock leave={l} />}
            />
          )}
        </TableBody>
      </table>
    </ScrollArea>
  );
}

/**
 * The own weeks as the board draws one person (own-schedule-editing AC-01–AC-03, AC-05): the week
 * cells (a free part of a week not in the past opens «New allocation»), the project rows with their
 * bars in the shared gesture layer (schedule-effort-allocations ADR-0003), and the leave row, whose
 * bars stay as they are (AC-08, the route's editing context). The own schedule shows no employment
 * end, as the read-only strip.
 */
function MyWeekBoard({
  schedule,
  currentMonday,
  today,
}: {
  schedule: MyScheduleByPerson;
  currentMonday: string;
  today?: string | undefined;
}) {
  const board: BoardByPerson = {
    from: schedule.from,
    to: schedule.to,
    weeks: schedule.weeks,
    rows: [
      {
        employee: schedule.employee,
        employmentEnd: null,
        incomplete: false,
        cells: schedule.cells,
        projects: schedule.projects,
        leave: schedule.leave,
      },
    ],
  };
  return (
    <ScrollArea
      orientation="horizontal"
      className="overflow-hidden rounded-lg border border-border bg-background [--namew:248px]"
      viewportClassName="overscroll-x-none"
      viewportProps={{ render: <section />, 'aria-label': 'My weeks', tabIndex: -1 }}
    >
      <BoardTable
        board={board}
        currentMonday={currentMonday}
        today={today}
        label="My schedule, one column per week"
        title="Weeks"
        count={schedule.weeks.length}
      >
        {board.rows.map((row) => (
          <PersonRows key={row.employee.id} row={row} board={board} currentMonday={currentMonday} />
        ))}
      </BoardTable>
    </ScrollArea>
  );
}

/** A project's work in one week or on one day of the phone cards: the project, then its bars. */
function ProjectGroup({
  project,
  total,
  items,
}: {
  project: ProjectRef;
  total: string;
  items: ReadonlyArray<{ key: string; label: string; detail?: string; figure: string }>;
}) {
  return (
    <li aria-label={project.name} data-project={project.id} className="flex flex-col gap-0.5">
      <div className="flex items-center gap-2 text-[13px] leading-5 font-medium">
        <Swatch project={project} />
        <span className="min-w-0 truncate">{project.name}</span>
        <span className="num ml-auto">{total}</span>
      </div>
      <ul aria-label={`${project.name} allocations`} className="flex flex-col gap-0.5 pl-5">
        {items.map((item) => (
          <li key={item.key} className="flex items-center gap-2 text-xs leading-4">
            {item.detail ? (
              <span className="num shrink-0 text-muted-foreground">{item.detail}</span>
            ) : null}
            <span className="min-w-0 truncate">{item.label}</span>
            <span className="num ml-auto text-muted-foreground">{item.figure}</span>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** A bar as the phone cards name it: its title, or its dates when it has none. */
const cardLabel = (bar: AllocationBar) =>
  bar.title ?? `${dayMonth(bar.startsAt.date)} – ${dayMonth(bar.endsAt.date)}`;

/**
 * Phone (390 px): one card per week, top to bottom in window order, so the default window shows
 * the current week first (PRD §6 Device support); the week's work grouped by project, each bar with
 * its title (AC-15, AC-16).
 */
export function MyWeekCards({
  schedule,
  currentMonday,
}: {
  schedule: MyScheduleByPerson;
  currentMonday: string;
}) {
  const cards = (
    <ol aria-label="My weeks, current week first" className="flex flex-col gap-2">
      {schedule.weeks.map((week, i) => {
        const cell = schedule.cells[i];
        if (!cell) return null;
        const view = cellView(cell);
        const when = weekWhen(week, currentMonday);
        const groups = schedule.projects
          .map((row) => ({
            project: row.project,
            bars: row.allocations.filter((bar) => minutesInWeek(bar, week) > 0),
          }))
          .filter((g) => g.bars.length > 0);
        const leave = schedule.leave.filter((l) => minutesInWeek(l, week) > 0);
        const names = [...new Set(leave.map(leaveName))];
        const away = view.away ? [view.away, ...names].join(' · ') : null;
        return (
          <li
            key={week}
            data-state={view.kind}
            aria-label={`W${isoWeek(week)}, ${weekRange(week)}: ${view.description}`}
            className={cn(
              'rounded-lg border border-border bg-background p-3',
              when === 'current' && 'border-foreground shadow-[inset_3px_0_0_var(--primary)]',
              when === 'past' && 'bg-muted/50',
              view.kind === 'overbooked' && 'bg-overload/[0.05]',
            )}
          >
            <div className="flex items-center gap-2 text-[13px] leading-5">
              <span className="num font-semibold">W{isoWeek(week)}</span>
              <span className="num text-muted-foreground">· {weekRange(week)}</span>
              {when === 'current' ? (
                <Badge className="ml-auto">This week</Badge>
              ) : when === 'past' ? (
                <Badge variant="secondary" className="ml-auto">
                  Past
                </Badge>
              ) : null}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <StateIcon kind={view.kind} className="size-4" />
              <span className="font-medium">{view.label}</span>
              <span className="num ml-auto text-base font-semibold">{view.figure}</span>
            </div>
            {view.note ? <div className="mt-0.5 text-xs font-medium">{view.note}</div> : null}
            <span
              aria-hidden="true"
              className="mt-2 block h-1 overflow-hidden rounded-full bg-muted"
            >
              <span
                className={cn(
                  'block h-full',
                  view.kind === 'overbooked' ? 'bg-overload' : 'bg-ring',
                )}
                style={{ width: `${view.fill}%` }}
              />
            </span>
            {away ? (
              <div className="mt-1.5 flex items-center gap-1.5 text-[13px] leading-5">
                <PlaneIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span>{away}</span>
              </div>
            ) : null}
            {groups.length > 0 ? (
              <ul
                aria-label="Allocations this week"
                className="mt-2 flex flex-col gap-1.5 border-t border-border pt-2"
              >
                {groups.map(({ project, bars }) => (
                  <ProjectGroup
                    key={project.id}
                    project={project}
                    total={`${hours(bars.reduce((sum, bar) => sum + minutesInWeek(bar, week), 0))}h`}
                    items={bars.map((bar) => ({
                      key: bar.id,
                      label: cardLabel(bar),
                      figure: `${hours(minutesInWeek(bar, week))}h`,
                    }))}
                  />
                ))}
              </ul>
            ) : (
              <p className="mt-2 border-t border-border pt-2 text-[13px] leading-5 text-muted-foreground">
                No allocations this week.
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
  // The phone stays read only (own-schedule-editing AC-14): say where changes are made.
  if (!schedule.canEdit) return cards;
  return (
    <div className="flex flex-col gap-2">
      {cards}
      <p className="text-xs text-muted-foreground">{PHONE_NOTE}</p>
    </div>
  );
}

/**
 * Every allocation in the window grouped by project (D-15), each with its title, start, end and
 * estimate (AC-16), then the own leave named with its type (AC-17). Read only.
 */
export function MyAllocations({
  schedule,
}: {
  schedule: Pick<MyScheduleByPerson, 'projects' | 'leave' | 'weeks' | 'canEdit'>;
}) {
  const empty = schedule.projects.length === 0 && schedule.leave.length === 0;
  return (
    <section aria-labelledby="my-allocations" className="flex flex-col gap-2">
      <h2 id="my-allocations" className="text-base font-semibold">
        My allocations
      </h2>
      {empty ? (
        <p className="text-sm text-muted-foreground">
          {schedule.weeks.length === 1
            ? 'No allocations this week.'
            : `No allocations in these ${schedule.weeks.length} weeks.`}
        </p>
      ) : (
        <div className="rounded-lg border border-border">
          <Table aria-label="My allocations by project">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Allocation</TableHead>
                <TableHead>Starts</TableHead>
                <TableHead>Ends</TableHead>
                <TableHead className="text-right">Estimate</TableHead>
                <TableHead className="text-right">In these weeks</TableHead>
              </TableRow>
            </TableHeader>
            {schedule.projects.map((row) => (
              <TableBody key={row.project.id} aria-label={row.project.name}>
                <TableRow className="bg-muted/50 hover:bg-muted/50">
                  <TableHead scope="rowgroup" colSpan={5} className="font-medium text-foreground">
                    <span className="flex min-w-0 items-center gap-2">
                      <Swatch project={row.project} />
                      <span className="truncate">{row.project.name}</span>
                      <TypeChip>{TYPE_LABEL[row.project.type]}</TypeChip>
                    </span>
                  </TableHead>
                </TableRow>
                {row.allocations.map((bar) => (
                  <TableRow key={bar.id}>
                    <TableCell>
                      <span className="flex min-w-0 items-center gap-2 pl-5">
                        {bar.title ? (
                          <span className="truncate">{bar.title}</span>
                        ) : (
                          <span className="text-muted-foreground">No title</span>
                        )}
                        {bar.needsAttention === true ? <TypeChip>Needs attention</TypeChip> : null}
                      </span>
                    </TableCell>
                    <TableCell className="num">{instantText(bar.startsAt)}</TableCell>
                    <TableCell className="num">{instantText(bar.endsAt)}</TableCell>
                    <TableCell className="num text-right">{estimateText(bar)}</TableCell>
                    <TableCell className="num text-right">{hours(windowMinutes(bar))}h</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            ))}
            {schedule.leave.length > 0 ? (
              <TableBody aria-label="Leave">
                <TableRow className="bg-muted/50 hover:bg-muted/50">
                  <TableHead scope="rowgroup" colSpan={5} className="font-medium text-foreground">
                    <span className="flex items-center gap-2">
                      <PlaneIcon aria-hidden="true" className="size-3.5" />
                      Leave
                    </span>
                  </TableHead>
                </TableRow>
                {schedule.leave.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell>
                      <span className="flex min-w-0 items-center gap-2 pl-5">
                        <Swatch project={null} />
                        <span className="truncate">{leaveName(l)}</span>
                        {l.project ? <TypeChip leave>{TYPE_LABEL[l.project.type]}</TypeChip> : null}
                      </span>
                    </TableCell>
                    <TableCell className="num">{dayName(l.startsOn)}</TableCell>
                    <TableCell className="num">{dayName(l.endsOn)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      Full working days
                    </TableCell>
                    <TableCell className="num text-right">{hours(windowMinutes(l))}h</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            ) : null}
          </Table>
        </div>
      )}
      {/* The desktop own schedule is changed on its grid when the viewer may (AC-14). */}
      {schedule.canEdit ? null : <p className="text-xs text-muted-foreground">{READ_ONLY_NOTE}</p>}
    </section>
  );
}

// ---------- days ----------

/** A day column's frame: the board's week cell, today tinted. */
const dayClass = (date: string, today: string) => cn(weekCellClass, date === today && currentTint);

/**
 * Desktop: the own schedule by day (schedule-daily-view AC-12) on the board's day table: the day
 * figures, then one row per project with its bars across the days they take, then the leave row
 * (D-15, AC-15). Read only: bars are plain blocks, not buttons. Each day header opens that day on
 * the own timeline (AC-30).
 */
export function MyDayGrid({ view, today }: { view: MyDayViewByPerson; today: string }) {
  if (view.canEdit) return <MyDayBoard view={view} today={today} />;
  const { row, days } = view;
  const dayOf = (date: string) => days.indexOf(date);
  const gapClass = (i: number) => dayClass(days[i] ?? '', today);
  const leave = row.leave
    .map((l) => {
      const inWindow = datesBetween(
        l.startsOn < view.from ? view.from : l.startsOn,
        l.endsOn > view.to ? view.to : l.endsOn,
      );
      return placeOn(l, inWindow.map(dayOf));
    })
    .filter(isPlaced);
  return (
    <DayTable
      data={{ from: view.from, to: view.to, days, rows: [] }}
      today={today}
      label="My schedule, one column per day"
      title="Days"
      count={days.length}
      dayHref={myTimelineHref}
    >
      <TableBody className={personGroupClass}>
        <MyDaySummaryRow row={row} view={view} today={today} />
        {row.projects.map((project) => (
          <BarRows
            key={project.project.id}
            header={<ProjectHeader project={project.project} />}
            placed={project.allocations
              .map((bar) =>
                placeOn(
                  bar,
                  bar.pieces.map((p) => dayOf(p.date)),
                ),
              )
              .filter(isPlaced)}
            count={days.length}
            columnKey={(i) => days[i] ?? String(i)}
            gapClassName={gapClass}
            itemKey={(bar) => bar.id}
            renderBar={(bar) => <WorkBar bar={bar} />}
          />
        ))}
        {leave.length === 0 ? null : (
          <BarRows
            header={<LeaveHeader />}
            placed={leave}
            count={days.length}
            columnKey={(i) => days[i] ?? String(i)}
            gapClassName={gapClass}
            itemKey={(l) => l.id}
            renderBar={(l) => <LeaveBlock leave={l} />}
          />
        )}
      </TableBody>
    </DayTable>
  );
}

/**
 * The own days as the day view draws one person (own-schedule-editing AC-01–AC-03, AC-05): the day
 * cells, where days from today on are selected to create, then the project rows at hour precision
 * with their bars in the shared gesture layer (ADR-0003), and the leave row, whose bars stay as
 * they are (AC-08, the route's editing context).
 */
function MyDayBoard({ view, today }: { view: MyDayViewByPerson; today: string }) {
  return (
    <DayTable
      data={{ from: view.from, to: view.to, days: view.days, rows: [view.row] }}
      today={today}
      label="My schedule, one column per day"
      title="Days"
      count={view.days.length}
      dayHref={myTimelineHref}
    >
      <DayPersonRows row={view.row} data={view} today={today} />
    </DayTable>
  );
}

/** The own day figures against daily capacity: the summary row above the project rows. */
function MyDaySummaryRow({
  row,
  view,
  today,
}: {
  row: DayViewPersonRow;
  view: MyDayViewByPerson;
  today: string;
}) {
  const name = row.employee.fullName;
  return (
    <TableRow className={rowClass}>
      <TableHead scope="row" className={cn(nameCellClass, 'align-top font-normal')}>
        <PersonName row={row} board={view} />
      </TableHead>
      {view.days.map((date, i) => {
        const cell = row.days[i];
        if (!cell) return <TableCell key={date} className={dayClass(date, today)} />;
        const day = dayCellView(cell);
        return (
          <TableCell
            key={date}
            aria-label={`${name}, ${dayName(date)}: ${day.description}`}
            className={cn(dayClass(date, today), cellTone(day.kind))}
          >
            <DayCellContent view={day} />
          </TableCell>
        );
      })}
    </TableRow>
  );
}

/**
 * Phone (390 px): one card per day, top to bottom (PRD §6 Device support, AC-12): the day's state
 * and figure against its capacity, the own leave type, «+4h over» on an overbooked day, and the
 * day's work grouped by project, each piece with its time, title (AC-16) and hours. Read only; the
 * day's name opens it on the own timeline (AC-30).
 */
export function MyDayCards({ view, today }: { view: MyDayViewByPerson; today: string }) {
  const { row } = view;
  return (
    <section aria-label="My days" className="flex flex-col gap-2">
      <ol
        aria-label={view.days.length === 7 ? 'My days, Monday to Sunday' : 'My days, in date order'}
        className="flex flex-col gap-2"
      >
        {view.days.map((date, i) => {
          const cell = row.days[i];
          if (!cell) return null;
          const day = dayCellView(cell);
          const leave = day.away ? row.leave.find((l) => covers(l, date)) : undefined;
          const awayName = day.away ? (leave ? leaveName(leave) : 'Away') : null;
          const figure = day.away
            ? day.figure.startsWith('Away · ')
              ? day.figure.slice('Away · '.length)
              : ''
            : day.figure;
          const state = day.kind === 'away' ? `Away · ${awayName}` : day.label;
          const groups = row.projects
            .map((project) => ({ project: project.project, items: projectDay(project, date) }))
            .filter((g) => g.items.length > 0);
          const quiet = day.kind === 'non-working' || day.kind === 'free';
          return (
            <li
              key={date}
              data-state={day.kind}
              aria-label={`${dayName(date)}: ${day.description}${awayName && leave ? `, ${awayName}` : ''}`}
              className={cn(
                'rounded-lg border border-border bg-background p-3',
                date === today && 'border-foreground shadow-[inset_3px_0_0_var(--primary)]',
                date < today && 'bg-muted/50',
                day.kind === 'overbooked' && 'bg-overload/[0.05]',
              )}
            >
              <div className="flex items-center gap-2 text-[13px] leading-5">
                <Link
                  to={myTimelineHref(date)}
                  aria-label={`${dayName(date)}, open the timeline`}
                  className="num rounded-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
                >
                  {dayName(date)}
                </Link>
                {date === today ? (
                  <Badge>Today</Badge>
                ) : date < today ? (
                  <Badge variant="secondary">Past</Badge>
                ) : null}
                {figure ? (
                  <span className="num ml-auto text-base font-semibold">{figure}</span>
                ) : null}
              </div>
              <div
                className={cn(
                  'mt-1 flex items-center gap-2 text-[13px] leading-5',
                  quiet && 'text-muted-foreground',
                )}
              >
                <StateIcon kind={day.kind} className="size-4" />
                <span className="font-medium">{state}</span>
                {day.note ? (
                  <span className="num ml-auto text-xs font-medium">{day.note}</span>
                ) : null}
              </div>
              {day.timeOverlap ? (
                <div
                  data-mark="booked-twice"
                  className="mt-1 flex items-center gap-1.5 text-[13px] leading-5 font-medium"
                >
                  <Layers2Icon aria-hidden="true" className="size-3.5 shrink-0" />
                  Booked twice
                </div>
              ) : null}
              {day.away && day.kind !== 'away' ? (
                <div className="mt-1 flex items-center gap-1.5 text-[13px] leading-5">
                  <PlaneIcon aria-hidden="true" className="size-3.5 shrink-0" />
                  <span>Away · {awayName}</span>
                </div>
              ) : null}
              {groups.length > 0 ? (
                <ul
                  aria-label="Allocations this day"
                  className="mt-2 flex flex-col gap-1.5 border-t border-border pt-2"
                >
                  {groups.map(({ project, items }) => (
                    <ProjectGroup
                      key={project.id}
                      project={project}
                      total={`${halfHours(items.reduce((sum, { piece }) => sum + pieceMinutes(piece), 0))}h`}
                      items={items.map(({ bar, piece }) => ({
                        key: `${bar.id}-${piece.startMinute}`,
                        detail: timeSpanText(piece),
                        label: bar.title ?? '',
                        figure: `${halfHours(pieceMinutes(piece))}h`,
                      }))}
                    />
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-muted-foreground">{phoneNote(view.canEdit)}</p>
    </section>
  );
}

/** AC-18: the login is not linked to an employee record. */
export function NotSetUp() {
  return (
    <div className="mx-auto my-24 flex max-w-sm flex-col items-center gap-3 px-4 text-center max-sm:my-12">
      <span
        aria-hidden="true"
        className="grid size-10 place-items-center rounded-full border border-border text-muted-foreground"
      >
        <UserXIcon className="size-5" />
      </span>
      <p>
        You’re not set up as a resource yet. Someone who manages employee records can link your
        login.
      </p>
    </div>
  );
}
