import type { BoardCell, DayViewRow } from '@arv/contracts/scheduling';
import { PlaneIcon } from 'lucide-react';
import { allocationTerms } from '../allocation';
import { mondayOf, TYPE_LABEL } from '../board';
import { type DayBarModel, dayRangeName } from '../day-view';
import { AllocationPopover, useAllocationEditing } from './allocation-popover';
import { AllocationBlock, TypeChip } from './board-cell';

/**
 * An allocation as one bar across the days it covers (AC-01): the project block (or the dashed
 * leave block) labelled with the project and its hours per day, or «Away» / the leave type for
 * leave. For editors a work bar that has not ended opens its «Edit allocation» form straight away
 * (schedule-daily-view AC-10); everyone else — and leave, and ended allocations — gets the details
 * popover, read only without edit-allocations (AC-11); the popover reads the week the bar starts
 * in. Narrow bars truncate; the full text is in the tooltip and the accessible name.
 */
export function DayBar({
  bar,
  row,
}: {
  bar: DayBarModel;
  row: Pick<DayViewRow, 'employee' | 'employmentEnd' | 'weeks'>;
}) {
  const range = dayRangeName(bar.from, bar.to);
  const tail = `${bar.hoursPerDay ? `, ${bar.hoursPerDay}` : ''}, ${range}`;
  const text = `${bar.name}${tail}`;
  // The type chip shows on bars wider than two days.
  const type =
    bar.allocation.project && bar.span > 2 ? TYPE_LABEL[bar.allocation.project.type] : null;
  // The accessible name starts with the words the bar shows, in their order (WCAG 2.5.3).
  const name = `${bar.name}${type ? `, ${type}` : ''}${tail}`;
  const week = mondayOf(bar.from);
  const cell: BoardCell | undefined = row.weeks.find((w) => w.weekStart === week);
  const editing = useAllocationEditing();
  const block = (
    <AllocationBlock allocation={bar.allocation} className="h-6 w-full px-1.5 text-xs font-medium">
      <span
        data-bar={bar.leave ? 'leave' : 'work'}
        title={text}
        className="flex min-w-0 flex-1 items-center gap-1.5"
      >
        {bar.leave ? <PlaneIcon aria-hidden="true" className="size-3 shrink-0" /> : null}
        {/* Spaces between the pieces keep their words apart in the text (WCAG 2.5.3); a flex row
            does not show them. */}
        <span className="truncate">{bar.name}</span>{' '}
        {type ? <TypeChip leave={bar.leave}>{type}</TypeChip> : null}{' '}
        {bar.hoursPerDay ? <span className="num shrink-0">{bar.hoursPerDay}</span> : null}
      </span>
    </AllocationBlock>
  );
  if (editing?.canEdit && !bar.leave && !allocationTerms(bar.allocation, editing.today).ended) {
    const target = {
      allocation: bar.allocation,
      employeeName: row.employee.fullName,
      employmentEnd: row.employmentEnd,
    };
    return (
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${name}. Edit allocation`}
        onClick={() => editing.open({ mode: 'edit', target })}
        className="block w-full min-w-0 cursor-pointer rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        {block}
      </button>
    );
  }
  return (
    <AllocationPopover
      allocation={bar.allocation}
      employeeName={row.employee.fullName}
      employmentEnd={row.employmentEnd}
      week={week}
      cell={cell}
      label={`${name}. Open details`}
      triggerClassName="block w-full"
    >
      {block}
    </AllocationPopover>
  );
}
