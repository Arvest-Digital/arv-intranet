import type {
  AllocationBar,
  Board,
  BoardAllocation,
  BoardByPerson,
  BoardPersonRow,
  BoardRow,
  DayView,
  DayViewByPerson,
  DayViewPersonRow,
  DayViewRow,
  LeaveBar,
  MyDayView,
  MyDayViewByPerson,
  MySchedule,
  MyScheduleByPerson,
  MyTimeline,
  MyTimelineByPerson,
  Timeline,
  TimelineBlock,
  TimelineByPerson,
  TimelinePersonRow,
  TimelineRow,
  TimeOverlap,
} from '@arv/contracts/scheduling';
import { withEffort } from './allocation';

// Bridge, until the views move to project rows (schedule-effort-allocations T16–T20): the api now
// answers every schedule read with person rows (projects[] + leave[], T12); the components still
// draw the flat allocation list of schedule-daily-view. These map the new answers onto the old
// shapes, one segment per laid-out day for work and the whole-day range for leave. Delete this file
// once the last view reads `projects` / `leave` itself.

type PersonRows = Pick<BoardPersonRow, 'projects' | 'leave'>;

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

/** With the whole span, estimate and title the allocation form opens with (T14). */
const workAllocation = (bar: AllocationBar): BoardAllocation =>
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
    },
  );

const leaveAllocation = (bar: LeaveBar): BoardAllocation => ({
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

/** The project rows and the leave row as one flat list, work first, as the views draw it. */
export const flatAllocations = (rows: PersonRows): ReadonlyArray<BoardAllocation> => [
  ...rows.projects.flatMap((row) => row.allocations.map(workAllocation)),
  ...rows.leave.map(leaveAllocation),
];

const boardRow = ({ projects, leave, ...row }: BoardPersonRow): BoardRow => ({
  ...row,
  allocations: flatAllocations({ projects, leave }),
});

const dayViewRow = ({ projects, leave, ...row }: DayViewPersonRow): DayViewRow => ({
  ...row,
  allocations: flatAllocations({ projects, leave }),
});

/**
 * One day of a person as timeline blocks: each work piece on `date` at its time, leave on a leave
 * day filling the working hours.
 */
const timelineRow = (date: string, row: TimelinePersonRow): TimelineRow => {
  const hours = row.workingHours;
  const outside = (start: number, end: number) =>
    hours === null ? !row.incomplete : start < hours.startMinute || end > hours.endMinute;
  const pieces = row.projects.flatMap((r) =>
    r.allocations.flatMap((bar) =>
      bar.pieces
        .filter((p) => p.date === date)
        .map((p) => ({
          allocationId: bar.id,
          project: bar.project,
          span: { startMinute: p.startMinute, endMinute: p.endMinute },
        })),
    ),
  );
  const work = pieces.map(
    ({ allocationId, project, span }): TimelineBlock => ({
      allocationId,
      project,
      away: false,
      span,
      minutes: span.endMinute - span.startMinute,
      outsideWorkingHours: outside(span.startMinute, span.endMinute),
    }),
  );
  const leave =
    hours === null || !row.day.away
      ? []
      : row.leave
          .filter((bar) => bar.startsOn <= date && bar.endsOn >= date)
          .map(
            (bar): TimelineBlock => ({
              allocationId: bar.id,
              project: bar.project,
              away: true,
              span: hours,
              minutes: hours.endMinute - hours.startMinute,
              outsideWorkingHours: false,
            }),
          );
  // Work never overlaps under the queue (D-04); rows of the date range model still can.
  const byStart = [...pieces].sort((a, b) => a.span.startMinute - b.span.startMinute);
  const overlaps = byStart.flatMap((first, i) =>
    byStart.slice(i + 1).flatMap((second): TimeOverlap[] => {
      const startMinute = Math.max(first.span.startMinute, second.span.startMinute);
      const endMinute = Math.min(first.span.endMinute, second.span.endMinute);
      if (startMinute >= endMinute) return [];
      const side = ({ allocationId, project }: (typeof pieces)[number]) => ({
        allocationId,
        project,
      });
      return [{ date, startMinute, endMinute, allocations: [side(first), side(second)] }];
    }),
  );
  const { projects: _projects, leave: _leave, ...summary } = row;
  return {
    ...summary,
    blocks: [...leave, ...work].sort(
      (a, b) =>
        a.span.startMinute - b.span.startMinute ||
        Number(b.away) - Number(a.away) ||
        a.span.endMinute - b.span.endMinute,
    ),
    overlaps,
  };
};

export const boardFromPersonRows = ({ rows, ...board }: BoardByPerson): Board => ({
  ...board,
  rows: rows.map(boardRow),
});

export const myScheduleFromPersonRows = ({
  projects,
  leave,
  ...mine
}: MyScheduleByPerson): MySchedule => ({
  ...mine,
  allocations: flatAllocations({ projects, leave }),
});

export const dayViewFromPersonRows = ({ rows, ...view }: DayViewByPerson): DayView => ({
  ...view,
  rows: rows.map(dayViewRow),
});

export const myDayViewFromPersonRows = ({ row, ...view }: MyDayViewByPerson): MyDayView => ({
  ...view,
  row: dayViewRow(row),
});

export const timelineFromPersonRows = ({ date, rows }: TimelineByPerson): Timeline => ({
  date,
  rows: rows.map((row) => timelineRow(date, row)),
});

export const myTimelineFromPersonRows = ({ date, row }: MyTimelineByPerson): MyTimeline => ({
  date,
  row: timelineRow(date, row),
});
