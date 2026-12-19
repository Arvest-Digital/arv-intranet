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
  percentOf,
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
  /** Booked share of capacity in whole percent, above 100 when over; null without capacity. */
  readonly percent: number | null;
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
    percent: percentOf(cell.allocatedMinutes, cell.capacityMinutes),
    timeOverlap: cell.timeOverlap,
    description: parts.filter(Boolean).join(' · '),
  };
}

// ---------- hours in day cells (schedule-effort-allocations T17; D-13, AC-09, AC-10, AC-13) ----------

/** What creating from a person's day cells reads of their row (AC-13). */
export type WorkingRow = Pick<DayViewPersonRow, 'workingDayStartMinute' | 'days'>;

/**
 * A day's working window as the api sends it (`DayCell.workingHours`, working-day-lunch ADR-0001
 * D1: start + capacity + the reserve hour), or null when it has none.
 */
const workingHoursOf = (cell: DayCell | undefined) => {
  const hours = cell?.workingHours;
  return hours && hours.endMinute > hours.startMinute
    ? { start: hours.startMinute, length: hours.endMinute - hours.startMinute }
    : null;
};

/**
 * One day scale for a whole day grid (planner-tracker D-07): every day column is 00:00–24:00, the
 * same for every row. The grid's working window (`windowStart`–`windowEnd`) takes `WINDOW_SHARE`
 * of a column; the hours before and after it share the rest in proportion to their length, so
 * evenings and nights stay visible and reachable. No row or gesture widens it.
 */
export type DayScale = { readonly windowStart: number; readonly windowEnd: number };

/** The share of a day column the working window takes (planner-tracker D-07, stage 3 ruling). */
export const WINDOW_SHARE = 0.6;

/** The window when no row has one: 09:00–18:00. */
export const USUAL_DAY_SCALE: DayScale = { windowStart: 9 * 60, windowEnd: 18 * 60 };

/**
 * The grid's day scale (planner-tracker D-07): its window runs from the earliest working-day start
 * to the latest window end among the rows' days (`DayCell.workingHours`), 09:00–18:00 when none
 * has one.
 */
export function gridDayScale(
  rows: ReadonlyArray<{ readonly days: ReadonlyArray<DayCell> }>,
): DayScale {
  let windowStart = Number.POSITIVE_INFINITY;
  let windowEnd = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    for (const cell of row.days) {
      const hours = cell.workingHours;
      if (!hours || hours.endMinute <= hours.startMinute) continue;
      windowStart = Math.min(windowStart, hours.startMinute);
      windowEnd = Math.max(windowEnd, hours.endMinute);
    }
  }
  return windowStart < windowEnd ? { windowStart, windowEnd } : USUAL_DAY_SCALE;
}

/** How far into its day column `minute` (0–1440) lies on `scale`, 0–1. */
export function dayShareOf(scale: DayScale, minute: number): number {
  const { windowStart: ws, windowEnd: we } = scale;
  const outside = 1440 - (we - ws);
  // A window of the whole day: plain clock time.
  if (outside <= 0) return minute / 1440;
  const perOutside = (1 - WINDOW_SHARE) / outside;
  const perWindow = WINDOW_SHARE / (we - ws);
  const m = Math.min(1440, Math.max(0, minute));
  if (m <= ws) return m * perOutside;
  if (m <= we) return ws * perOutside + (m - ws) * perWindow;
  return ws * perOutside + WINDOW_SHARE + (m - we) * perOutside;
}

/** The minute at `share` (0–1) into a day column on `scale`: the inverse of `dayShareOf`. */
export function minuteAtShare(scale: DayScale, share: number): number {
  const { windowStart: ws, windowEnd: we } = scale;
  const outside = 1440 - (we - ws);
  const x = Math.min(1, Math.max(0, share));
  if (outside <= 0) return x * 1440;
  const perOutside = (1 - WINDOW_SHARE) / outside;
  const perWindow = WINDOW_SHARE / (we - ws);
  const before = ws * perOutside;
  if (x <= before) return x / perOutside;
  if (x <= before + WINDOW_SHARE) return ws + (x - before) / perWindow;
  return we + (x - before - WINDOW_SHARE) / perOutside;
}

/**
 * The shading of the hours outside the window in a day column, as a CSS background (planner-tracker
 * D-07: the scale shows where the working window lies).
 */
export function offHoursBackground(scale: DayScale): string {
  const a = `${(dayShareOf(scale, scale.windowStart) * 100).toFixed(2)}%`;
  const b = `${(dayShareOf(scale, scale.windowEnd) * 100).toFixed(2)}%`;
  const shade = 'color-mix(in oklab, var(--muted) 70%, transparent)';
  return `linear-gradient(to right, ${shade} ${a}, transparent ${a}, transparent ${b}, ${shade} ${b})`;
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
 * Where an instant lies on the day columns, in days from the window's first day (0 = its left
 * edge, `days.length` = its right edge), clipped to the window. Every day is 00:00–24:00 on the
 * grid's one scale (planner-tracker D-07), so 12:00 lies at the same place in every row.
 */
export function dayPosition(days: ReadonlyArray<string>, scale: DayScale): (at: Instant) => number {
  const index = new Map(days.map((date, i) => [date, i]));
  const first = days[0] ?? '';
  const last = days[days.length - 1] ?? '';
  return (at) => {
    if (at.date < first) return 0;
    if (at.date > last) return days.length;
    const i = index.get(at.date) ?? 0;
    return i + dayShareOf(scale, at.minute);
  };
}

/**
 * The gesture layer's time scale on the day columns (ADR-0003, T17): the hour step (`day`), and a
 * pointer read on the grid's one day scale (planner-tracker D-07), the inverse of `dayPosition`.
 * Every hour of every day is reachable, for every bar. `columns` measures the first day column at
 * call time (it follows scroll).
 */
export function clockDayScale({
  days,
  weeks,
  scale,
  columns,
}: {
  readonly days: ReadonlyArray<string>;
  readonly weeks: number;
  readonly scale: DayScale;
  readonly columns: () => { readonly left: number; readonly width: number } | null;
}): TimeScale {
  const position = dayPosition(days, scale);
  const first = days[0] ?? '';
  return {
    scale: 'day',
    from: first,
    weeks,
    at: (clientX) => {
      const c = columns();
      if (!c || c.width <= 0 || days.length === 0) return null;
      const { date, share } = dayColumnAt(days, c, clientX);
      return { date, minute: Math.min(1439, Math.round(minuteAtShare(scale, share))) };
    },
    extent: (span: Span) => {
      const c = columns();
      if (!c || c.width <= 0 || days.length === 0) return null;
      return {
        left: c.left + position(span.startsAt) * c.width,
        right: c.left + position(span.endsAt) * c.width,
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
 * A project group's booked minutes over the days shown (owner, 2026-12-19, after the first
 * design): its bars' pieces on those days. Null for leave, which is not work hours.
 */
export function projectDaysMinutes(
  group: Pick<ProjectGroup<DayViewPersonRow>, 'leave' | 'rows'>,
  days: ReadonlyArray<string>,
): number | null {
  if (group.leave) return null;
  const shown = new Set(days);
  return group.rows.reduce(
    (sum, r) =>
      sum +
      r.bars.reduce(
        (s, bar) =>
          s +
          bar.pieces
            .filter((p) => shown.has(p.date))
            .reduce((m, p) => m + p.endMinute - p.startMinute, 0),
        0,
      ),
    0,
  );
}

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
