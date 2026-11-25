import type { BoardCell, DayViewRow } from '@arv/contracts/scheduling';
import { PlaneIcon } from 'lucide-react';
import { mondayOf, TYPE_LABEL } from '../board';
import { type DayBarModel, dayRangeName } from '../day-view';
import { AllocationPopover } from './allocation-popover';
import { AllocationBlock, TypeChip } from './board-cell';

/**
 * An allocation as one bar across the days it covers (AC-01): the project block (or the dashed
 * leave block) labelled with the project and its hours per day, or «Away» / the leave type for
 * leave. Opens the allocation's details like the board's blocks; the popover reads the week the
 * bar starts in. Narrow bars truncate; the full text is in the tooltip and the accessible name.
 */
export function DayBar({
  bar,
  row,
}: {
  bar: DayBarModel;
  row: Pick<DayViewRow, 'employee' | 'employmentEnd' | 'weeks'>;
}) {
  const range = dayRangeName(bar.from, bar.to);
  const text = `${bar.name}${bar.rate ? `, ${bar.rate}` : ''}, ${range}`;
  const week = mondayOf(bar.from);
  const cell: BoardCell | undefined = row.weeks.find((w) => w.weekStart === week);
  return (
    <AllocationPopover
      allocation={bar.allocation}
      employeeName={row.employee.fullName}
      employmentEnd={row.employmentEnd}
      week={week}
      cell={cell}
      label={`${text}. Open details`}
      triggerClassName="block w-full"
    >
      <AllocationBlock
        allocation={bar.allocation}
        className="h-6 w-full px-1.5 text-xs font-medium"
      >
        <span
          data-bar={bar.leave ? 'leave' : 'work'}
          title={text}
          className="flex min-w-0 flex-1 items-center gap-1.5"
        >
          {bar.leave ? <PlaneIcon aria-hidden="true" className="size-3 shrink-0" /> : null}
          <span className="truncate">{bar.name}</span>
          {bar.allocation.project && bar.span > 2 ? (
            <TypeChip leave={bar.leave}>{TYPE_LABEL[bar.allocation.project.type]}</TypeChip>
          ) : null}
          {bar.rate ? <span className="num shrink-0">{bar.rate}</span> : null}
        </span>
      </AllocationBlock>
    </AllocationPopover>
  );
}
