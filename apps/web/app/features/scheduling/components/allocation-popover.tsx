import type { BoardAllocation, BoardCell } from '@arv/contracts/scheduling';
import {
  ArrowRightLeftIcon,
  CheckIcon,
  ClockIcon,
  HistoryIcon,
  Link2Icon,
  Link2OffIcon,
  MoveRightIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ScissorsIcon,
  SquareIcon,
  TimerIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';
import { createContext, useContext } from 'react';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { Button } from '~/shared/ui/button';
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '~/shared/ui/popover';
import {
  allocationTerms,
  changedAtText,
  clockText,
  effortOf,
  estimateText,
  firstName,
  timeText,
  weekdayDate,
} from '../allocation';
import { anchorOf, FOLLOWS_TEXT, pushedWords } from '../anchor';
import { allocationName, daysOverText, hours, mondayOf, TYPE_LABEL, weekName } from '../board';
import { dayName } from '../day-view';
import type { DetachOffer, Notice } from '../gesture';
import {
  doneNowEstimate,
  elapsedMinutes,
  elapsedText,
  hasFact,
  type Instant,
  isUnderNow,
  loggedNow,
  nowStart,
} from '../now';
import type { AllocationDialogState } from './allocation-dialog';
import { TypeChip } from './board-cell';
import type { HistoryTarget } from './history-panel';
import { useNow } from './now';
import type { FactOperation } from './time-dialog';

/**
 * What the board offers on an allocation: set by the board route (absent in tests that render the
 * grid alone, so the grid shows no controls). Everyone on the board may open the history (US-05);
 * only holders of edit-allocations get the edit controls.
 */
export type AllocationEditing = {
  readonly canEdit: boolean;
  readonly today: string;
  readonly open: (state: AllocationDialogState) => void;
  readonly openHistory: (target: HistoryTarget) => void;
  /**
   * Opens «New allocation» or «Book leave» for days selected on the day view (schedule-daily-view
   * AC-09). Absent where the grid offers no selection.
   */
  readonly startFromDays?: (kind: 'allocation' | 'leave', days: DayRange) => void;
  /**
   * Dragging bars (schedule-effort-allocations ADR-0003): where the board tells the user how a
   * gesture ended. Absent where the board offers no gestures; the grid's time scale gives the
   * window and the step.
   */
  readonly gestures?: GestureSettings;
  /**
   * Leave stays as it is here (own-schedule-editing AC-08): leave bars are not dragged, their
   * details offer only «History», and selected days offer no «Book leave». Absent on the board,
   * where editors change leave too.
   */
  readonly leaveStatic?: boolean;
};

/** The board's message slot, for the gesture layer. */
export type GestureSettings = {
  /** Saved, or why the allocation went back (AC-06, AC-17). */
  readonly report: (notice: Notice) => void;
};

/** One continuous range of days in one resource's row; the project of a by-project row. */
export type DayRange = {
  readonly employeeId: string;
  readonly projectId: string | null;
  readonly from: string;
  readonly to: string;
  /**
   * The first day's working-day start and the selection's working hours, for «New allocation»
   * (schedule-effort-allocations AC-13); absent or null where the row cannot tell.
   */
  readonly startsAtMinute?: number | null;
  readonly estimateMinutes?: number | null;
};

export const AllocationEditingContext = createContext<AllocationEditing | null>(null);

export const useAllocationEditing = () => useContext(AllocationEditingContext);

/**
 * «New allocation» over an empty part of a week cell: opens the dialog for this person from this
 * week (US-03). Only for editors; a save that touches the past asks to confirm (D-09, AC-06).
 */
export function NewAllocationCellButton({
  employeeId,
  employeeName,
  week,
}: {
  employeeId: string;
  employeeName: string;
  week: string;
}) {
  const editing = useAllocationEditing();
  if (!editing?.canEdit) return null;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`New allocation for ${employeeName} from ${weekName(week)}`}
      onClick={() => editing.open({ mode: 'create', employeeId, startsOn: week, endsOn: null })}
      className="group/new absolute inset-0 z-[1] cursor-pointer outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
    >
      <PlusIcon
        aria-hidden="true"
        className="absolute top-1 right-1 size-3.5 text-muted-foreground opacity-0 transition-opacity duration-150 ease-out group-hover/new:opacity-100 group-focus-visible/new:opacity-100"
      />
    </button>
  );
}

