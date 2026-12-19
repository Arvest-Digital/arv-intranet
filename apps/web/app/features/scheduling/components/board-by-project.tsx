import type { BoardByPerson, BoardPersonRow } from '@arv/contracts/scheduling';
import type { ReactNode } from 'react';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { TableBody, TableCell, TableHead, TableRow } from '~/shared/ui/table';
import {
  groupByProject,
  hours,
  leavePlace,
  type Membership,
  type ProjectGroup,
  projectWeekTotals,
  projectWindowMinutes,
  TYPE_LABEL,
  weekName,
  windowDays,
  workPlace,
} from '../board';
import { TypeChip } from './board-cell';
import {
  BarRows,
  BoardTable,
  GroupFold,
  groupCellClass,
  groupNameClass,
  isPlaced,
  LeaveBlock,
  PersonName,
  rowClass,
  WorkBar,
} from './board-grid';
import { useFold } from './fold-all';
import { NoMatchRow, useSearched } from './name-search';

export function Swatch({ group }: { group: Pick<ProjectGroup, 'key' | 'leave'> }) {
  return group.leave ? (
    <span
      aria-hidden="true"
      className="size-3 shrink-0 rounded-[2px] border border-l-3 border-dashed border-ring bg-muted/50"
    />
  ) : (
    <span
      aria-hidden="true"
      className="project-block size-3 shrink-0 rounded-[2px]"
      style={projectColorStyle(group.key)}
    />
  );
}

/**
 * A project and the people on it: the header with its weekly total, then one row per person with
 * their bars on the project across the weeks (D-12, T19) — the same bars and gestures as the board
 * by people. A leave group's rows hold whole-day leave bars, «Away» when redacted (AC-21, AC-29).
 */
/**
 * A project group's name cell (by project, weeks, days and the day timeline): the whole block folds
 * the group (owner, 2026-12-19), the swatch and the name
 * on the column's width, its type and head count beneath (T28: on one line a long name was cut to
 * «Test Pr…» at 1280 and 1920 px). The full name is its title.
 */
export function ProjectGroupName({
  group,
  open,
  onToggle,
  minutes = null,
}: {
  group: Pick<ProjectGroup, 'key' | 'leave' | 'name' | 'type'> & {
    readonly rows: ReadonlyArray<unknown>;
  };
  open: boolean;
  onToggle: () => void;
  /**
   * Its booked minutes over the period shown, at the block's right (owner, 2026-12-19, after the
   * first design); none for leave.
   */
  minutes?: number | null;
}) {
  return (
    <GroupFold
      open={open}
      what={`${group.name} people`}
      onToggle={onToggle}
      className="items-start py-1.5 pr-3 pl-2"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <Swatch group={group} />
          <span className="truncate font-semibold" title={group.name}>
            {group.name}
          </span>
          {minutes === null ? null : (
            <span
              data-project-total
              title="Booked hours in view"
              className="num ml-auto shrink-0 text-xs text-foreground"
            >
              {hours(minutes)}h
            </span>
          )}
        </span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          {group.type ? <TypeChip leave={group.leave}>{TYPE_LABEL[group.type]}</TypeChip> : null}
          <span>
            {group.rows.length} {group.rows.length === 1 ? 'person' : 'people'}
          </span>
        </span>
      </span>
    </GroupFold>
  );
}

function ProjectRows({
  group,
  board,
  currentMonday,
}: {
  group: ProjectGroup<BoardPersonRow>;
  board: BoardByPerson;
  currentMonday: string;
}) {
  const { open, onToggle } = useFold(`project:${group.key}`, group.rows.length > 0);
  const days = windowDays(board.weeks);
  const totals = projectWeekTotals(group, board.weeks);
  return (
    <TableBody className="[&_tr:last-child]:border-b-0">
      <TableRow className={rowClass}>
        <TableHead scope="rowgroup" className={cn(groupNameClass, 'font-normal')}>
          <ProjectGroupName
            group={group}
            open={open}
            onToggle={onToggle}
            minutes={projectWindowMinutes(group, board.weeks)}
          />
        </TableHead>
        {totals.map((total, i) => {
          const week = board.weeks[i] ?? '';
          return (
            <TableCell
              key={week}
              title={
                group.leave
                  ? `${group.name}, ${weekName(week)}: ${total || 'nobody away'} (not counted as work hours)`
                  : `${group.name}, ${weekName(week)}: ${total || '0h'} booked`
              }
              className={cn(groupCellClass, 'num')}
            >
              {total}
            </TableCell>
          );
        })}
      </TableRow>
      {open
        ? group.rows.map(({ row, bars, leave }) => {
            const label = `${group.name} · ${row.employee.fullName}`;
            return group.leave ? (
              <BarRows
                key={row.employee.id}
                label={label}
                header={<PersonName row={row} board={board} showTeam />}
                placed={leave
                  .map((l) => ({ item: l, place: leavePlace(days, l) }))
                  .filter(isPlaced)}
                weeks={board.weeks}
                days={days}
                currentMonday={currentMonday}
                itemKey={(l) => l.id}
                renderBar={(l, place) => (
                  <LeaveBlock leave={l} row={row} days={days} place={place} to={board.to} />
                )}
              />
            ) : (
              <BarRows
                key={row.employee.id}
                label={label}
                header={<PersonName row={row} board={board} showTeam />}
                placed={bars
                  .map((bar) => ({ item: bar, place: workPlace(days, bar) }))
                  .filter(isPlaced)}
                weeks={board.weeks}
                days={days}
                currentMonday={currentMonday}
                itemKey={(bar) => bar.id}
                renderBar={(bar, place) => (
                  <WorkBar bar={bar} row={row} days={days} place={place} to={board.to} />
                )}
                outlines={{ employeeId: row.employee.id, projectId: group.key }}
              />
            );
          })
        : null}
    </TableBody>
  );
}

/**
 * The board by project (AC-02b; schedule-effort-allocations D-12, T19): the same person rows
 * regrouped — each project with its weekly total (leave excluded), and per person their bars on it
 * across the weeks. Editors drag a bar to move its start, or its right edge to change its estimate,
 * by one working day, as on the board by people (ADR-0003). Redacted leave all goes into one «Away»
 * group (AC-21, AC-29). With `membership`, each open project also lists its members who are rows
 * of the board, on empty rows when they have no work there (own-schedule-editing T12, AC-15). No
 * group at all shows `empty` instead of a bare table.
 */
export function ProjectGrid({
  board,
  currentMonday,
  today,
  membership,
  empty = null,
}: {
  board: BoardByPerson;
  currentMonday: string;
  today?: string | undefined;
  membership?: Omit<Membership, 'from'>;
  empty?: ReactNode;
}) {
  const groups = groupByProject(
    board.rows,
    membership ? { ...membership, from: board.from } : undefined,
  );
  const { shown } = useSearched(groups, (group) => group.name);
  if (groups.length === 0) return empty;
  return (
    <BoardTable
      board={board}
      currentMonday={currentMonday}
      today={today}
      label="Schedule by project, one column per week"
      title="Projects"
      count={shown.length}
    >
      {shown.length === 0 ? (
        <NoMatchRow what="projects" colSpan={board.weeks.length + 1} />
      ) : (
        shown.map((group) => (
          <ProjectRows key={group.key} group={group} board={board} currentMonday={currentMonday} />
        ))
      )}
    </BoardTable>
  );
}
