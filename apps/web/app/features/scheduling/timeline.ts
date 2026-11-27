import type { TimelineBlock, TimelineRow, TimeSpan } from '@arv/contracts/scheduling';
import { PATHS } from '~/shared/paths';
import { addDays, isIsoDate, windowLimits } from './board';
import { dayName } from './day-view';

// The one-day timeline (schedule-daily-view AC-21, ADR-0001): its own route with `date=` and the
// board's team and project filters, always grouped by resource. The server sends the blocks,
// working hours, free time and overlaps; the time axis is a rendering rule worked out here
// (api-sync-report Notes).

/** The timeline's state, all of it in the URL. */
export type TimelineParams = {
  /** The day shown, or none for today. */
  readonly date: string | null;
  readonly team: string | null;
  readonly project: string | null;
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
  };
}

/** The timeline page's URL for `params` with `patch` applied. */
export function timelineHref(params: TimelineParams, patch: Partial<TimelineParams> = {}): string {
  const next = { ...params, ...patch };
  const search = new URLSearchParams();
  if (next.date) search.set('date', next.date);
  if (next.team) search.set('team', next.team);
  if (next.project) search.set('project', next.project);
  const query = search.toString();
  return query ? `${PATHS.timeline}?${query}` : PATHS.timeline;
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

// ---------- the axis ----------

/** The axis covers at least 08:00–18:00 (AC-21). */
export const AXIS_START = 8 * 60;
export const AXIS_END = 18 * 60;

export type TimelineAxis = {
  readonly startMinute: number;
  readonly endMinute: number;
  /** Each whole hour from the start, for the hour ticks (the last one is the end, unlabelled). */
  readonly hours: ReadonlyArray<number>;
};

/**
 * At least 08:00–18:00, widened to the whole hours around the earliest start and latest end shown:
 * every block and every working-hours band (AC-21).
 */
export function timelineAxis(rows: ReadonlyArray<TimelineRow>): TimelineAxis {
  let start = AXIS_START;
  let end = AXIS_END;
  for (const row of rows) {
    const spans = [
      ...row.blocks.map((b) => b.span),
      ...(row.workingHours ? [row.workingHours] : []),
    ];
    for (const span of spans) {
      start = Math.min(start, Math.floor(span.startMinute / 60) * 60);
      end = Math.max(end, Math.ceil(span.endMinute / 60) * 60);
    }
  }
  const hours: number[] = [];
  for (let m = start; m < end; m += 60) hours.push(m);
  return { startMinute: start, endMinute: end, hours };
}

/** Where `span` sits within `within` (the axis, or a block), as CSS percentages of its width. */
export function placeIn(span: TimeSpan, within: TimeSpan) {
  const width = within.endMinute - within.startMinute;
  return {
    left: `${((span.startMinute - within.startMinute) / width) * 100}%`,
    width: `${((span.endMinute - span.startMinute) / width) * 100}%`,
  };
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
