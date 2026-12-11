import type {
  AllocationBar,
  DayCell,
  DayViewByPerson,
  DayViewPersonRow,
} from '@arv/contracts/scheduling';
import {
  addDays,
  type CellKind,
  dayMonth,
  isoWeek,
  NO_TEAM,
  type ProjectGroup,
  STATE_LABEL,
  type StateKind,
  weekdayIndex,
  weekdayShort,
} from './board';
import type { Instant, Span, TimeScale } from './gesture';

// The day view (schedule-daily-view AC-01, AC-01b, AC-05): the server sends one cell per
// resource-day, the same week figures as the board and the person rows (projects and leave); this
// module only shapes them for display. Figures are exact minutes and are rounded here, to the half
// hour.

/** The window a day grid draws: a day view's answer, or the own schedule's days. */
export type DayGridData = Pick<DayViewByPerson, 'from' | 'to' | 'days'>;

// ---------- dates ----------

export { weekdayIndex, weekdayShort };

/** «Mon 16 Nov». */
export const dayName = (iso: string) => `${weekdayShort(iso)} ${dayMonth(iso)}`;

/** «Mon 16 Nov – Wed 25 Nov», or one day. */
export const dayRangeName = (from: string, to: string) =>
  from === to ? dayName(from) : `${dayName(from)} – ${dayName(to)}`;

/** «W47» on the first day of each ISO week in the window (and on the window's first day). */
export const weekMark = (iso: string, index: number) =>
  index === 0 || weekdayIndex(iso) === 0 ? `W${isoWeek(iso)}` : null;

// ---------- figures ----------

