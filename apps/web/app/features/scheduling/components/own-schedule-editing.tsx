import type { MyScheduleByPerson, ProjectOption } from '@arv/contracts/scheduling';
import { PlusIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '~/shared/ui/button';
import { toast } from '~/shared/ui/toast';
import type { Notice } from '../gesture';
import type { TimeSelection } from '../timeline';
import { AllocationDialog, type AllocationDialogState, type Resource } from './allocation-dialog';
import {
  type AllocationEditing,
  AllocationEditingContext,
  useAllocationEditing,
} from './allocation-popover';
import { HistoryPanel, type HistoryTarget } from './history-panel';

// Editing on My Schedule (own-schedule-editing D-01, D-02; AC-01–AC-03, AC-05, AC-06, AC-08,
// AC-09, AC-12): the board's editing context with the person fixed to the employee, the projects
// the read offers (`projectOptions`), and leave left as it is. The grids, the gesture layer, the
// details popover, the form and the past confirmation are the board's own (schedule-effort-
// allocations ADR-0003); writes go through the board's allocation action, which the api answers
// for a planner or the owner of the work (ADR-0001).

/**
 * Provides the editing context for the own schedule's grids when `canEdit`, with the form, the
 * history panel and the line that tells how a change ended (`children` places it). `children` also
 * gets the own timeline's time-range selection (AC-03, as the board timeline's AC-12): «New
 * allocation» from the range's start with its length as the estimate. Without `canEdit` (AC-13,
 * or a read that offers nothing) it renders `children` alone, as before, with no selection.
 */
export function OwnScheduleEditing({
  canEdit,
  employee,
  projectOptions,
  today,
  children,
}: {
  canEdit: boolean;
  employee: MyScheduleByPerson['employee'];
  /** What «New allocation» may offer: filtered to those open on the start date by the form. */
  projectOptions: ReadonlyArray<ProjectOption>;
  today: string;
  children: (selectTime: ((selection: TimeSelection) => void) | undefined) => React.ReactNode;
}) {
  const [dialog, setDialog] = useState<AllocationDialogState | null>(null);
  const [history, setHistory] = useState<HistoryTarget | null>(null);
  const person = useMemo<Resource>(
    () => ({
      id: employee.id,
      fullName: employee.fullName,
      team: employee.team?.name ?? 'No team',
    }),
    [employee],
  );
  const editing = useMemo<AllocationEditing>(
    () => ({
      canEdit,
      today,
      leaveStatic: true,
      open: (state) => {
        toast.dismiss();
        setDialog(state);
      },
      openHistory: setHistory,
      gestures: { report: (notice: Notice) => toast[notice.tone](notice.text) },
      // Days selected on the own day view open «New allocation» from them (AC-03); leave is not
      // offered here (AC-08).
      startFromDays: (kind, { from, to, startsAtMinute, estimateMinutes }) => {
        if (kind !== 'allocation') return;
        toast.dismiss();
        setDialog({
          mode: 'create',
          employeeId: person.id,
          startsOn: from,
          endsOn: to,
          startsAtMinute: startsAtMinute ?? null,
          estimateMinutes: estimateMinutes ?? null,
          fromSelection: true,
        });
      },
    }),
    [canEdit, today, person],
  );

  /**
   * A time range selected on the own timeline: «New allocation» from its start, its length the
   * estimate; a project row's project is kept when the read offers it (the form drops it when it
   * closed before the start date), as the board timeline keeps an open work project.
   */
  const selectTime = (selection: TimeSelection) => {
    toast.dismiss();
    setDialog({
      mode: 'create',
      employeeId: person.id,
      startsOn: selection.date,
      endsOn: null,
      startsAtMinute: selection.startMinute,
      estimateMinutes: selection.endMinute - selection.startMinute,
      projectId: projectOptions.some((p) => p.id === selection.projectId)
        ? selection.projectId
        : null,
      fromSelection: true,
    });
  };

  if (!canEdit) return <>{children(undefined)}</>;
  return (
    <AllocationEditingContext.Provider value={editing}>
      {children(selectTime)}
      <AllocationDialog
        state={dialog}
        resources={[person]}
        person={person}
        projects={projectOptions}
        today={today}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        onDone={(text) => toast.done(text)}
        onHistory={({ allocation, employeeName }) => {
          setDialog(null);
          setHistory({ allocation, employeeName });
        }}
        onRemove={(target) => setDialog({ mode: 'remove', target })}
      />
      <HistoryPanel
        target={history}
        onOpenChange={(open) => {
          if (!open) setHistory(null);
        }}
      />
    </AllocationEditingContext.Provider>
  );
}

/**
 * «New allocation» for the employee (AC-03), from `startsOn` (the timeline's day) or today;
 * desktop only, nothing without editing.
 */
export function NewOwnAllocationButton({
  className,
  startsOn = null,
}: {
  className?: string;
  startsOn?: string | null;
}) {
  const editing = useAllocationEditing();
  if (!editing?.canEdit) return null;
  return (
    <Button
      size="sm"
      aria-haspopup="dialog"
      className={className}
      onClick={() => editing.open({ mode: 'create', employeeId: null, startsOn, endsOn: null })}
    >
      <PlusIcon aria-hidden="true" />
      New allocation
    </Button>
  );
}
