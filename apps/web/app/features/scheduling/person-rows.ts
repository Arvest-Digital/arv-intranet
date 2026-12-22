import type { AllocationBar, BoardAllocation, LeaveBar } from '@arv/contracts/scheduling';
import { withEffort } from './allocation';

// Every view reads the api's person rows (projects[] + leave[], schedule-effort-allocations T12)
// as they come (T16–T20). What is left here maps a bar onto the allocation shape that the details
// popover, the allocation form and the gesture layer take: one segment per run of
// laid-out days for work, the whole-day range for leave.

const nextDay = (date: string): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** Pieces as segments: back-to-back days at the same time join into one range. */
const segmentsOf = (bar: AllocationBar): BoardAllocation['segments'] => {
  const segments: Array<BoardAllocation['segments'][number]> = [];
  for (const p of bar.pieces) {
    const last = segments[segments.length - 1];
    if (
      last !== undefined &&
      nextDay(last.endsOn) === p.date &&
      last.startsAtMinute === p.startMinute &&
      last.endsAtMinute === p.endMinute
    ) {
      segments[segments.length - 1] = { ...last, endsOn: p.date };
    } else {
      segments.push({
        startsOn: p.date,
        endsOn: p.date,
        startsAtMinute: p.startMinute,
        endsAtMinute: p.endMinute,
      });
    }
  }
  return segments;
};

/** A work bar as the details and the allocation form take it: with its whole span, estimate and title (T14). */
export const barAllocation = (bar: AllocationBar): BoardAllocation =>
  withEffort(
    {
      id: bar.id,
      project: bar.project,
      away: false,
      segments: segmentsOf(bar),
      minutesPerWeek: bar.minutesPerWeek,
      needsAttention: bar.needsAttention,
      version: bar.version,
      lastChangedBy: bar.lastChangedBy,
      lastChangedAt: bar.lastChangedAt,
    },
    {
      startsOn: bar.startsAt.date,
      startsAtMinute: bar.startsAt.minute,
      endsOn: bar.endsAt.date,
      endsAtMinute: bar.endsAt.minute,
      estimateMinutes: bar.estimateMinutes,
      title: bar.title,
      ...(bar.byClock === true ? { byClock: true } : {}),
      ...(bar.follows === true ? { follows: true } : {}),
      ...(bar.pushedMinutes !== undefined && bar.pushedMinutes > 0
        ? { pushedMinutes: bar.pushedMinutes }
        : {}),
      ...(bar.loggedMinutes !== undefined && bar.loggedMinutes > 0
        ? { loggedMinutes: bar.loggedMinutes }
        : {}),
      ...(bar.timerStartedAt ? { timerStartedAt: bar.timerStartedAt } : {}),
    },
  );

/** A leave bar as the details and the leave dialog take it. */
export const leaveAllocation = (bar: LeaveBar): BoardAllocation => ({
  id: bar.id,
  project: bar.project,
  away: true,
  segments: [
    { startsOn: bar.startsOn, endsOn: bar.endsOn, startsAtMinute: null, endsAtMinute: null },
  ],
  minutesPerWeek: bar.minutesPerWeek,
  needsAttention: bar.needsAttention,
  version: bar.version,
  lastChangedBy: bar.lastChangedBy,
  lastChangedAt: bar.lastChangedAt,
});