/** Hours rounded to the nearest half hour for display: «4», «4.5», «16» (AC-01). */
export function halfHours(minutes: number): string {
  const h = Math.round(minutes / 30) / 2;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

/** What one day cell shows. */
export type DayCellView = {
  /** `away` for a leave day; a leave day with work hours on it stays `overbooked` (AC-01). */
  readonly kind: StateKind;
  readonly label: string;
  /** «4/8», «0/8», «Away», «Away · 4h», «—» (non-working) or «?» (capacity unknown). */
  readonly figure: string;
  /** «+1h over» (above the day's window), «Capacity unknown», «Past end date». */
  readonly note: string | null;
  /** A leave day (also when overbooked by work on it). */
  readonly away: boolean;
  /** Booked share of capacity, 0–100. */
  readonly fill: number;
  /** Two non-leave allocations share time this day: «Booked twice» (schedule-daily-view AC-25). */
  readonly timeOverlap: boolean;
  /** The whole cell in words, for the accessible name and tooltip. */
  readonly description: string;
};

/**
 * The minutes a day lies above the line it is judged overbooked against (working-day-lunch
 * ADR-0001 C2, as the api judges it): its window (capacity + the reserve hour, `workingHours`) on a
 * day with capacity, its capacity on a leave day (the reserve is not added there), nothing on a
 * day without capacity.
 */
const minutesOver = (cell: DayCell): number => {
  if (cell.capacityMinutes === null) return 0;
  const window = cell.workingHours
    ? cell.workingHours.endMinute - cell.workingHours.startMinute
    : cell.capacityMinutes;
  const threshold = cell.away ? cell.capacityMinutes : Math.max(cell.capacityMinutes, window);
  return Math.max(0, cell.allocatedMinutes - threshold);
};

/**
 * One day's display. Leave fills the day's capacity (it counts as the day's share of the contract
 * hours), so the work on a leave day is what lies above that capacity. Leave on an incomplete
 * record has no size, so there all allocated minutes are work. The figure and fill stay against
 * capacity, so a 9h day of 8h capacity reads «Fully booked · 9/8»; the api calls a day overbooked
 * only above its window (C2), and the note gives the hours above that.
 */
export function dayCellView(cell: DayCell): DayCellView {
  const allocated = halfHours(cell.allocatedMinutes);
  const capacity = cell.capacityMinutes === null ? null : halfHours(cell.capacityMinutes);
  const base: CellKind =
    cell.state === 'partly-booked' &&
    cell.capacityMinutes !== null &&
    cell.allocatedMinutes >= cell.capacityMinutes
      ? 'fully-booked'
      : cell.state;
  const kind: StateKind =
    cell.away && (base === 'free' || base === 'partly-booked' || base === 'fully-booked')
      ? 'away'
      : base;
  const work = cell.away
    ? cell.capacityMinutes === null
      ? cell.allocatedMinutes
      : Math.max(0, cell.allocatedMinutes - cell.capacityMinutes)
    : cell.allocatedMinutes;

  let figure = `${allocated}/${capacity ?? '?'}`;
  let note: string | null = null;
  if (kind === 'non-working') figure = '—';
  if (kind === 'incomplete-record') {
    figure = '?';
    note = 'Capacity unknown';
  }
  if (kind === 'overbooked' && cell.capacityMinutes !== null) {
    // Rounded up to the half hour, so a sliver over never reads «+0h over».
    note = `+${halfHours(Math.ceil(minutesOver(cell) / 30) * 30)}h over`;
  }
  if (kind === 'needs-attention') note = 'Past end date';
  if (cell.away) figure = work > 0 ? `Away · ${halfHours(work)}h` : 'Away';

  const fill =
    cell.capacityMinutes && cell.capacityMinutes > 0
      ? Math.min(100, Math.round((cell.allocatedMinutes / cell.capacityMinutes) * 100))
      : 0;
  const label = STATE_LABEL[kind];
  const parts = [
    label,
    cell.away && kind !== 'away' ? 'away' : null,
    cell.away && work > 0 ? `${halfHours(work)}h of work` : null,
    cell.away || kind === 'non-working' || kind === 'incomplete-record'
      ? null
      : `${allocated}h of ${capacity}h`,
    kind === 'incomplete-record' ? 'capacity unknown' : note,
    cell.timeOverlap ? 'booked twice' : null,
  ];
  return {
    kind,
    label,
    figure,
    note,
    away: cell.away,
    fill,
    timeOverlap: cell.timeOverlap,
    description: parts.filter(Boolean).join(' · '),
  };
}

// ---------- hours in day cells (schedule-effort-allocations T17; D-13, AC-09, AC-10, AC-13) ----------

/**
 * What placing time in a person's day cells reads of their row; its bars, when given, widen a
 * cell to the work booked by the clock there (overtime D-01).
 */
export type WorkingRow = Pick<DayViewPersonRow, 'workingDayStartMinute' | 'days'> & {
  readonly projects?: DayViewPersonRow['projects'];
};

/**
 * A day's working window as the api sends it (`DayCell.workingHours`, working-day-lunch ADR-0001
 * D1: start + capacity + the reserve hour), or null when it has none to draw (non-working,
 * unknown, after a hidden employment end).
 */
const workingHoursOf = (cell: DayCell | undefined) => {
  const hours = cell?.workingHours;
  return hours && hours.endMinute > hours.startMinute
    ? { start: hours.startMinute, length: hours.endMinute - hours.startMinute }
    : null;
};

/** Clock time booked on one day, in minutes of that day (overtime D-01). */
type ClockTime = { readonly date: string; readonly start: number; readonly end: number };

/**
 * The clock time a by-clock span takes on each day it covers (overtime D-01, D-09: clock time,
 * past 24:00 on from 00:00 of the next day); none for ordinary work. A gesture widens the cells
 * with it, so an aimed evening or a night after it draws inside the cell.
 */
const clockTimeOf = (span: Span): ClockTime[] => {
  if (span.byClock !== true) return [];
  const days: ClockTime[] = [];
  for (let date = span.startsAt.date; date <= span.endsAt.date; date = addDays(date, 1)) {
    days.push({
      date,
      start: date === span.startsAt.date ? span.startsAt.minute : 0,
      end: date === span.endsAt.date ? span.endsAt.minute : 1440,
    });
  }
  return days;
};

/**
 * Each day's cell span: its working window, widened to any piece booked by the clock that day
 * (overtime D-01: an evening block 18:00–21:00 on a 09:00–18:00 day draws inside the cell instead
 * of collapsing at its edge), and to `extra` clock time (a by-clock span a gesture aims at). A day
 * without a window spreads the whole day already.
 */
function cellHours(
  row: WorkingRow,
  extra: ReadonlyArray<ClockTime> = [],
): Map<string, { start: number; length: number } | null> {
  const byClock = new Map<string, { start: number; end: number }>();
  const pieces = (row.projects ?? [])
    .flatMap((p) => p.allocations)
    .filter((bar) => bar.byClock === true)
    .flatMap((bar) =>
      bar.pieces.map((piece) => ({
        date: piece.date,
        start: piece.startMinute,
        end: piece.endMinute,
      })),
    );
  for (const piece of [...pieces, ...extra]) {
    const seen = byClock.get(piece.date);
    byClock.set(piece.date, {
      start: Math.min(seen?.start ?? piece.start, piece.start),
      end: Math.max(seen?.end ?? piece.end, piece.end),
    });
  }
  return new Map(
    row.days.map((cell) => {
      const hours = workingHoursOf(cell);
      const clock = byClock.get(cell.date);
      if (hours === null || clock === undefined) return [cell.date, hours];
      const start = Math.min(hours.start, clock.start);
      const end = Math.max(hours.start + hours.length, clock.end);
      return [cell.date, { start, length: end - start }];
    }),
  );
}

/**
 * The day column under `clientX` and how far into it, on a grid of equal day columns from
 * `days[0]`. Kept inside the window on the right; to the left it goes on counting days before the
 * window (owner ruling 2026-12-03, open questions housekeeping): a move's table lists starts before
 * the window, and the pointer reaches them as the keys do. Still no auto-scroll.
 */
export function dayColumnAt(
  days: ReadonlyArray<string>,
  columns: { readonly left: number; readonly width: number },
  clientX: number,
): { readonly date: string; readonly share: number } {
  const first = days[0] ?? '';
  const offset = Math.min(days.length * columns.width - 1, clientX - columns.left);
  const i = Math.floor(offset / columns.width);
  const share = (offset - i * columns.width) / columns.width;
  return { date: i < 0 ? addDays(first, i) : (days[i] ?? first), share };
}

/**
 * Where an instant lies on a person's day columns, in days from the window's first day (0 = its
 * left edge, `days.length` = its right edge), clipped to the window. A day cell is the person's
 * working hours that day as the api sends them (`DayCell.workingHours`), so 14:00 on an
 * 09:00–18:00 day lies 5/9 into its cell. A day without working hours (weekend, holiday, an
 * incomplete record) spreads the whole day over its cell.
 */
export function dayPosition(
  days: ReadonlyArray<string>,
  row: WorkingRow,
  extra: ReadonlyArray<ClockTime> = [],
): (at: Instant) => number {
  const index = new Map(days.map((date, i) => [date, i]));
  const cells = cellHours(row, extra);
  const first = days[0] ?? '';
  const last = days[days.length - 1] ?? '';
  return (at) => {
    if (at.date < first) return 0;
    if (at.date > last) return days.length;
    const i = index.get(at.date) ?? 0;
    const hours = cells.get(at.date) ?? null;
    const share = hours ? (at.minute - hours.start) / hours.length : at.minute / 1440;
    return i + Math.min(1, Math.max(0, share));
  };
}

/**
 * The gesture layer's time scale on one person's day columns (ADR-0003, T17): the hour step
 * (`day`), and a pointer read against that person's working hours in each cell — the inverse of
 * `dayPosition`. `columns` measures the first day column at call time (it follows scroll).
 *
 * A by-clock move (overtime AC-11) reads the pointer over each day's whole 00:00–24:00, so an
 * evening is reachable on any day, not only where the row already holds by-clock work; and a
 * by-clock span is drawn on cells widened to its own clock time, so an aimed evening draws inside
 * its day's cell instead of collapsing at the edge.
 */
export function workingHoursScale({
  days,
  weeks,
  row,
  columns,
}: {
  readonly days: ReadonlyArray<string>;
  readonly weeks: number;
  readonly row: WorkingRow;
  readonly columns: () => { readonly left: number; readonly width: number } | null;
}): TimeScale {
  const position = dayPosition(days, row);
  const cells = cellHours(row);
  const first = days[0] ?? '';
  const usual = workingHoursOf(row.days.find((cell) => workingHoursOf(cell) !== null));
  return {
    scale: 'day',
    from: first,
    weeks,
    at: (clientX, options) => {
      const c = columns();
      if (!c || c.width <= 0 || days.length === 0) return null;
      // Left of the window it counts days before it (`dayColumnAt`); their cells are not read,
      // so they take the window's usual working hours.
      const { date, share } = dayColumnAt(days, c, clientX);
      const hours =
        options?.anyTime === true ? null : date < first ? usual : (cells.get(date) ?? null);
      const minute = hours ? hours.start + share * hours.length : share * 1440;
      return { date, minute: Math.min(1439, Math.round(minute)) };
    },
    extent: (span: Span) => {
      const c = columns();
      if (!c || c.width <= 0 || days.length === 0) return null;
      const place = span.byClock === true ? dayPosition(days, row, clockTimeOf(span)) : position;
      return {
        left: c.left + place(span.startsAt) * c.width,
        right: c.left + place(span.endsAt) * c.width,
      };
    },
  };
}

/** Where a span lies on the day columns, in days (fractions within a day); null outside the window. */
export function hourPlace(
  position: (at: Instant) => number,
  span: Span,
): { readonly start: number; readonly span: number } | null {
  const start = position(span.startsAt);
  const end = position(span.endsAt);
  return end > start ? { start, span: end - start } : null;
}

/**
 * The part of a work bar past the employment end or the project close (D-17, AC-08): from its
 * first marked piece to its end, as a share of the bar from its left edge. Null when no piece in
 * the window is marked, or the viewer may not see the mark (AC-22).
 */
export function hourOverflowShare(
  position: (at: Instant) => number,
  bar: Pick<AllocationBar, 'startsAt' | 'endsAt' | 'pieces'>,
): { readonly left: number } | null {
  const place = hourPlace(position, bar);
  const marked = bar.pieces.find((p) => p.needsAttention === true);
  if (!place || !marked) return null;
  const at = position({ date: marked.date, minute: marked.startMinute });
  return { left: Math.min(1, Math.max(0, (at - place.start) / place.span)) };
}

/**
 * Days in a range the person is there to work: not non-working (weekends, public holidays, days
 * off, days outside employment with nothing booked), not past the employment end with work still
 * booked (`needs-attention`), and not away on leave.
 */
export const workingDaysIn = (days: ReadonlyArray<DayCell>, from: string, to: string) =>
  days.filter(
    (d) =>
      d.date >= from &&
      d.date <= to &&
      d.state !== 'non-working' &&
      d.state !== 'needs-attention' &&
      !d.away,
  );

/**
 * What «New allocation» opens with for days selected in a person's row (BRIEF «Create from the day
 * view», AC-13): the start at the first selected working day's window start (else the row's
 * working-day start), the estimate the selected days' capacity — not their window, which is an
 * hour longer (working-day-lunch open question 4). Each is null when the read has none (an
 * incomplete record).
 */
export function selectionTerms(
  row: WorkingRow,
  from: string,
  to: string,
): { readonly startsAtMinute: number | null; readonly estimateMinutes: number | null } {
  const working = workingDaysIn(row.days, from, to);
  const minutes = working.reduce((sum, d) => sum + (d.capacityMinutes ?? 0), 0);
  const window = working.map(workingHoursOf).find((hours) => hours !== null);
  return {
    startsAtMinute: window?.start ?? row.workingDayStartMinute,
    estimateMinutes: minutes > 0 ? minutes : null,
  };
}

// ---------- by people (AC-01) ----------

/** A team's total on one day: «12/24», and how many people are overbooked. */
export type DayGroupTotal = {
  readonly figure: string;
  readonly over: number;
  readonly title: string;
};

/** What grouping by team reads of a day-view row: the person and their days. */
type DayTeamRow = Pick<DayViewPersonRow, 'employee' | 'days'>;

export type DayTeamGroup<R extends DayTeamRow = DayViewPersonRow> = {
  readonly name: string;
  readonly rows: ReadonlyArray<R>;
  readonly totals: ReadonlyArray<DayGroupTotal>;
};

/** Rows by team, teams by name, «No team» last, as the weekly board groups them. */
export function groupDaysByTeam<R extends DayTeamRow>(data: {
  readonly days: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<R>;
}): ReadonlyArray<DayTeamGroup<R>> {
  const byTeam = new Map<string, R[]>();
  for (const row of data.rows) {
    const name = row.employee.team?.name ?? NO_TEAM;
    byTeam.set(name, [...(byTeam.get(name) ?? []), row]);
  }
  return [...byTeam.entries()]
    .sort(([a], [b]) =>
      a === NO_TEAM ? 1 : b === NO_TEAM ? -1 : a.localeCompare(b, 'en', { sensitivity: 'base' }),
    )
    .map(([name, rows]) => ({
      name,
      rows: [...rows].sort((a, b) => a.employee.fullName.localeCompare(b.employee.fullName, 'en')),
      totals: data.days.map((date, i) => {
        let allocated = 0;
        let capacity = 0;
        let over = 0;
        let unknown = 0;
        for (const row of rows) {
          const cell = row.days[i];
          if (!cell) continue;
          allocated += cell.allocatedMinutes;
          if (cell.capacityMinutes === null) unknown++;
          else capacity += cell.capacityMinutes;
          if (cell.state === 'overbooked') over++;
        }
        return {
          figure: `${halfHours(allocated)}/${halfHours(capacity)}`,
          over,
          title: `${name}, ${dayName(date)}: ${halfHours(allocated)}h booked of ${halfHours(capacity)}h${
            unknown ? ` (${unknown} with unknown capacity)` : ''
          }`,
        };
      }),
    }));
}

// ---------- by project (AC-01b; schedule-effort-allocations T19) ----------

/**
 * A project group's figure per day on the week view (AC-01b): the hours laid out on it that day
 * (its bars' pieces), or for leave how many people are away under it; empty when none.
 */
export function projectDayTotals(
  group: ProjectGroup<DayViewPersonRow>,
  days: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return days.map((date, i) => {
    if (group.leave) {
      const away = group.rows.filter(
        (r) =>
          (r.row.days[i]?.away ?? false) &&
          r.leave.some((l) => l.startsOn <= date && date <= l.endsOn),
      ).length;
      return away > 0 ? `${away} away` : '';
    }
    const minutes = group.rows.reduce(
      (sum, r) =>
        sum +
        r.bars.reduce(
          (s, bar) =>
            s +
            bar.pieces
              .filter((p) => p.date === date)
              .reduce((m, p) => m + p.endMinute - p.startMinute, 0),
          0,
        ),
      0,
    );
    return minutes > 0 ? halfHours(minutes) : '';
  });
}
