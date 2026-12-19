import type {
  AllocationBar,
  LeaveBar,
  ProjectRef,
  TimelineBlock,
  TimelinePersonRow,
  TimelineRow,
  TimeOverlap,
  TimeSpan,
} from '@arv/contracts/scheduling';
import { PATHS } from '~/shared/paths';
import { addDays, type BoardView, isIsoDate, lastWorkDay, windowLimits } from './board';
import { dayName } from './day-view';
import type { TimeScale } from './gesture';

// The one-day timeline (schedule-daily-view AC-21, ADR-0001): its own route with `date=` and the
// board's team and project filters, by resource or by project (`view`). The server sends the blocks,
// working hours, free time and overlaps; the time axis is a rendering rule worked out here
// (api-sync-report Notes).

/** The timeline's state, all of it in the URL. */
export type TimelineParams = {
  /** The day shown, or none for today. */
  readonly date: string | null;
  readonly team: string | null;
  readonly project: string | null;
  /** Rows by person (the default) or regrouped by project (owner, 2026-12-19). */
  readonly view: BoardView;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads the timeline's search params; a value that can't be right is dropped. */
export function parseTimelineParams(search: URLSearchParams): TimelineParams {
  const date = search.get('date') ?? '';
  const team = search.get('team') ?? '';
  const project = search.get('project') ?? '';
  return {
    date: isIsoDate(date) ? date : null,
    team: UUID.test(team) ? team : null,
    project: UUID.test(project) ? project : null,
    view: search.get('view') === 'project' ? 'project' : 'people',
  };
}

/** The timeline page's URL for `params` with `patch` applied. */
export function timelineHref(
  params: Omit<TimelineParams, 'view'> & { readonly view?: TimelineParams['view'] },
  patch: Partial<TimelineParams> = {},
): string {
  const next = { ...params, ...patch };
  const search = new URLSearchParams();
  if (next.date) search.set('date', next.date);
  if (next.team) search.set('team', next.team);
  if (next.project) search.set('project', next.project);
  if (next.view === 'project') search.set('view', 'project');
  const query = search.toString();
  return query ? `${PATHS.timeline}?${query}` : PATHS.timeline;
}

/**
 * The own timeline (AC-30): the own schedule page at `zoom=timeline`, for `date` or today. The own
 * schedule keeps its zooms on one page, so it carries no filters.
 */
export function myTimelineHref(date: string | null): string {
  const search = new URLSearchParams({ zoom: 'timeline' });
  if (date) search.set('date', date);
  return `${PATHS.mySchedule}?${search.toString()}`;
}

/**
 * Previous / today / next day, inside the day view's limits (AC-02): a day may be shown when its
 * ISO week may, so from the Monday 12 months back to the Sunday 52 weeks ahead. Null when disabled.
 */
export function dayNav(today: string, date: string) {
  const { earliest, latest } = windowLimits(today, 1);
  const last = addDays(latest, 6);
  const prev = addDays(date, -1);
  const next = addDays(date, 1);
  return {
    prev: prev >= earliest ? prev : null,
    next: next <= last ? next : null,
    today: date === today ? null : today,
  };
}

/** «Tue 24 Nov 2026». */
export const timelineDayName = (date: string) => `${dayName(date)} ${date.slice(0, 4)}`;

const pad = (n: number) => String(n).padStart(2, '0');

/** 540 → «09:00»; a time off the whole minute keeps its seconds, «15:24:30» (AC-27b). */
export function clockOf(minute: number): string {
  const seconds = Math.round(minute * 60);
  const text = `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}`;
  return seconds % 60 === 0 ? text : `${text}:${pad(seconds % 60)}`;
}

/** «09:00–13:00». */
export const timeSpanText = (span: TimeSpan) =>
  `${clockOf(span.startMinute)}–${clockOf(span.endMinute)}`;

/** Spans joined where they overlap or touch, in order: when anyone works, for a project's row. */
export function joinSpans(spans: ReadonlyArray<TimeSpan>): ReadonlyArray<TimeSpan> {
  const sorted = [...spans].sort((a, b) => a.startMinute - b.startMinute);
  const joined: TimeSpan[] = [];
  for (const span of sorted) {
    const last = joined.at(-1);
    if (last && span.startMinute <= last.endMinute) {
      joined[joined.length - 1] = {
        startMinute: last.startMinute,
        endMinute: Math.max(last.endMinute, span.endMinute),
      };
    } else joined.push({ startMinute: span.startMinute, endMinute: span.endMinute });
  }
  return joined;
}

// ---------- the axis ----------

/** The axis covers the whole day, 00:00–24:00 (AC-21, amended by the owner's ruling of 2026-12-09, S-3). */
export const AXIS_START = 0;
export const AXIS_END = 24 * 60;
/** The hour the timeline's scroller opens on: 08:00 at its left edge (AC-21, S-3). */
export const AXIS_OPEN_AT = 8 * 60;

export type TimelineAxis = {
  readonly startMinute: number;
  readonly endMinute: number;
  /** Each whole hour from the start, for the hour ticks (the last one is the end, unlabelled). */
  readonly hours: ReadonlyArray<number>;
};

/**
 * The timeline's axis: always the whole day, 00:00–24:00, whatever it shows (AC-21 as amended:
 * it no longer widens around the blocks), so every block and working-hours band fits.
 */
export const TIMELINE_AXIS: TimelineAxis = {
  startMinute: AXIS_START,
  endMinute: AXIS_END,
  hours: Array.from({ length: (AXIS_END - AXIS_START) / 60 }, (_, i) => AXIS_START + i * 60),
};

/** Where `span` sits within `within` (the axis, or a block), as CSS percentages of its width. */
export function placeIn(span: TimeSpan, within: TimeSpan) {
  const width = within.endMinute - within.startMinute;
  return {
    left: `${((span.startMinute - within.startMinute) / width) * 100}%`,
    width: `${((span.endMinute - span.startMinute) / width) * 100}%`,
  };
}

/**
 * A span's part on `date` as the timeline draws it (planner-tracker AC-09): from its start, or the
 * day's start where it began earlier; to its end, or the day's end where it goes on. The day's
 * edges are the working hours (`hours`), or 00:00 and 24:00 for work by the clock or a day
 * without working hours. Null when the span has no time on the day.
 */
export function spanOnDay(
  span: {
    readonly startsAt: { readonly date: string; readonly minute: number };
    readonly endsAt: { readonly date: string; readonly minute: number };
    readonly byClock?: boolean | undefined;
  },
  date: string,
  hours: TimeSpan | null,
): TimeSpan | null {
  if (span.startsAt.date > date || span.endsAt.date < date) return null;
  const clock = span.byClock === true || hours === null;
  const startMinute =
    span.startsAt.date < date ? (clock ? AXIS_START : hours.startMinute) : span.startsAt.minute;
  const endMinute =
    span.endsAt.date > date ? (clock ? AXIS_END : hours.endMinute) : span.endsAt.minute;
  return endMinute > startMinute ? { startMinute, endMinute } : null;
}

// ---------- blocks ----------

/**
 * The parts of a block the server marked outside working hours (AC-26): what lies before or after
 * them, or the whole block on a day with none.
 */
export function outsideParts(
  block: TimelineBlock,
  workingHours: TimeSpan | null,
): ReadonlyArray<TimeSpan> {
  if (!block.outsideWorkingHours) return [];
  if (workingHours === null) return [block.span];
  const parts: TimeSpan[] = [];
  const { startMinute, endMinute } = block.span;
  if (startMinute < workingHours.startMinute) {
    parts.push({ startMinute, endMinute: Math.min(endMinute, workingHours.startMinute) });
  }
  if (endMinute > workingHours.endMinute) {
    parts.push({ startMinute: Math.max(startMinute, workingHours.endMinute), endMinute });
  }
  return parts;
}

/**
 * A lane per block, in the order given (the server sends them by start, leave first): a block takes
 * the first lane where it shares no time with the blocks already there, so work on a leave day and
 * a time overlap stack instead of hiding each other (AC-22, AC-25).
 */
export function blockLanes(blocks: ReadonlyArray<TimelineBlock>): ReadonlyArray<number> {
  const ends: number[] = [];
  return blocks.map((block) => {
    let lane = ends.findIndex((end) => end <= block.span.startMinute);
    if (lane < 0) lane = ends.length;
    ends[lane] = block.span.endMinute;
    return lane;
  });
}

// ---------- project rows on the day (schedule-effort-allocations D-15, AC-14, T18) ----------

/**
 * One allocation's part on the day: its time that day as a timeline block, the bar or leave it
 * comes from, and whether it runs on other days too (its part here carries a «continues» mark).
 */
export type DayBlock = TimelineBlock & {
  readonly source:
    | { readonly kind: 'work'; readonly bar: AllocationBar }
    | { readonly kind: 'leave'; readonly leave: LeaveBar };
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
};

/** One project row of a person on the day: its bars' parts that day. */
export type DayProjectRow = {
  readonly project: ProjectRef;
  readonly blocks: ReadonlyArray<DayBlock>;
};

/** A person's day under their summary: one row per project, the leave row, and any overlaps. */
export type TimelineDay = {
  readonly projects: ReadonlyArray<DayProjectRow>;
  readonly leave: ReadonlyArray<DayBlock>;
  /** Work booked twice (old date-range rows; the queue never overlaps work, D-04). */
  readonly overlaps: ReadonlyArray<TimeOverlap>;
};

/**
 * A person row of the timeline read as the day draws it: each work bar's pieces on `date` as one
 * block from its first piece's start to its last piece's end; leave covering the day filling the
 * working hours (none on a day without them); the overlaps between work blocks.
 */
export function timelineDay(row: TimelinePersonRow, date: string): TimelineDay {
  const hours = row.workingHours;
  const outside = (span: TimeSpan) =>
    hours === null
      ? !row.incomplete
      : span.startMinute < hours.startMinute || span.endMinute > hours.endMinute;
  const workBlock = (bar: AllocationBar): DayBlock | null => {
    const pieces = bar.pieces.filter((p) => p.date === date);
    const first = pieces[0];
    if (first === undefined) return null;
    const span = {
      startMinute: Math.min(...pieces.map((p) => p.startMinute)),
      endMinute: Math.max(...pieces.map((p) => p.endMinute)),
    };
    return {
      allocationId: bar.id,
      project: bar.project,
      away: false,
      span,
      minutes: pieces.reduce((sum, p) => sum + p.endMinute - p.startMinute, 0),
      outsideWorkingHours: outside(span),
      source: { kind: 'work', bar },
      continuesBefore: bar.startsAt.date < date,
      continuesAfter: lastWorkDay(bar) > date,
    };
  };
  const projects = row.projects.map((r) => ({
    project: r.project,
    blocks: r.allocations
      .map(workBlock)
      .filter((b): b is DayBlock => b !== null)
      .sort((a, b) => a.span.startMinute - b.span.startMinute),
  }));
  const leave =
    hours === null
      ? []
      : row.leave
          .filter((l) => l.startsOn <= date && l.endsOn >= date)
          .map(
            (l): DayBlock => ({
              allocationId: l.id,
              project: l.project,
              away: true,
              span: hours,
              minutes: hours.endMinute - hours.startMinute,
              outsideWorkingHours: false,
              source: { kind: 'leave', leave: l },
              continuesBefore: l.startsOn < date,
              continuesAfter: l.endsOn > date,
            }),
          );
  const work = projects
    .flatMap((r) => r.blocks)
    .sort((a, b) => a.span.startMinute - b.span.startMinute);
  const overlaps = work.flatMap((first, i) =>
    work.slice(i + 1).flatMap((second): TimeOverlap[] => {
      const startMinute = Math.max(first.span.startMinute, second.span.startMinute);
      const endMinute = Math.min(first.span.endMinute, second.span.endMinute);
      if (startMinute >= endMinute || first.project === null || second.project === null) return [];
      return [
        {
          date,
          startMinute,
          endMinute,
          allocations: [
            { allocationId: first.allocationId, project: first.project },
            { allocationId: second.allocationId, project: second.project },
          ],
        },
      ];
    }),
  );
  return { projects, leave, overlaps };
}

/** Exact hours of a block: 135 → «2.25», 240 → «4». */
export const blockHours = (minutes: number) => String(Number((minutes / 60).toFixed(2)));

/**
 * The timeline's time scale for the shared gesture layer (ADR-0003 «Steps per view»): 15 working
 * minutes (`quarter`) over the one day shown. `track` measures the axis column at call time (it
 * follows scroll); null before layout. A span reaching into another day is drawn to the edge of
 * the person's working hours (`hours`), where its piece on this day starts or ends: work is laid
 * out over working time only (ADR-0001), except a span by the clock, which runs in clock time and
 * past 24:00 goes on from 00:00 (overtime D-01, D-09). Without working hours, to the axis edge. The grid's scale
 * passes no `hours`; each row's bars take the row's own (open question 4, 2026-12-03).
 */
export function timelineScale({
  date,
  axis,
  track,
  hours = null,
}: {
  readonly date: string;
  readonly axis: Pick<TimelineAxis, 'startMinute' | 'endMinute'>;
  readonly track: () => { readonly left: number; readonly width: number } | null;
  readonly hours?: TimeSpan | null;
}): TimeScale {
  const length = axis.endMinute - axis.startMinute;
  const clamp = (minute: number) => Math.min(axis.endMinute, Math.max(axis.startMinute, minute));
  const dayStart = clamp(hours?.startMinute ?? axis.startMinute);
  const dayEnd = clamp(hours?.endMinute ?? axis.endMinute);
  return {
    scale: 'quarter',
    from: date,
    weeks: 1,
    at: (clientX) => {
      const t = track();
      if (!t || t.width <= 0) return null;
      const share = Math.min(1, Math.max(0, (clientX - t.left) / t.width));
      return { date, minute: axis.startMinute + share * length };
    },
    extent: (span) => {
      const t = track();
      if (!t || t.width <= 0) return null;
      const x = (minute: number) => t.left + ((minute - axis.startMinute) / length) * t.width;
      const clock = span.byClock === true;
      const start =
        span.startsAt.date < date
          ? clock
            ? axis.startMinute
            : dayStart
          : span.startsAt.date > date
            ? axis.endMinute
            : clamp(span.startsAt.minute);
      // By the clock it runs to 24:00 and on from 00:00 (overtime D-01, D-09): to the axis edges.
      const end =
        span.endsAt.date > date
          ? clock
            ? axis.endMinute
            : dayEnd
          : span.endsAt.date < date
            ? axis.startMinute
            : clamp(span.endsAt.minute);
      return { left: x(start), right: x(end) };
    },
  };
}

/**
 * Leave's scale on the timeline (owner ruling 2026-12-03 on open question 5; ADR-0003 «Leave on
 * the timeline»): leave moves by whole working days and the window is one day, so the pointer aims
 * by steps: dragged past the day's start (over the names) one working day back, past its end one
 * on, back inside the day where it was. The keys step further (the table reaches a week each way).
 * Leave on the day is drawn over the working hours (`hours`), else the whole axis; moved off the
 * day, at the edge it left by.
 */
export function timelineLeaveScale({
  date,
  axis,
  track,
  hours = null,
}: {
  readonly date: string;
  readonly axis: Pick<TimelineAxis, 'startMinute' | 'endMinute'>;
  readonly track: () => { readonly left: number; readonly width: number } | null;
  readonly hours?: TimeSpan | null;
}): TimeScale {
  const base = timelineScale({ date, axis, track });
  const length = axis.endMinute - axis.startMinute;
  const covered = hours ?? { startMinute: axis.startMinute, endMinute: axis.endMinute };
  return {
    ...base,
    stepAt: (clientX) => {
      const t = track();
      if (!t || t.width <= 0) return null;
      return clientX < t.left ? -1 : clientX > t.left + t.width ? 1 : 0;
    },
    extent: (span) => {
      const t = track();
      if (!t || t.width <= 0) return null;
      const x = (minute: number) => t.left + ((minute - axis.startMinute) / length) * t.width;
      if (span.endsAt.date < date) return { left: x(axis.startMinute), right: x(axis.startMinute) };
      if (span.startsAt.date > date) return { left: x(axis.endMinute), right: x(axis.endMinute) };
      return { left: x(covered.startMinute), right: x(covered.endMinute) };
    },
  };
}

/** A time range selected on empty space in a person's row (AC-12): what «New allocation» opens with. */
export type TimeSelection = {
  readonly employeeId: string;
  /** The project of the row it was selected in; null on the person's summary row. */
  readonly projectId: string | null;
  readonly date: string;
  readonly startMinute: number;
  readonly endMinute: number;
};

const QUARTER = 15;

/**
 * The range between the press and the pointer, on the 15-minute grid and inside the axis: both ends
 * round to the nearest quarter, either way round. Empty (start = end) when it spans no quarter.
 */
export function selectionRange(
  axis: Pick<TimelineAxis, 'startMinute' | 'endMinute'>,
  from: number,
  to: number,
): TimeSpan {
  const snap = (minute: number) =>
    Math.min(axis.endMinute, Math.max(axis.startMinute, Math.round(minute / QUARTER) * QUARTER));
  const [a, b] = [snap(from), snap(to)].sort((x, y) => x - y) as [number, number];
  return { startMinute: a, endMinute: b };
}

/**
 * A click on the track without a drag: the hour cell under the pointer, from its full hour, an
 * hour long (cut at the axis end), as a click on a day cell selects that day.
 */
export function clickRange(
  axis: Pick<TimelineAxis, 'startMinute' | 'endMinute'>,
  minute: number,
): TimeSpan {
  const hour = Math.min(axis.endMinute - QUARTER, Math.max(axis.startMinute, minute));
  const full = Math.floor(hour / 60) * 60;
  return {
    startMinute: Math.max(axis.startMinute, full),
    endMinute: Math.min(axis.endMinute, full + 60),
  };
}

// ---------- the own day as a list (AC-30, phones) ----------

export type MyTimelineItem =
  | { readonly kind: 'block'; readonly span: TimeSpan; readonly block: TimelineBlock }
  | { readonly kind: 'overlap'; readonly span: TimeSpan; readonly overlap: TimeOverlap }
  | { readonly kind: 'free'; readonly span: TimeSpan };

const ITEM_ORDER: Record<MyTimelineItem['kind'], number> = { block: 0, overlap: 1, free: 2 };

/**
 * The own day top to bottom (AC-30, the 390 px layout): blocks, overlaps and free time by start;
 * at the same start a block comes before the overlap it is part of, and blocks keep the server's
 * order (leave first, so the work drawn over it follows, AC-22).
 */
export function myTimelineItems(row: TimelineRow): ReadonlyArray<MyTimelineItem> {
  const items: MyTimelineItem[] = [
    ...row.blocks.map((block) => ({ kind: 'block' as const, span: block.span, block })),
    ...row.overlaps.map((overlap) => ({
      kind: 'overlap' as const,
      span: { startMinute: overlap.startMinute, endMinute: overlap.endMinute },
      overlap,
    })),
    ...row.freeTime.map((span) => ({ kind: 'free' as const, span })),
  ];
  // Array.prototype.sort is stable, so equal keys keep the order above.
  return items.sort(
    (a, b) => a.span.startMinute - b.span.startMinute || ITEM_ORDER[a.kind] - ITEM_ORDER[b.kind],
  );
}
