import type { DayViewRow } from '@arv/contracts/scheduling';
import { ClockIcon, PlaneIcon } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import { TYPE_LABEL } from '../board';
import {
  barsOf,
  type DayGridData,
  type DayProjectGroup,
  type DayTeamGroup,
  dayCellView,
  dayName,
  groupDaysByProject,
  groupDaysByTeam,
  lanePieces,
  lanesOf,
  weekdayIndex,
  weekMark,
} from '../day-view';
import { dayColumnsScale } from '../gesture';
import { Swatch } from './board-by-project';
import { cellTone, OverCount, TypeChip } from './board-cell';
import {
  currentTint,
  ExpandToggle,
  groupCellClass,
  groupNameClass,
  nameCellClass,
  PersonName,
  rowClass,
  weekCellClass,
} from './board-grid';
import { DayBar } from './day-bar';
import { DayCellContent, DayFigure } from './day-cell';
import { DaySelectCell, DaySelectionScope } from './day-selection';
import { GestureScope } from './gesture-island';

/** A day column's frame: the board's week cell, today tinted. */
const dayClass = (date: string, today: string) => cn(weekCellClass, date === today && currentTint);

/** Day columns narrow from 72px (1–2 weeks) to 48px (3–4 weeks): figures only, bars truncate. */
const dayWidth = (days: number) => (days > 14 ? 48 : 72);

/**
 * The day view's table (AC-01): a sticky name column and sticky day header, one column per day.
 * The header marks each ISO week's Monday («W47»), today and the weekend.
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
  data: DayGridData;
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
  // The gesture layer's time scale (schedule-effort-allocations ADR-0003): one column per day,
  // stepping one working day until the week view moves to its hour step (T17). The day headers
  // measure the columns at the moment of each pointer move, so scrolling is followed.
  const scale = useMemo(
    () =>
      dayColumnsScale({
        scale: 'week',
        days: data.days,
        weeks: Math.max(1, Math.ceil(data.days.length / 7)),
        columns: () => {
          const first = table.current?.querySelector('thead th[scope="col"]');
          const rect = first?.getBoundingClientRect();
          return rect ? { left: rect.left, width: rect.width } : null;
        },
      }),
    [data.days],
  );
  return (
    <table
      ref={table}
      aria-label={label}
      className="w-full table-fixed border-separate border-spacing-0 text-sm"
      style={{
        minWidth: `calc(var(--namew) + ${data.days.length * dayWidth(data.days.length)}px)`,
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
          <TableHead className="sticky top-0 left-0 z-20 h-14 border-r border-b border-border bg-background px-3 text-xs font-normal text-muted-foreground">
            <span className="flex items-center justify-between">
              <span>{title}</span>
              <span className="num">{count}</span>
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
                  'sticky top-0 z-10 h-14 overflow-hidden border-b border-l border-border bg-background px-1.5 text-xs leading-4 font-normal',
                  mark && 'border-l-foreground/30',
                  date === today && cn(currentTint, 'shadow-[inset_0_2px_0_var(--primary)]'),
                )}
              >
                <span className="flex flex-col">
                  <span className="num font-medium text-muted-foreground">{mark ?? '\u00a0'}</span>
                  {dayHref ? (
                    <Link
                      to={dayHref(date)}
                      aria-label={`${dayName(date)}, open the timeline`}
                      className={cn(
                        'num w-max rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30',
                        weekend ? 'text-muted-foreground' : 'font-medium',
                      )}
                    >
                      {dayName(date).split(' ').slice(0, 2).join(' ')}
                    </Link>
                  ) : (
                    <span className={cn('num', weekend ? 'text-muted-foreground' : 'font-medium')}>
                      {dayName(date).split(' ').slice(0, 2).join(' ')}
                    </span>
                  )}
                  {date === today ? (
                    <span className="inline-flex items-center gap-1">
                      <ClockIcon aria-hidden="true" className="size-3" />
                      Today
                    </span>
                  ) : null}
                </span>
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <DaySelectionScope>
        <GestureScope scale={scale}>{children}</GestureScope>
      </DaySelectionScope>
    </table>
  );
}

/**
 * One resource on the day view: a row of day cells, then one row per lane of allocation bars
 * (overlapping allocations stack). The name cell spans them all.
 */
