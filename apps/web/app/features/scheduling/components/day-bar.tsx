import type { AllocationBar, DayViewPersonRow, LeaveBar } from '@arv/contracts/scheduling';
import { CalendarXIcon, PlaneIcon } from 'lucide-react';
import { projectColorStyle } from '~/shared/lib/project-color';
import { allocationTerms } from '../allocation';
import { hours, lastWorkDay, mondayOf } from '../board';
import { dayRangeName } from '../day-view';
import type { TimeScale } from '../gesture';
import { barAllocation, leaveAllocation } from '../person-rows';
import { AllocationPopover, useAllocationEditing } from './allocation-popover';
import { barDescription, barName, leaveName } from './board-grid';
import { GestureBar, type GestureKeyProps, type GestureTarget } from './gesture-island';

// Bars on the week view (schedule-effort-allocations T17; D-13, D-15, AC-08, AC-09, AC-10, AC-16):
// a work bar on its project row and a leave bar on the leave row, placed by the grid inside day
// cells that are each the person's working hours. For editors the shared gesture layer drags them
// at the hour step through the row's own time scale — ended bars too (owner ruling 2026-11-29).

/** The person's row as the bars need it. */
type BarsRow = Pick<DayViewPersonRow, 'employee' | 'employmentEnd' | 'weeks'>;

/** A work bar as the gesture layer sees it: start + estimate (D-01), its end the layout's. */
const workTarget = (bar: AllocationBar, personName: string, to: string): GestureTarget => ({
  allocationId: bar.id,
  version: bar.version,
  leave: false,
  origin: { startsAt: bar.startsAt, endsAt: bar.endsAt },
  estimateMinutes: bar.estimateMinutes,
  projectName: bar.project.name,
  personName,
  endInWindow: lastWorkDay(bar) <= to,
});

/** A leave bar as the gesture layer sees it: whole days (D-11). */
const leaveTarget = (leave: LeaveBar, personName: string, to: string): GestureTarget => ({
  allocationId: leave.id,
  version: leave.version,
  leave: true,
  origin: {
    startsAt: { date: leave.startsOn, minute: 0 },
    endsAt: { date: leave.endsOn, minute: 1440 },
  },
  estimateMinutes: null,
  projectName: leaveName(leave),
  personName,
  endInWindow: leave.endsOn <= to,
});

/**
 * A work bar (D-15, AC-16): the project block with its title and estimate. The part past the
 * employment end or the project close is outlined and the bar carries the needs-attention icon, in
 * words too (D-17, AC-08). For editors a bar that has not ended opens its «Edit allocation» form
 * (schedule-daily-view AC-10); everyone else, and ended bars, get the details popover.
 */
export function DayWorkBar({
  bar,
  row,
  from,
  to,
  overflow,
  scale,
}: {
  bar: AllocationBar;
  row: BarsRow;
  /** The first day of the bar shown in the window: the popover reads that week. */
  from: string;
  /** The window's last day. */
  to: string;
  /** The part past a limit, as a share of the bar from its left edge. */
  overflow: { readonly left: number } | null;
  /** The row's time scale: the person's working hours per cell. */
  scale?: TimeScale | undefined;
}) {
  const editing = useAllocationEditing();
  const description = barDescription(bar);
  const personName = row.employee.fullName;
  const week = mondayOf(from);
  const allocation = barAllocation(bar);
  const block = (
    <span
      data-bar="work"
      title={description}
      className="project-block relative flex h-6 w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-sm px-1.5 text-xs font-medium"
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
        <CalendarXIcon aria-hidden="true" className="relative size-3 shrink-0" />
      ) : null}
      {/* Spaces keep the words apart in the text (WCAG 2.5.3); a flex row hides them. */}
      <span className="relative truncate">{barName(bar)}</span>{' '}
      <span className="num relative ml-auto shrink-0">{hours(bar.estimateMinutes)}h</span>
    </span>
  );
  const editable = editing?.canEdit === true && !allocationTerms(allocation, editing.today).ended;
  const control = (keys: GestureKeyProps) =>
    editable ? (
      <button
        {...keys}
        type="button"
        aria-haspopup="dialog"
        aria-label={`${description}. Edit allocation`}
        onClick={() =>
          editing.open({
            mode: 'edit',
            target: { allocation, employeeName: personName, employmentEnd: row.employmentEnd },
          })
        }
        className="block w-full min-w-0 cursor-pointer rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        {block}
      </button>
    ) : (
      <AllocationPopover
        allocation={allocation}
        employeeName={personName}
        employmentEnd={row.employmentEnd}
        week={week}
        cell={row.weeks.find((w) => w.weekStart === week)}
        label={`${description}. Open details`}
        triggerClassName="block w-full"
        triggerProps={keys}
      >
        {block}
      </AllocationPopover>
    );
  return (
    <GestureBar target={workTarget(bar, personName, to)} scale={scale}>
      {control}
    </GestureBar>
  );
}

/** A leave bar: the dashed block with its type, «Away» when redacted (AC-21, AC-29). */
export function DayLeaveBar({
  leave,
  row,
  from,
  to,
  scale,
}: {
  leave: LeaveBar;
  row: BarsRow;
  from: string;
  to: string;
  scale?: TimeScale | undefined;
}) {
  const name = leaveName(leave);
  const description = `${name}, ${dayRangeName(leave.startsOn, leave.endsOn)}`;
  const week = mondayOf(from);
  return (
    <GestureBar target={leaveTarget(leave, row.employee.fullName, to)} scale={scale}>
      {(keys) => (
        <AllocationPopover
          allocation={leaveAllocation(leave)}
          employeeName={row.employee.fullName}
          employmentEnd={row.employmentEnd}
          week={week}
          cell={row.weeks.find((w) => w.weekStart === week)}
          label={`${description}. Open details`}
          triggerClassName="block w-full"
          triggerProps={keys}
        >
          <span
            data-bar="leave"
            title={description}
            className="flex h-6 w-full min-w-0 items-center gap-1.5 rounded-sm border border-l-3 border-dashed border-ring bg-muted/50 px-1.5 text-xs font-medium text-foreground"
          >
            <PlaneIcon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">{name}</span>
          </span>
        </AllocationPopover>
      )}
    </GestureBar>
  );
}
