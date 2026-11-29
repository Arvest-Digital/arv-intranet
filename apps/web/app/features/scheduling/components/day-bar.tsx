import type { BoardCell, DayViewRow } from '@arv/contracts/scheduling';
import { PlaneIcon } from 'lucide-react';
import { allocationTerms, effortOf } from '../allocation';
import { mondayOf, TYPE_LABEL } from '../board';
import { type DayBarModel, dayRangeName } from '../day-view';
import { AllocationPopover, useAllocationEditing } from './allocation-popover';
import { AllocationBlock, TypeChip } from './board-cell';
import { GestureBar, type GestureKeyProps, type GestureTarget } from './gesture-island';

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
  gestures = false,
}: {
  bar: DayBarModel;
  row: Pick<DayViewRow, 'employee' | 'employmentEnd' | 'weeks'>;
  /** Offer the gesture layer's drag (schedule-effort-allocations T15); off where the grid has none. */
  gestures?: boolean;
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
  // An editor drags a bar that has not ended — work or leave — to move its start or change its
  // end (schedule-effort-allocations AC-09, AC-10); the layer is absent without it (viewers,
  // phones). Every bar joins the layer, so a neighbour a step shifts is drawn where it would go.
  const draggable =
    editing?.canEdit === true && !allocationTerms(bar.allocation, editing.today).ended;
  // The layer hands the focusable control its keyboard description (AC-19).
  const withGestures = (control: (keys: GestureKeyProps) => React.ReactNode) =>
    gestures ? (
      <GestureBar target={gestureTarget(bar, row.employee.fullName, draggable)}>
        {control}
      </GestureBar>
    ) : (
      control({})
    );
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
    return withGestures((keys) => (
      <button
        {...keys}
        type="button"
        aria-haspopup="dialog"
        aria-label={`${name}. Edit allocation`}
        onClick={() => editing.open({ mode: 'edit', target })}
        className="block w-full min-w-0 cursor-pointer rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        {block}
      </button>
    ));
  }
  return withGestures((keys) => (
    <AllocationPopover
      allocation={bar.allocation}
      employeeName={row.employee.fullName}
      employmentEnd={row.employmentEnd}
      week={week}
      cell={cell}
      label={`${name}. Open details`}
      triggerClassName="block w-full"
      triggerProps={keys}
    >
      {block}
    </AllocationPopover>
  ));
}

/** A day-view bar as the gesture layer sees it: work by start + estimate, leave by whole days. */
function gestureTarget(bar: DayBarModel, personName: string, draggable: boolean): GestureTarget {
  const { allocation } = bar;
  const base = {
    allocationId: allocation.id,
    version: allocation.version,
    projectName: bar.name,
    personName,
    draggable,
  };
  if (bar.leave) {
    const startsOn = allocation.segments[0]?.startsOn ?? bar.from;
    const endsOn = allocation.segments[allocation.segments.length - 1]?.endsOn ?? bar.to;
    return {
      ...base,
      leave: true,
      origin: { startsAt: { date: startsOn, minute: 0 }, endsAt: { date: endsOn, minute: 1440 } },
      estimateMinutes: null,
      endInWindow: bar.to === endsOn,
    };
  }
  const effort = effortOf(allocation);
  return {
    ...base,
    leave: false,
    origin: {
      startsAt: { date: effort.startsOn, minute: effort.startsAtMinute },
      endsAt: { date: effort.endsOn, minute: effort.endsAtMinute },
    },
    estimateMinutes: effort.estimateMinutes,
    endInWindow: bar.to === effort.endsOn,
  };
}
