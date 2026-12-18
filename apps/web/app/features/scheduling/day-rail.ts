import type { ProjectRef, TimelinePersonRow, TimeSpan } from '@arv/contracts/scheduling';
import type { TimelineDay } from './timeline';

// The day rail (owner ruling 2026-12-18, variant A): a person's summary row on the one-day
// timeline draws their working window as a rail and the day's work on it by the clock, so the row
// still tells the day when the person's project rows are folded. This module only lays it out.

/**
 * Where a piece of work lies against the day's limits: `in` the working window, `out` of it (by the
 * clock, before or after), or `over` — past the point where the day's work fills its window
 * (capacity + the reserve hour), counted from the day's first work.
 */
export type RailKind = 'in' | 'out' | 'over';

export type RailPart = TimeSpan & { readonly kind: RailKind; readonly project: ProjectRef };

/** Consecutive work outside the window, or over it: one label each. */
export type RailRun = TimeSpan & { readonly kind: Exclude<RailKind, 'in'> };

export type DayRail = {
  /** The working window, drawn as the rail; null on a day without one. */
  readonly window: TimeSpan | null;
  /** A leave day: the rail is hatched, and work on it is over (it counts above the leave). */
  readonly away: boolean;
  readonly parts: ReadonlyArray<RailPart>;
  readonly runs: ReadonlyArray<RailRun>;
  /** The minute the day's work reaches its capacity, when it does (on a day with a window). */
  readonly capacityAt: number | null;
  /** Where the day's figure goes: after the window or the last work, whichever ends later. */
  readonly endMinute: number | null;
};

/** The minute `limit` minutes of `work` (by start) are done, or null when there are fewer. */
function reached(work: ReadonlyArray<TimeSpan>, limit: number): number | null {
  let done = 0;
  for (const w of work) {
    const length = w.endMinute - w.startMinute;
    if (done + length >= limit) return w.startMinute + (limit - done);
    done += length;
  }
  return null;
}

/**
 * The rail of a person's day. Work is the pieces of its bars on `date` (a bar over several days
 * has one piece a day; ordinary work over the night has none in between). The work over the window
 * is what lies past the window's length of work: on a day without capacity (a holiday, a weekend)
 * and on a leave day all of it, as the overtime rule reads (overtime D-04, D-05); never on an incomplete
 * record, whose capacity is unknown.
 */
export function dayRail(row: TimelinePersonRow, day: TimelineDay, date: string): DayRail {
  const window = row.workingHours;
  const capacity = row.day.capacityMinutes;
  const away = row.day.away;
  const work = day.projects
    .flatMap(({ project, blocks }) =>
      blocks.flatMap((block) =>
        block.source.kind === 'work'
          ? block.source.bar.pieces
              .filter((p) => p.date === date && p.endMinute > p.startMinute)
              .map((p) => ({ startMinute: p.startMinute, endMinute: p.endMinute, project }))
          : [],
      ),
    )
    .sort((a, b) => a.startMinute - b.startMinute);
  const booked = work.reduce((sum, w) => sum + w.endMinute - w.startMinute, 0);

  // Hours past the employment end need attention, not overtime.
  const threshold =
    capacity === null || row.day.state === 'needs-attention'
      ? null
      : away || window === null
        ? 0
        : Math.max(capacity, window.endMinute - window.startMinute);
  const overFrom = threshold !== null && booked > threshold ? reached(work, threshold) : null;
  const capacityAt =
    window !== null && !away && capacity !== null && capacity > 0 && booked >= capacity
      ? reached(work, capacity)
      : null;

  const cuts = [
    ...(window ? [window.startMinute, window.endMinute] : []),
    ...(overFrom !== null ? [overFrom] : []),
  ];
  const parts: RailPart[] = [];
  for (const w of work) {
    const points = [
      w.startMinute,
      ...cuts.filter((c) => c > w.startMinute && c < w.endMinute),
      w.endMinute,
    ].sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i++) {
      const startMinute = points[i] as number;
      const endMinute = points[i + 1] as number;
      // The window's end and the over point may fall on the same minute.
      if (endMinute === startMinute) continue;
      const kind: RailKind =
        overFrom !== null && startMinute >= overFrom
          ? 'over'
          : window === null || (startMinute >= window.startMinute && endMinute <= window.endMinute)
            ? 'in'
            : 'out';
      parts.push({ startMinute, endMinute, kind, project: w.project });
    }
  }

  const runs: RailRun[] = [];
  for (const part of parts) {
    if (part.kind === 'in') continue;
    const last = runs.at(-1);
    if (last && last.kind === part.kind && last.endMinute === part.startMinute) {
      runs[runs.length - 1] = { ...last, endMinute: part.endMinute };
    } else {
      runs.push({ startMinute: part.startMinute, endMinute: part.endMinute, kind: part.kind });
    }
  }

  const lastEnd = work.length > 0 ? Math.max(...work.map((w) => w.endMinute)) : null;
  const endMinute =
    window === null
      ? lastEnd
      : lastEnd === null
        ? window.endMinute
        : Math.max(window.endMinute, lastEnd);
  return { window, away, parts, runs, capacityAt, endMinute };
}