/** «Mon 16 Nov, 10:00». */
const instantLine = (date: string, minute: number) =>
  `${weekdayDate(date)}, ${clockText(Math.round(minute))}`;

/**
 * An allocation's block as a button that opens its details (US-03): work by its title, start,
 * computed end and estimate (schedule-effort-allocations D-01, AC-16), leave by its days; last changed by
 * (AC-07), the week's overbooking, «History» for everyone (US-05) and — for editors — «Edit» and
 * «Remove». Leave is changed with «Book leave», so a leave allocation offers no «Edit».
 */
export function AllocationPopover({
  allocation,
  employeeId,
  employeeName,
  employmentEnd,
  week,
  cell,
  label,
  triggerClassName,
  triggerProps,
  detach,
  children,
}: {
  allocation: BoardAllocation;
  /** The person, for «Switch to…» on the booking under «now» (planner-tracker D-08). */
  employeeId?: string | undefined;
  employeeName: string;
  employmentEnd: string | null;
  week: string;
  /** The person's cell in that week, for its overbooking. */
  cell: BoardCell | undefined;
  /** The trigger's accessible name. */
  label: string;
  triggerClassName?: string;
  /** Extra ARIA for the trigger, such as a bar's keyboard gesture description. */
  triggerProps?: {
    readonly 'aria-describedby'?: string;
    readonly 'aria-keyshortcuts'?: string;
    readonly onKeyDown?: (event: React.KeyboardEvent<HTMLElement>) => void;
    readonly onBlur?: (event: React.FocusEvent<HTMLElement>) => void;
  };
  /**
   * A work bar over several days (planner-tracker D-03, AC-08): «Detach this day» for each day it
   * offers — one day where the details belong to a day (the timeline), else each day shown.
   */
  detach?: DetachOffer | undefined;
  /** The block the trigger shows. */
  children: React.ReactNode;
}) {
  const editing = useAllocationEditing();
  const now = useNow();
  if (!editing) return children;
  const terms = allocationTerms(allocation, editing.today);
  const name = allocationName(allocation);
  const pastWeek = week < mondayOf(editing.today);
  // An ended allocation is still editable and removable: a change before today asks to confirm
  // (D-09, AC-06; owner rulings 2026-12-03 and 2026-12-04).
  const mayChange = editing.canEdit && !(allocation.away && editing.leaveStatic);
  const target = { allocation, employeeName, employmentEnd };
  // Work is a start plus an estimate laid out to a computed end (D-01); leave stays whole days.
  const effort = allocation.away ? null : effortOf(allocation);
  // Names the days over their window (working-day-lunch C2), never allocated − capacity: a week
  // over only by its days would read «0h over capacity».
  const overDays = cell ? daysOverText(cell) : null;
  const over =
    cell?.state === 'overbooked' && cell.capacityMinutes !== null
      ? `${firstName(employeeName)} has overtime in ${weekName(week)} (${hours(cell.allocatedMinutes)}/${hours(cell.capacityMinutes)})${overDays ? `: ${overDays}` : ''}.`
      : null;
  return (
    <Popover>
      <PopoverTrigger
        {...triggerProps}
        aria-label={label}
        className={cn(
          'min-w-0 cursor-pointer rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30',
          triggerClassName,
        )}
      >
        {children}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] gap-0 rounded-lg p-3">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              'size-3 shrink-0 rounded-[2px]',
              allocation.project && !allocation.away
                ? 'project-block'
                : 'border border-dashed border-ring bg-muted/50',
            )}
            style={
              allocation.project && !allocation.away
                ? projectColorStyle(allocation.project.id)
                : undefined
            }
          />
          <PopoverTitle className="min-w-0 flex-1 truncate text-sm font-semibold">
            {name}
          </PopoverTitle>
          {allocation.project ? (
            <TypeChip leave={allocation.away}>{TYPE_LABEL[allocation.project.type]}</TypeChip>
          ) : null}
          <PopoverClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
            <XIcon aria-hidden="true" />
          </PopoverClose>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {employeeName} · {weekName(week)}
        </p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {effort ? (
            <>
              {effort.title ? (
                <>
                  <dt className="text-xs leading-5 text-muted-foreground">Title</dt>
                  <dd className="text-right text-[13px] leading-5 break-words">{effort.title}</dd>
                </>
              ) : null}
              <dt className="text-xs leading-5 text-muted-foreground">Start</dt>
              <dd className="num text-right text-[13px] leading-5">
                {instantLine(effort.startsOn, effort.startsAtMinute)}
              </dd>
              <dt className="text-xs leading-5 text-muted-foreground">End</dt>
              <dd className="num text-right text-[13px] leading-5">
                {instantLine(effort.endsOn, effort.endsAtMinute)}
              </dd>
              <dt className="text-xs leading-5 text-muted-foreground">Estimate</dt>
              <dd className="num text-right text-[13px] leading-5">
                {estimateText(effort.estimateMinutes)}
              </dd>
            </>
          ) : (
            <>
              <dt className="text-xs leading-5 text-muted-foreground">Dates</dt>
              <dd className="num text-right text-[13px] leading-5">
                {terms.startsOn} – {terms.endsOn}
              </dd>
              <dt className="text-xs leading-5 text-muted-foreground">Time</dt>
              <dd className="num text-right text-[13px] leading-5">
                {timeText(terms.startsAtMinute, terms.endsAtMinute)}
              </dd>
            </>
          )}
          <dt className="text-xs leading-5 text-muted-foreground">This week</dt>
          <dd className="num text-right text-[13px] leading-5">
            {hours(allocation.minutesPerWeek.find((w) => w.weekStart === week)?.minutes ?? 0)}h
          </dd>
          <dt className="text-xs leading-5 text-muted-foreground">Last changed</dt>
          <dd className="text-right text-[13px] leading-5">
            {allocation.lastChangedBy.name} · {changedAtText(allocation.lastChangedAt)}
          </dd>
        </dl>
        {effort?.byClock === true ? (
          <p data-by-clock="" className="mt-3 flex gap-2 text-[13px] leading-5">
            <ClockIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            <span>
              Booked by the clock: its start day runs from its start, outside working hours too.
            </span>
          </p>
        ) : null}
        {effort ? <AnchorNotes effort={effort} /> : null}
        {effort && now !== null ? (
          <NowActions
            allocation={allocation}
            effort={effort}
            now={now}
            mayChange={mayChange}
            employeeId={employeeId}
            onEstimate={(estimateMinutes, action) =>
              editing.open({ mode: 'estimate', target, estimateMinutes, action })
            }
            onFact={(operation, action) =>
              editing.open({ mode: 'fact', target, operation, action })
            }
            onSwitch={(employee, at) =>
              editing.open({
                mode: 'create',
                employeeId: employee,
                startsOn: at.date,
                endsOn: null,
                startsAtMinute: at.minute,
              })
            }
          />
        ) : null}
        {effort ? (
          <LoggedTime
            effort={effort}
            now={now}
            mayChange={mayChange}
            onFact={(operation, action) =>
              editing.open({ mode: 'fact', target, operation, action })
            }
            onOpen={() => editing.open({ mode: 'time', target, canEdit: mayChange })}
          />
        ) : null}
        {over ? (
          <div className="mt-3 flex gap-2 rounded-md border border-overload/35 bg-overload/5 p-2 text-[13px] leading-5">
            <TriangleAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-overload"
            />
            <span>{over}</span>
          </div>
        ) : null}
        {mayChange && effort ? (
          <div className="mt-3">
            <PopoverClose
              render={<Button variant="outline" size="sm" />}
              onClick={() =>
                editing.open({ mode: 'link', target, follows: effort.follows !== true })
              }
            >
              {effort.follows === true ? (
                <Link2OffIcon aria-hidden="true" />
              ) : (
                <Link2Icon aria-hidden="true" />
              )}
              {effort.follows === true ? 'Unlink' : 'Follow previous'}
            </PopoverClose>
          </div>
        ) : null}
        {mayChange && !allocation.away && detach && detach.days.length > 0 ? (
          <DetachActions offer={detach} />
        ) : null}
        {pastWeek && mayChange ? (
          <p className="mt-3 text-xs text-muted-foreground">
            This week is in the past. Changes here ask you to confirm what moves.
          </p>
        ) : null}
        <div className="mt-3 flex items-center gap-1 border-t border-border pt-3">
          {mayChange && !allocation.away ? (
            <PopoverClose
              render={<Button variant="outline" size="sm" />}
              onClick={() => editing.open({ mode: 'edit', target })}
            >
              <PencilIcon aria-hidden="true" />
              Edit
            </PopoverClose>
          ) : null}
          <PopoverClose
            render={<Button variant="ghost" size="sm" aria-haspopup="dialog" />}
            onClick={() => editing.openHistory({ allocation, employeeName })}
          >
            <HistoryIcon aria-hidden="true" />
            History
          </PopoverClose>
          <span className="grow" />
          {mayChange ? (
            <PopoverClose
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                />
              }
              onClick={() => editing.open({ mode: 'remove', target })}
            >
              <Trash2Icon aria-hidden="true" />
              Remove
            </PopoverClose>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The minutes of the booking laid out before `now` (planner-tracker D-08). A bar's segments are its
 * day pieces in the view's window: when the window cuts off its start, what is left after `now` is
 * taken from the estimate instead.
 */
function elapsedOf(allocation: BoardAllocation, effort: ReturnType<typeof effortOf>, now: Instant) {
  const pieces = allocation.segments
    .filter((s) => s.startsOn === s.endsOn && s.startsAtMinute !== null && s.endsAtMinute !== null)
    .map((s) => ({
      date: s.startsOn,
      startMinute: s.startsAtMinute ?? 0,
      endMinute: s.endsAtMinute ?? 0,
    }));
  const first = pieces[0];
  const startsShown =
    first !== undefined &&
    first.date === effort.startsOn &&
    first.startMinute === effort.startsAtMinute;
  if (startsShown) return elapsedMinutes(pieces, now);
  const after =
    pieces.reduce((sum, p) => sum + p.endMinute - p.startMinute, 0) - elapsedMinutes(pieces, now);
  return Math.max(0, effort.estimateMinutes - after);
}

/**
 * The booking under «now» (planner-tracker D-08): how much of its estimate has gone, and for
 * editors «Done now» (end = now), «+30m», «+1h» and «Switch to…» (new work from now, which splits
 * this one). Each is an ordinary save: a new estimate, or a create at now.
 */
function NowActions({
  allocation,
  effort,
  now,
  mayChange,
  employeeId,
  onEstimate,
  onFact,
  onSwitch,
}: {
  allocation: BoardAllocation;
  effort: ReturnType<typeof effortOf>;
  now: Instant;
  mayChange: boolean;
  employeeId: string | undefined;
  onEstimate: (estimateMinutes: number, action: string) => void;
  onFact: (operation: FactOperation, action: string) => void;
  onSwitch: (employeeId: string, at: Instant) => void;
}) {
  const span = {
    startsAt: { date: effort.startsOn, minute: effort.startsAtMinute },
    endsAt: { date: effort.endsOn, minute: effort.endsAtMinute },
  };
  if (!isUnderNow(span, now)) return null;
  // Once time is logged the actions log fact and leave the plan alone (D-09); until then they
  // change the plan (D-08).
  const fact = hasFact(effort);
  const running = effort.timerStartedAt !== undefined;
  const elapsed = elapsedOf(allocation, effort, now);
  const done = doneNowEstimate(elapsed);
  const add = (minutes: number, action: string) =>
    fact
      ? onFact({ intent: 'log-until-now', minutes }, action)
      : onEstimate(effort.estimateMinutes + minutes, action);
  return (
    <div data-now-actions="" className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
      <p className="flex items-center gap-2 text-[13px] leading-5">
        <span aria-hidden="true" className="h-3 w-0.5 shrink-0 rounded-full bg-primary" />
        <span>
          {fact ? 'Logged' : 'Now'}:{' '}
          <span className="num">
            {elapsedText(fact ? loggedNow(effort, now) : elapsed, effort.estimateMinutes)}
          </span>
        </span>
      </p>
      {mayChange ? (
        <div className="flex flex-wrap gap-1">
          <PopoverClose
            render={<Button variant="outline" size="xs" />}
            disabled={fact ? !running : done === effort.estimateMinutes}
            onClick={() =>
              fact ? onFact({ intent: 'timer-stop' }, 'Done now') : onEstimate(done, 'Done now')
            }
          >
            <CheckIcon aria-hidden="true" />
            Done now
          </PopoverClose>
          <PopoverClose
            render={<Button variant="outline" size="xs" className="num" />}
            aria-label="Add 30 minutes"
            onClick={() => add(30, 'Add 30 minutes')}
          >
            +30m
          </PopoverClose>
          <PopoverClose
            render={<Button variant="outline" size="xs" className="num" />}
            aria-label="Add 1 hour"
            onClick={() => add(60, 'Add 1 hour')}
          >
            +1h
          </PopoverClose>
          {employeeId ? (
            <PopoverClose
              render={<Button variant="outline" size="xs" aria-haspopup="dialog" />}
              onClick={() => onSwitch(employeeId, nowStart(now))}
            >
              <ArrowRightLeftIcon aria-hidden="true" />
              Switch to…
            </PopoverClose>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Logged time (planner-tracker D-09): «Logged 1h 40m of 3h estimated» when any is logged, a running
 * timer's start, and the timer and the log. The plan stays the baseline.
 */
function LoggedTime({
  effort,
  now,
  mayChange,
  onFact,
  onOpen,
}: {
  effort: ReturnType<typeof effortOf>;
  now: Instant | null;
  mayChange: boolean;
  onFact: (operation: FactOperation, action: string) => void;
  onOpen: () => void;
}) {
  const running = effort.timerStartedAt;
  const fact = hasFact(effort);
  if (!fact && !mayChange) return null;
  return (
    <div data-logged-time="" className="mt-3 flex flex-col gap-2">
      {fact ? (
        <p className="flex items-center gap-2 text-[13px] leading-5">
          <TimerIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span>
            Logged{' '}
            <span className="num">
              {elapsedText(loggedNow(effort, now), effort.estimateMinutes)}
            </span>{' '}
            estimated
            {running ? (
              <>
                {' · timer since '}
                <span className="num">{clockText(running.minute)}</span>
              </>
            ) : null}
          </span>
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1">
        {mayChange ? (
          running ? (
            <PopoverClose
              render={<Button variant="outline" size="xs" />}
              onClick={() => onFact({ intent: 'timer-stop' }, 'Stop timer')}
            >
              <SquareIcon aria-hidden="true" />
              Stop timer
            </PopoverClose>
          ) : (
            <PopoverClose
              render={<Button variant="outline" size="xs" />}
              onClick={() => onFact({ intent: 'timer-start' }, 'Start timer')}
            >
              <PlayIcon aria-hidden="true" />
              Start timer
            </PopoverClose>
          )
        ) : null}
        <PopoverClose
          render={<Button variant="ghost" size="xs" aria-haspopup="dialog" />}
          onClick={onOpen}
        >
          Logged time…
        </PopoverClose>
      </div>
    </div>
  );
}

/**
 * Where the allocation stands in the person's queue (planner-tracker D-04, D-05): it follows the
 * one before it, and how far the queue pushed it past where it was put, with that place.
 */
function AnchorNotes({ effort }: { effort: ReturnType<typeof effortOf> }) {
  const pushed = pushedWords(effort);
  const anchor = anchorOf({
    startsAt: { date: effort.startsOn, minute: effort.startsAtMinute },
    pushedMinutes: effort.pushedMinutes,
  });
  return (
    <>
      {effort.follows === true ? (
        <p data-follows="" className="mt-3 flex gap-2 text-[13px] leading-5">
          <Link2Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span>{FOLLOWS_TEXT}: it moves with it.</span>
        </p>
      ) : null}
      {pushed && anchor ? (
        <p data-pushed="" className="mt-3 flex gap-2 text-[13px] leading-5">
          <MoveRightIcon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <span>
            {pushed} (<span className="num">{instantLine(anchor.date, anchor.minute)}</span>). It
            returns when room frees up.
          </span>
        </p>
      ) : null}
    </>
  );
}

/**
 * «Detach this day» (planner-tracker D-03, AC-08): each starts a keyboard detach of its day — the
 * arrow keys step it, Enter saves, Escape puts it back — with the focus back on the bar.
 */
function DetachActions({ offer }: { offer: DetachOffer }) {
  const [only] = offer.days;
  if (offer.days.length === 1 && only) {
    return (
      <div className="mt-3">
        <PopoverClose
          render={<Button variant="outline" size="sm" />}
          aria-label={`Detach this day, ${dayName(only.date)}`}
          onClick={() => offer.start(only.date)}
        >
          <ScissorsIcon aria-hidden="true" />
          Detach this day
        </PopoverClose>
      </div>
    );
  }
  return (
    <fieldset className="mt-3 flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1.5 text-xs text-muted-foreground">Detach a day</legend>
      <div className="flex flex-wrap gap-1">
        {offer.days.map((day) => (
          <PopoverClose
            key={day.date}
            render={<Button variant="outline" size="xs" className="num" />}
            aria-label={`Detach ${dayName(day.date)}`}
            onClick={() => offer.start(day.date)}
          >
            {dayName(day.date).split(' ').slice(0, 2).join(' ')}
          </PopoverClose>
        ))}
      </div>
    </fieldset>
  );
}
