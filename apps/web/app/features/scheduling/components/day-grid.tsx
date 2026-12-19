import type {
  AllocationBar,
  DayCell,
  DayViewByPerson,
  DayViewPersonRow,
  LeaveBar,
} from '@arv/contracts/scheduling';
import { PlaneIcon } from 'lucide-react';
import { createContext, type ReactNode, useContext, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { cn } from '~/shared/lib/utils';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import {
  dayLanes,
  groupByProject,
  type Membership,
  type ProjectGroup,
  type ProjectGroupRow,
} from '../board';
import {
  clockDayScale,
  type DayGridData,
  type DayScale,
  type DayTeamGroup,
  dayCellView,
  dayName,
  dayPosition,
  gridDayScale,
  groupDaysByTeam,
  hourOverflowShare,
  hourPlace,
  offHoursBackground,
  projectDaysMinutes,
  projectDayTotals,
  USUAL_DAY_SCALE,
  weekdayIndex,
  weekMark,
} from '../day-view';
import { dayColumnsScale, type Instant, type TimeScale } from '../gesture';
import { ProjectGroupName } from './board-by-project';
import { cellTone, OverCount } from './board-cell';
import {
  currentTint,
  GroupFold,
  groupCellClass,
  groupNameClass,
  nameCellClass,
  PersonName,
  personGroupClass,
  rowClass,
  SubRowLabel,
  usePersonFold,
  weekCellClass,
} from './board-grid';
import { DayLeaveBar, DayWorkBar } from './day-bar';
import { DayCellContent } from './day-cell';
import { DaySelectCell, DaySelectionScope } from './day-selection';
import { FoldAllButton, FoldAllProvider, useFold, useFoldAll } from './fold-all';
import { GestureScope } from './gesture-island';
import { NameSearchField, NoMatchRow, useNameSearch, useSearched } from './name-search';
import { FactStrip, NowLine, useNow } from './now';
import { type OutlinePlace, StepOutlines } from './step-outlines';
import {
  stickyColumnShadow,
  stickyGroup,
  stickyHeadShadow,
  useStickyShadows,
} from './sticky-shadows';

/** A day column's frame: the board's week cell, today tinted. */
const dayClass = (date: string, today: string) => cn(weekCellClass, date === today && currentTint);

/**
 * Day columns are at least 160px (S-2): weeks scroll sideways rather than narrow. Since
 * planner-tracker D-07 a column is the whole day and its working window takes 60 % of it, about
 * 96px. A 3 h bar is then about 32px, which leaves room to grab it between the link mark (its
 * first 12px) and the resize handle (its last 6px). Evenings and nights share the other 64px.
 */
const DAY_WIDTH = 160;

/** The day columns and the grid's one day scale (T17; planner-tracker D-07). */
type DayColumns = {
  readonly days: ReadonlyArray<string>;
  readonly weeks: number;
  /** Every day 00:00–24:00, the same for every row: the grid's window wide, the rest narrower. */
  readonly scale: DayScale;
  /** The first day column's left edge and width, at call time (it follows scroll). */
  readonly columns: () => { readonly left: number; readonly width: number } | null;
};

const DayColumnsContext = createContext<DayColumns | null>(null);

/**
 * A day's date in the header: today's highlighted (owner, 2026-12-19, after the first design: no
 * «Today» label), a weekend's quiet.
 */
const dateClass = (date: string, today: string, weekend: boolean) =>
  date === today
    ? 'bg-primary px-1 font-medium text-primary-foreground'
    : weekend
      ? 'text-muted-foreground'
      : 'font-medium';

/**
 * The day view's table (AC-01): a sticky name column and sticky day header, one column per day.
 * The header marks each ISO week's Monday («W47»), today and the weekend. The rows sit in the
 * shared gesture layer (schedule-effort-allocations ADR-0003) at the hour step (`day`, T17); every
 * day is 00:00–24:00 on the grid's one scale (`gridDayScale`, planner-tracker D-07), whose window
 * is the widest part of a column.
 */
export function DayTable({
  data,
  today,
  label,
  title,
  count,
  dayHref,
  children,
}: {
  /** The window: a day view's answer, or the own schedule's days. */
  data: Pick<DayGridData, 'from' | 'to' | 'days'> & {
    readonly rows: ReadonlyArray<{ readonly days: ReadonlyArray<DayCell> }>;
  };
  /** Today's date, tinted like the board's current week. */
  today: string;
  label: string;
  title: string;
  count: number;
  /** Each day header links to that day's timeline (schedule-daily-view AC-21), when given. */
  dayHref?: (date: string) => string;
  children: React.ReactNode;
}) {
  const table = useRef<HTMLTableElement>(null);
  useStickyShadows(table);
  // Who is folded: the header's «Collapse all» folds every person, or every project by project.
  const folds = useFoldAll();
  // The name column's search makes the header taller for its field.
  const searching = useNameSearch() !== null;
  // The day headers measure the columns at the moment of each pointer move, so scrolling is
  // followed. The grid's own scale (whole days per cell) is the step and window of the outcome
  // table; bars draw and aim through their row's scale.
  const columns = useMemo<DayColumns>(
    () => ({
      days: data.days,
      weeks: Math.max(1, Math.ceil(data.days.length / 7)),
      scale: gridDayScale(data.rows),
      columns: () => {
        const first = table.current?.querySelector('thead th[scope="col"]');
        const rect = first?.getBoundingClientRect();
        return rect ? { left: rect.left, width: rect.width } : null;
      },
    }),
    [data.days, data.rows],
  );
  const scale = useMemo(
    () =>
      dayColumnsScale({
        scale: 'day',
        days: columns.days,
        weeks: columns.weeks,
        columns: columns.columns,
      }),
    [columns],
  );
  return (
    <table
      ref={table}
      aria-label={label}
      className={cn('w-full table-fixed border-separate border-spacing-0 text-sm', stickyGroup)}
      style={{
        minWidth: `calc(var(--namew) + ${data.days.length * DAY_WIDTH}px)`,
      }}
    >
      <colgroup>
        <col style={{ width: 'var(--namew)' }} />
        {data.days.map((date) => (
          <col key={date} />
        ))}
      </colgroup>
      <TableHeader className="[&_tr]:border-b-0">
        <TableRow className={rowClass}>
          <TableHead
            className={cn(
              searching ? 'h-16' : 'h-14',
              'sticky top-0 left-0 z-20 border-r border-b border-border bg-background px-3 text-xs font-normal text-muted-foreground',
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
          {data.days.map((date, i) => {
            const mark = weekMark(date, i);
            const weekend = weekdayIndex(date) >= 5;
            return (
              <TableHead
                key={date}
                scope="col"
                title={`${dayName(date)} ${date.slice(0, 4)}${date === today ? ' · Today' : ''}`}
                className={cn(
                  searching ? 'h-16' : 'h-14',
                  'sticky top-0 z-10 border-b border-l border-border bg-background px-1.5 text-xs leading-4 font-normal',
                  stickyHeadShadow,
                  mark && 'border-l-foreground/30',
                  date === today && currentTint,
                )}
              >
                <span className="flex min-w-0 flex-col overflow-hidden">
                  <span className="num font-medium text-muted-foreground">{mark ?? ' '}</span>
                  {dayHref ? (
                    <Link
                      to={dayHref(date)}
                      aria-label={`${dayName(date)}, open the timeline`}
                      aria-current={date === today ? 'date' : undefined}
                      className={cn(
                        'num w-max rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30',
                        dateClass(date, today, weekend),
                      )}
                    >
                      {dayName(date).split(' ').slice(0, 2).join(' ')}
                    </Link>
                  ) : (
                    <span
                      aria-current={date === today ? 'date' : undefined}
                      className={cn('num w-max rounded-sm', dateClass(date, today, weekend))}
                    >
                      {dayName(date).split(' ').slice(0, 2).join(' ')}
                    </span>
                  )}
                </span>
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <DayColumnsContext.Provider value={columns}>
        <DaySelectionScope>
          <FoldAllProvider value={folds.value}>
            <GestureScope scale={scale}>{children}</GestureScope>
          </FoldAllProvider>
        </DaySelectionScope>
      </DayColumnsContext.Provider>
    </table>
  );
}

// ---------- project rows (schedule-effort-allocations D-15, AC-14; T17) ----------

type HourPlace = { readonly start: number; readonly span: number };
type Placed<T> = { readonly item: T; readonly place: HourPlace };

const isPlaced = <T,>(p: { readonly item: T; readonly place: HourPlace | null }): p is Placed<T> =>
  p.place !== null;

/** The window's day an hour position falls on (a bar's first day shown). */
const dayAt = (days: ReadonlyArray<string>, position: number) =>
  days[Math.min(days.length - 1, Math.max(0, Math.floor(position)))] ?? '';

/** Where a gesture step's outline goes on a row (AC-09): its span at hour precision, as bars are. */
const outlinePlace =
  (days: ReadonlyArray<string>, position: (at: Instant) => number): OutlinePlace =>
  (span) => {
    const place = hourPlace(position, span);
    return place
      ? {
          left: `${(place.start / days.length) * 100}%`,
          width: `${(place.span / days.length) * 100}%`,
        }
      : null;
  };

/** A work row's gesture step outlines: whose row, which project, and where a span lies. */
type RowOutlines = {
  readonly employeeId: string;
  readonly projectId: string;
  readonly place: OutlinePlace;
};

/**
 * One row under a person (D-15): its header, then one cell across every day with the bars placed
 * at hour precision — each day cell is 00:00–24:00 on the grid's one scale (planner-tracker D-07),
 * the hours outside the window shaded. Bars that share time (old date-range rows) stack in
 * lanes under the one header; a row with no bar still shows (the leave row).
 *
 * With `dayCell` the row keeps a real cell per day (the by-project rows, T19, where days are
 * selected to create): the first lane's cells hold what `dayCell` gives, and the bars lie over the
 * cells in a layer anchored in the first day cell and as wide as all of them.
 */
function DayBarRows<T>({
  label,
  header,
  placed,
  days,
  today,
  itemKey,
  renderBar,
  dayCell,
  outlines,
  facts,
}: {
  /** The row's name, «Olena Kovalenko · Atlas CRM». */
  label: string;
  header: React.ReactNode;
  placed: ReadonlyArray<Placed<T>>;
  days: ReadonlyArray<string>;
  today: string;
  itemKey: (item: T) => string;
  renderBar: (item: T, place: HourPlace) => React.ReactNode;
  /** A day cell's own content, such as its selection layer. */
  dayCell?: (date: string) => React.ReactNode;
  /** A work row: the gesture step's outlines (AC-09), over the first lane. */
  outlines?: RowOutlines | undefined;
  /** A work row: its bars' logged time (D-09), a strip under the first lane's bars. */
  facts?: ReadonlyArray<AllocationBar> | undefined;
}) {
  const lanes = dayLanes(placed);
  const rows = lanes.length > 0 ? lanes : [[]];
  const dayScale = useDayScale();
  const offHours = { backgroundImage: offHoursBackground(dayScale) };
  const outlined = outlines ? <StepOutlines {...outlines} className="top-1.5 h-9" /> : null;
  const position = dayPosition(days, dayScale);
  // Under the bars' face (36 px from 6 px), 42–46 px: the logged time, at the hours it was logged.
  const factStrip = facts ? (
    <FactStrip
      bars={facts}
      className="top-[42px] h-1"
      place={(piece) => {
        const at = hourPlace(position, {
          startsAt: { date: piece.date, minute: piece.startMinute },
          endsAt: { date: piece.date, minute: piece.endMinute },
        });
        return at
          ? {
              left: `${(at.start / days.length) * 100}%`,
              width: `${(at.span / days.length) * 100}%`,
            }
          : null;
      }}
    />
  ) : null;
  const barsOf = (lane: ReadonlyArray<Placed<T>>) =>
    lane.map(({ item, place }) => (
      <div
        key={itemKey(item)}
        data-place={`${place.start.toFixed(3)}+${place.span.toFixed(3)}`}
        // At least 8px: a short bar (an hour at night on the one day scale) stays a visible
        // stripe, not swallowed by its padding.
        // A size container: a bar too narrow for words is a stripe (its title keeps them).
        className="@container pointer-events-auto absolute top-0 h-12 min-w-2 px-0.5"
        style={{
          left: `${(place.start / days.length) * 100}%`,
          width: `${(place.span / days.length) * 100}%`,
        }}
      >
        {renderBar(item, place)}
      </div>
    ));
  if (dayCell) {
    return (
      <>
        {rows.map((lane, l) => (
          <TableRow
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
            {days.map((date, i) => (
              <TableCell
                key={date}
                className={cn(
                  'relative border-b border-l border-b-border/40 border-l-border/60 p-0 whitespace-normal',
                  // The first lane is tall enough to leave a 24 px strip under its bars to select days
                  // in (WCAG 2.5.8 target size); the bars lie over its top.
                  l === 0 ? 'h-18' : 'h-12',
                  weekMark(date, i) && i > 0 && 'border-l-foreground/30',
                  date === today && currentTint,
                )}
                style={offHours}
              >
                {l === 0 ? dayCell(date) : null}
                {/* The «now» line in today's own cell, as in every other row (planner-tracker D-08):
                  placed across the row it drifted by the cells' borders, 1px a day. */}
                <NowInDay days={days} date={date} />
                {i === 0 ? (
                  // Above the cells' selection buttons (z-[1]); its empty parts let the pointer through.
                  <div
                    className="pointer-events-none absolute inset-y-0 left-0 z-[2]"
                    style={{ width: `${days.length * 100}%` }}
                  >
                    {barsOf(lane)}
                    {l === 0 ? outlined : null}
                    {l === 0 ? factStrip : null}
                  </div>
                ) : null}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </>
    );
  }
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
            colSpan={days.length}
            className="relative h-12 border-b border-b-border/40 p-0 whitespace-normal"
          >
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex">
              {days.map((date, i) => (
                <span
                  key={date}
                  className={cn(
                    'relative h-full flex-1 border-l border-l-border/60',
                    weekMark(date, i) && i > 0 && 'border-l-foreground/30',
                    date === today && currentTint,
                  )}
                  style={offHours}
                >
                  <NowInDay days={days} date={date} />
                </span>
              ))}
            </span>
            <div className="relative h-12">
              {barsOf(lane)}
              {l === 0 ? outlined : null}
              {l === 0 ? factStrip : null}
            </div>
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}

/**
 * The «now» line in today's cell of a row with a cell per day (a person's summary, a team's or a
 * project's header): where the bar rows draw it, so it runs unbroken down the table (as on the
 * day timeline, owner 2026-12-18), over the border under the row too. Nothing on other days.
 */
function NowInDay({ days, date }: { days: ReadonlyArray<string>; date: string }) {
  const now = useNow();
  const dayScale = useDayScale();
  if (now === null || now.date !== date) return null;
  const index = days.indexOf(date);
  if (index < 0) return null;
  const share = dayPosition(days, dayScale)(now) - index;
  return <NowLine left={`${share * 100}%`} className="-bottom-px" />;
}

/** A leave bar's whole days as a span: midnight to midnight (D-11). */
const leaveSpan = (l: LeaveBar) => ({
  startsAt: { date: l.startsOn, minute: 0 } satisfies Instant,
  endsAt: { date: l.endsOn, minute: 1440 } satisfies Instant,
});

/** The gesture scale of a row's bars: the grid's one day scale (null outside a day table). */
function useRowScale(): TimeScale | undefined {
  const columns = useContext(DayColumnsContext);
  return useMemo(() => (columns ? clockDayScale(columns) : undefined), [columns]);
}

/** The grid's one day scale (planner-tracker D-07); 09:00–18:00 outside a day table. */
function useDayScale(): DayScale {
  return useContext(DayColumnsContext)?.scale ?? USUAL_DAY_SCALE;
}

/**
 * One resource on the day view (D-15, AC-14): the summary row of day cells (each day against
 * capacity, its state in text and icon; select days here to create), then one row per project with
 * its bars at hour precision, then the leave row when the person has leave in the window (S-4).
 * Always expanded.
 */
export function DayPersonRows({
  row,
  data,
  today,
}: {
  row: DayViewPersonRow;
  data: Pick<DayViewByPerson, 'days' | 'to'>;
  today: string;
}) {
  const name = row.employee.fullName;
  const { days } = data;
  const scale = useRowScale();
  const dayScale = useDayScale();
  const position = useMemo(() => dayPosition(days, dayScale), [days, dayScale]);
  const leave = row.leave
    .map((l) => ({ item: l, place: hourPlace(position, leaveSpan(l)) }))
    .filter(isPlaced);
  const target = {
    key: row.employee.id,
    employeeId: row.employee.id,
    employeeName: name,
    projectId: null,
    working: row,
  };
  const firstDate = days.find((d) => d >= today);
  const fold = usePersonFold(row.employee.id, row.projects.length + (leave.length > 0 ? 1 : 0));
  return (
    <TableBody data-person={row.employee.id} className={personGroupClass}>
      <TableRow className={rowClass}>
        <TableHead scope="row" className={cn(nameCellClass, 'font-normal')}>
          <PersonName row={row} board={data} fold={fold.fold} />
        </TableHead>
        {days.map((date, i) => {
          const cell = row.days[i];
          if (!cell)
            return (
              <TableCell key={date} className={dayClass(date, today)}>
                <NowInDay days={days} date={date} />
              </TableCell>
            );
          const view = dayCellView(cell);
          return (
            <TableCell
              key={date}
              aria-label={`${name}, ${dayName(date)}: ${view.description}`}
              className={cn(dayClass(date, today), cellTone(view.kind))}
            >
              <DayCellContent view={view} />
              <NowInDay days={days} date={date} />
              <DaySelectCell
                target={target}
                date={date}
                firstDate={firstDate}
                days={row.days}
                description={view.description}
              />
            </TableCell>
          );
        })}
      </TableRow>
      {fold.open ? (
        <>
          {row.projects.map((projectRow) => (
            <DayBarRows
              key={projectRow.project.id}
              label={`${name} · ${projectRow.project.name}`}
              header={
                <SubRowLabel projectId={projectRow.project.id}>
                  {projectRow.project.name}
                </SubRowLabel>
              }
              placed={projectRow.allocations
                .map((bar) => ({ item: bar, place: hourPlace(position, bar) }))
                .filter(isPlaced)}
              days={days}
              today={today}
              itemKey={(bar) => bar.id}
              renderBar={(bar, place) => (
                <DayWorkBar
                  bar={bar}
                  row={row}
                  from={dayAt(days, place.start)}
                  to={data.to}
                  overflow={hourOverflowShare(position, bar)}
                  scale={scale}
                  position={position}
                />
              )}
              outlines={{
                employeeId: row.employee.id,
                projectId: projectRow.project.id,
                place: outlinePlace(days, position),
              }}
              facts={projectRow.allocations}
            />
          ))}
          {leave.length === 0 ? null : (
            <DayBarRows
              label={`${name} · Leave`}
              header={
                <SubRowLabel projectId={null}>
                  <PlaneIcon aria-hidden="true" className="size-3.5 shrink-0" />
                  Leave
                </SubRowLabel>
              }
              placed={leave}
              days={days}
              today={today}
              itemKey={(l) => l.id}
              renderBar={(l, place) => (
                <DayLeaveBar
                  leave={l}
                  row={row}
                  from={dayAt(days, place.start)}
                  to={data.to}
                  scale={scale}
                />
              )}
            />
          )}
        </>
      ) : null}
    </TableBody>
  );
}

function DayTeamRows({
  group,
  data,
  today,
}: {
  group: DayTeamGroup<DayViewPersonRow>;
  data: DayViewByPerson;
  today: string;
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
            <TableCell
              key={data.days[i]}
              title={total.title}
              className={cn(groupCellClass, 'relative px-1.5')}
            >
              <span className="flex min-w-0 flex-col">
                <span className="num truncate">{total.figure}</span>
                {total.over > 0 ? <OverCount over={total.over} /> : null}
              </span>
              <NowInDay days={data.days} date={data.days[i] ?? ''} />
            </TableCell>
          ))}
        </TableRow>
      </TableBody>
      {open
        ? group.rows.map((row) => (
            <DayPersonRows key={row.employee.id} row={row} data={data} today={today} />
          ))
        : null}
    </>
  );
}

/**
 * The day view by people (AC-01; schedule-effort-allocations D-15, AC-14): resources grouped by
 * team with each team's daily total; per resource the summary row of day cells, one row per project
 * with its bars at hour precision, and the leave row. Editors drag a bar to move its start, or its
 * right edge to change its estimate, by one working hour (ADR-0003, D-13), and select days in the
 * summary row to create an allocation from them (AC-13).
 */
export function PeopleDayGrid({
  data,
  today,
  dayHref,
}: {
  data: DayViewByPerson;
  today: string;
  dayHref?: (date: string) => string;
}) {
  const { shown } = useSearched(data.rows, (row) => row.employee.fullName);
  return (
    <DayTable
      data={data}
      today={today}
      dayHref={dayHref}
      label="Team schedule, one column per day"
      title="People"
      count={shown.length}
    >
      {shown.length === 0 && data.rows.length > 0 ? (
        <NoMatchRow what="people" colSpan={data.days.length + 1} />
      ) : (
        groupDaysByTeam({ ...data, rows: shown }).map((group) => (
          <DayTeamRows key={group.name} group={group} data={data} today={today} />
        ))
      )}
    </DayTable>
  );
}

function DayProjectRows({
  group,
  data,
  today,
}: {
  group: ProjectGroup<DayViewPersonRow>;
  data: DayViewByPerson;
  today: string;
}) {
  const { open, onToggle } = useFold(`project:${group.key}`, group.rows.length > 0);
  const totals = projectDayTotals(group, data.days);
  return (
    <TableBody className="[&_tr:last-child]:border-b-0">
      <TableRow className={rowClass}>
        <TableHead scope="rowgroup" className={cn(groupNameClass, 'font-normal')}>
          <ProjectGroupName
            group={group}
            open={open}
            onToggle={onToggle}
            minutes={projectDaysMinutes(group, data.days)}
          />
        </TableHead>
        {totals.map((total, i) => {
          const date = data.days[i] ?? '';
          return (
            <TableCell
              key={date}
              data-total={total}
              title={
                group.leave
                  ? `${group.name}, ${dayName(date)}: ${total || 'nobody away'} (not counted as work hours)`
                  : `${group.name}, ${dayName(date)}: ${total ? `${total}h` : '0h'} booked`
              }
              className={cn(groupCellClass, 'num relative px-1.5')}
            >
              {total}
              <NowInDay days={data.days} date={date} />
            </TableCell>
          );
        })}
      </TableRow>
      {open
        ? group.rows.map((r) => (
            <DayProjectPersonRow
              key={r.row.employee.id}
              group={group}
              {...r}
              data={data}
              today={today}
            />
          ))
        : null}
    </TableBody>
  );
}

/**
 * A person under a project (T19): their bars on it at hour precision on one row, dragged at the
 * hour step through their own working hours as on the day view by people (ADR-0003). A leave
 * group's row holds their whole-day leave bars, «Away» when redacted (AC-21). Selecting days on the
 * row opens «New allocation» (or leave) with the project prefilled, at the first day's working-day
 * start with the days' working hours as the estimate (AC-13).
 */
function DayProjectPersonRow({
  group,
  row,
  bars,
  leave,
  data,
  today,
}: ProjectGroupRow<DayViewPersonRow> & {
  group: ProjectGroup<DayViewPersonRow>;
  data: DayViewByPerson;
  today: string;
}) {
  const { days } = data;
  const name = row.employee.fullName;
  const scale = useRowScale();
  const dayScale = useDayScale();
  const position = useMemo(() => dayPosition(days, dayScale), [days, dayScale]);
  const target = {
    key: `${group.key}:${row.employee.id}`,
    employeeId: row.employee.id,
    employeeName: name,
    projectId: group.type === null ? null : group.key,
    working: row,
  };
  const firstDate = days.find((d) => d >= today);
  const dayCell = (date: string) => {
    const cell = row.days.find((c) => c.date === date);
    return (
      <DaySelectCell
        target={target}
        date={date}
        firstDate={firstDate}
        days={row.days}
        description={cell ? dayCellView(cell).description : dayName(date)}
      />
    );
  };
  const label = `${group.name} · ${name}`;
  const header = <PersonName row={row} board={data} showTeam />;
  return group.leave ? (
    <DayBarRows
      label={label}
      header={header}
      placed={leave
        .map((l) => ({ item: l, place: hourPlace(position, leaveSpan(l)) }))
        .filter(isPlaced)}
      days={days}
      today={today}
      itemKey={(l) => l.id}
      renderBar={(l, place) => (
        <DayLeaveBar
          leave={l}
          row={row}
          from={dayAt(days, place.start)}
          to={data.to}
          scale={scale}
        />
      )}
      dayCell={dayCell}
    />
  ) : (
    <DayBarRows
      label={label}
      header={header}
      placed={bars.map((bar) => ({ item: bar, place: hourPlace(position, bar) })).filter(isPlaced)}
      days={days}
      today={today}
      itemKey={(bar) => bar.id}
      renderBar={(bar, place) => (
        <DayWorkBar
          bar={bar}
          row={row}
          from={dayAt(days, place.start)}
          to={data.to}
          overflow={hourOverflowShare(position, bar)}
          scale={scale}
          position={position}
        />
      )}
      dayCell={dayCell}
      outlines={{
        employeeId: row.employee.id,
        projectId: group.key,
        place: outlinePlace(days, position),
      }}
      facts={bars}
    />
  );
}

/**
 * The day view by project (AC-01b; schedule-effort-allocations D-12, T19): the same person rows
 * regrouped — each project with its daily total (leave excluded), and per person their bars on it
 * at hour precision. Editors drag a bar to move its start, or its right edge to change its
 * estimate, by one working hour, as on the day view by people (ADR-0003). Rows come redacted, so
 * leave a viewer may not name sits in one «Away» group (AC-05, AC-21). With `membership`, each open
 * project also lists its members who are rows of the view, on empty rows when they have no work
 * there (own-schedule-editing T12, AC-15). No group at all shows `empty` instead of a bare table.
 */
export function ProjectDayGrid({
  data,
  today,
  dayHref,
  membership,
  empty = null,
}: {
  data: DayViewByPerson;
  today: string;
  dayHref?: (date: string) => string;
  membership?: Omit<Membership, 'from'>;
  empty?: ReactNode;
}) {
  const groups = groupByProject(
    data.rows,
    membership ? { ...membership, from: data.from } : undefined,
  );
  const { shown } = useSearched(groups, (group) => group.name);
  if (groups.length === 0) return empty;
  return (
    <DayTable
      data={data}
      today={today}
      dayHref={dayHref}
      label="Schedule by project, one column per day"
      title="Projects"
      count={shown.length}
    >
      {shown.length === 0 ? (
        <NoMatchRow what="projects" colSpan={data.days.length + 1} />
      ) : (
        shown.map((group) => (
          <DayProjectRows key={group.key} group={group} data={data} today={today} />
        ))
      )}
    </DayTable>
  );
}