export function DayPersonRows({
  row,
  data,
  today,
}: {
  row: DayViewRow;
  data: DayGridData;
  today: string;
}) {
  const name = row.employee.fullName;
  const lanes = lanesOf(barsOf(row, data));
  const target = {
    key: row.employee.id,
    employeeId: row.employee.id,
    employeeName: name,
    projectId: null,
  };
  const firstDate = data.days.find((d) => d >= today);
  return (
    <>
      <TableRow className={rowClass}>
        <TableHead
          scope="row"
          rowSpan={1 + lanes.length}
          className={cn(nameCellClass, 'align-top font-normal')}
        >
          <PersonName row={row} board={data} />
        </TableHead>
        {data.days.map((date, i) => {
          const cell = row.days[i];
          if (!cell) return <TableCell key={date} className={dayClass(date, today)} />;
          const view = dayCellView(cell);
          return (
            <TableCell
              key={date}
              aria-label={`${name}, ${dayName(date)}: ${view.description}`}
              className={cn(dayClass(date, today), cellTone(view.kind))}
            >
              <DayCellContent view={view} />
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
      {lanes.map((lane, l) => (
        <TableRow
          // Lanes have no identity of their own beyond their place under the row.
          // biome-ignore lint/suspicious/noArrayIndexKey: a lane is its position
          key={l}
          className={rowClass}
        >
          {lanePieces(lane, data.days.length).map((piece) =>
            piece.kind === 'gap' ? (
              <TableCell
                key={data.days[piece.index]}
                className={cn(
                  dayClass(data.days[piece.index] ?? '', today),
                  'h-8 border-b-border/40',
                )}
              />
            ) : (
              <TableCell
                key={piece.bar.allocation.id}
                colSpan={piece.bar.span}
                className={cn(weekCellClass, 'h-8 border-b-border/40 px-0.5 py-1')}
              >
                <DayBar bar={piece.bar} row={row} gestures />
              </TableCell>
            ),
          )}
        </TableRow>
      ))}
    </>
  );
}

function DayTeamRows({
  group,
  data,
  today,
}: {
  group: DayTeamGroup;
  data: DayGridData;
  today: string;
}) {
  const [open, setOpen] = useState(true);
  return (
    <TableBody className="[&_tr:last-child]:border-b-0">
      <TableRow className={rowClass}>
        <TableHead scope="rowgroup" className={cn(groupNameClass, 'font-normal')}>
          <div className="flex h-9 min-w-0 items-center gap-2 pr-3 pl-2">
            <ExpandToggle
              open={open}
              label={`team ${group.name}`}
              onToggle={() => setOpen(!open)}
            />
            <span className="truncate font-semibold">{group.name}</span>
            <span className="shrink-0 text-muted-foreground">
              {group.rows.length} {group.rows.length === 1 ? 'person' : 'people'}
            </span>
          </div>
        </TableHead>
        {group.totals.map((total, i) => (
          <TableCell
            key={data.days[i]}
            title={total.title}
            className={cn(groupCellClass, 'px-1.5')}
          >
            <span className="flex min-w-0 flex-col">
              <span className="num truncate">{total.figure}</span>
              {total.over > 0 ? <OverCount over={total.over} /> : null}
            </span>
          </TableCell>
        ))}
      </TableRow>
      {open
        ? group.rows.map((row) => (
            <DayPersonRows key={row.employee.id} row={row} data={data} today={today} />
          ))
        : null}
    </TableBody>
  );
}

/**
 * The day view by people (AC-01): resources grouped by team with each team's daily total; per
 * resource their day cells and their allocations as bars across the days they cover.
 */
export function PeopleDayGrid({
  data,
  today,
  dayHref,
}: {
  data: DayGridData;
  today: string;
  dayHref?: (date: string) => string;
}) {
  return (
    <DayTable
      data={data}
      today={today}
      dayHref={dayHref}
      label="Team schedule, one column per day"
      title="People"
      count={data.rows.length}
    >
      {groupDaysByTeam(data).map((group) => (
        <DayTeamRows key={group.name} group={group} data={data} today={today} />
      ))}
    </DayTable>
  );
}

function DayProjectRows({
  group,
  data,
  today,
}: {
  group: DayProjectGroup;
  data: DayGridData;
  today: string;
}) {
  const [open, setOpen] = useState(true);
  return (
    <TableBody className="[&_tr:last-child]:border-b-0">
      <TableRow className={rowClass}>
        <TableHead scope="rowgroup" className={cn(groupNameClass, 'font-normal')}>
          <div className="flex h-9 min-w-0 items-center gap-2 pr-3 pl-2">
            <ExpandToggle
              open={open}
              label={`${group.name} people`}
              onToggle={() => setOpen(!open)}
            />
            <Swatch group={group} />
            <span className="truncate font-semibold">{group.name}</span>
            {group.type ? <TypeChip leave={group.leave}>{TYPE_LABEL[group.type]}</TypeChip> : null}
            <span className="shrink-0 text-muted-foreground">
              {group.rows.length} {group.rows.length === 1 ? 'person' : 'people'}
            </span>
          </div>
        </TableHead>
        {group.totals.map((total, i) => {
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
              className={cn(groupCellClass, 'num px-1.5')}
            >
              {total}
            </TableCell>
          );
        })}
      </TableRow>
      {open
        ? group.rows.map(({ row, cells }) => (
            <DayProjectPersonRow
              key={row.employee.id}
              group={group}
              row={row}
              cells={cells}
              data={data}
              today={today}
            />
          ))
        : null}
    </TableBody>
  );
}

/** A resource under a project: their hours on it per day; selecting days prefills the project. */
function DayProjectPersonRow({
  group,
  row,
  cells,
  data,
  today,
}: DayProjectGroup['rows'][number] & {
  group: DayProjectGroup;
  data: DayGridData;
  today: string;
}) {
  const target = {
    key: `${group.key}:${row.employee.id}`,
    employeeId: row.employee.id,
    employeeName: row.employee.fullName,
    projectId: group.type === null ? null : group.key,
  };
  const firstDate = data.days.find((d) => d >= today);
  return (
    <TableRow className={rowClass}>
      <TableHead scope="row" className={cn(nameCellClass, 'font-normal')}>
        <PersonName row={row} board={data} />
      </TableHead>
      {cells.map((cell, i) => {
        const date = data.days[i] ?? '';
        const has = cell.hours !== null || cell.away;
        const what = cell.away ? 'away' : `${cell.hours}h`;
        const description = has
          ? `${group.name} ${what}, whole day ${cell.day.description}`
          : cell.day.description;
        return (
          <TableCell
            key={date}
            data-state={has ? cell.day.kind : undefined}
            aria-label={
              has ? `${row.employee.fullName}, ${dayName(date)}: ${description}` : undefined
            }
            className={cn(dayClass(date, today), 'p-1')}
          >
            {cell.away ? (
              <span className="inline-flex h-6 max-w-full items-center gap-1 rounded-sm border border-dashed border-ring bg-muted/50 px-1.5 text-xs font-medium">
                <PlaneIcon aria-hidden="true" className="size-3 shrink-0" />
                <span className="truncate">Away</span>
              </span>
            ) : cell.hours !== null ? (
              <span className="flex min-w-0 flex-col gap-0.5">
                <span
                  className="project-block num flex h-6 items-center pr-1.5 pl-1 text-[13px] font-medium"
                  style={projectColorStyle(group.key)}
                >
                  {cell.hours}
                </span>
                <DayFigure view={cell.day} />
              </span>
            ) : null}
            <DaySelectCell
              target={target}
              date={date}
              firstDate={firstDate}
              days={row.days}
              description={description}
            />
          </TableCell>
        );
      })}
    </TableRow>
  );
}

/**
 * The day view by project (AC-01b): the same response regrouped — each project with its daily
 * total (leave excluded), and per resource their hours on it next to their whole-day figure.
 * Rows come redacted, so leave a viewer may not name sits in one «Away» group (AC-05).
 */
export function ProjectDayGrid({
  data,
  today,
  dayHref,
}: {
  data: DayGridData;
  today: string;
  dayHref?: (date: string) => string;
}) {
  const groups = groupDaysByProject(data);
  return (
    <DayTable
      data={data}
      today={today}
      dayHref={dayHref}
      label="Schedule by project, one column per day"
      title="Projects"
      count={groups.length}
    >
      {groups.map((group) => (
        <DayProjectRows key={group.key} group={group} data={data} today={today} />
      ))}
    </DayTable>
  );
}
