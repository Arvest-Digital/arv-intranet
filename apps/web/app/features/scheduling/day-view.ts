import type { ProjectType } from '@arv/contracts/projects';
import type {
  AllocationBar,
  AllocationSegment,
  BoardAllocation,
  DayCell,
  DayView,
  DayViewPersonRow,
  DayViewRow,
} from '@arv/contracts/scheduling';
import { intervalMinutes } from './allocation';
import {
  allocationName,
  type CellKind,
  dayMonth,
  isoWeek,
  NO_TEAM,
  STATE_LABEL,
  type StateKind,
  TYPE_ORDER,
  weekdayIndex,
  weekdayShort,
} from './board';
import type { Instant, Span, TimeScale } from './gesture';

// The day view (schedule-daily-view AC-01, AC-01b, AC-05): the server sends one cell per
// resource-day, the same week figures as the board and the allocations; this module only shapes
// them for display. Figures are exact minutes and are rounded here, to the half hour.

/** The rows and days a day grid draws: a `DayView`, or the own `MyDayView` with its one row. */
export type DayGridData = Pick<DayView, 'from' | 'to' | 'days' | 'rows'>;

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
  /** «+8h over», «Capacity unknown», «Past end date». */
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
 * One day's display. Leave fills the day's capacity (it counts as the day's share of the contract
 * hours), so the work on a leave day is what lies above that capacity. Leave on an incomplete
 * record has no size, so there all allocated minutes are work.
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
    note = `+${halfHours(cell.allocatedMinutes - cell.capacityMinutes)}h over`;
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

/** A working day for an allocation's hours: capacity above zero (unknown: Monday to Friday). */
const isWorkingDay = (cell: DayCell | undefined, date: string) =>
  cell
    ? cell.capacityMinutes === null
      ? weekdayIndex(date) < 5
      : cell.capacityMinutes > 0
    : false;

const covers = (segment: AllocationSegment, date: string) =>
  segment.startsOn <= date && date <= segment.endsOn;

/**
 * One work allocation's minutes on each day of the window (AC-01b): its daily interval's length on
 * every working day a segment covers (schedule-daily-view ADR-0002). Leave has none.
 */
export function minutesPerDay(
  allocation: BoardAllocation,
  row: Pick<DayViewRow, 'days'>,
  days: ReadonlyArray<string>,
): ReadonlyArray<number> {
  if (allocation.away) return days.map(() => 0);
  const cellOf = new Map(row.days.map((c) => [c.date, c]));
  const working = (date: string) => isWorkingDay(cellOf.get(date), date);
  return days.map((date) => {
    if (!working(date)) return 0;
    const segment = allocation.segments.find((s) => covers(s, date));
    return segment ? (intervalMinutes(segment) ?? 0) : 0;
  });
}

// ---------- hours in day cells (schedule-effort-allocations T17; D-13, AC-09, AC-10, AC-13) ----------

/** What placing time in a person's day cells reads of their row. */
export type WorkingRow = Pick<DayViewPersonRow, 'workingDayStartMinute' | 'days'>;

/** A day's working hours, or null when it has none to draw (non-working, unknown, no start). */
const workingHoursOf = (start: number | null, capacity: number | null | undefined) =>
  start !== null && capacity != null && capacity > 0 ? { start, length: capacity } : null;

/**
 * Where an instant lies on a person's day columns, in days from the window's first day (0 = its
 * left edge, `days.length` = its right edge), clipped to the window. A day cell is the person's
 * working hours that day — from the working-day start for the day's capacity — so 14:00 on an
 * 09:00–17:00 day lies 5/8 into its cell. A day without working hours (weekend, holiday, an
 * incomplete record) spreads the whole day over its cell.
 */
export function dayPosition(days: ReadonlyArray<string>, row: WorkingRow): (at: Instant) => number {
  const index = new Map(days.map((date, i) => [date, i]));
  const capacity = new Map(row.days.map((cell) => [cell.date, cell.capacityMinutes]));
  const first = days[0] ?? '';
  const last = days[days.length - 1] ?? '';
  return (at) => {
    if (at.date < first) return 0;
    if (at.date > last) return days.length;
    const i = index.get(at.date) ?? 0;
    const hours = workingHoursOf(row.workingDayStartMinute, capacity.get(at.date));
    const share = hours ? (at.minute - hours.start) / hours.length : at.minute / 1440;
    return i + Math.min(1, Math.max(0, share));
  };
}

/**
 * The gesture layer's time scale on one person's day columns (ADR-0003, T17): the hour step
 * (`day`), and a pointer read against that person's working hours in each cell — the inverse of
 * `dayPosition`. `columns` measures the first day column at call time (it follows scroll).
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
  const capacity = new Map(row.days.map((cell) => [cell.date, cell.capacityMinutes]));
  const first = days[0] ?? '';
  return {
    scale: 'day',
    from: first,
    weeks,
    at: (clientX) => {
      const c = columns();
      if (!c || c.width <= 0 || days.length === 0) return null;
      const offset = Math.min(days.length * c.width - 1, Math.max(0, clientX - c.left));
      const i = Math.floor(offset / c.width);
      const share = (offset - i * c.width) / c.width;
      const date = days[i] ?? first;
      const hours = workingHoursOf(row.workingDayStartMinute, capacity.get(date));
      const minute = hours ? hours.start + share * hours.length : share * 1440;
      return { date, minute: Math.min(1439, Math.round(minute)) };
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
 * view», AC-13): the start at the first day's working-day start, the estimate the working hours of
 * the selected days (their capacity). Each is null when the read has none (an incomplete record).
 */
export function selectionTerms(
  row: WorkingRow,
  from: string,
  to: string,
): { readonly startsAtMinute: number | null; readonly estimateMinutes: number | null } {
  const minutes = workingDaysIn(row.days, from, to).reduce(
    (sum, d) => sum + (d.capacityMinutes ?? 0),
    0,
  );
  return {
    startsAtMinute: row.workingDayStartMinute,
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
type DayTeamRow = Pick<DayViewRow, 'employee' | 'days'>;

export type DayTeamGroup<R extends DayTeamRow = DayViewRow> = {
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

// ---------- by project (AC-01b) ----------

/** One resource-day in a project group: hours on the project beside the whole-day figure. */
export type DayProjectCell = {
  /** Hours on this project («4»), or null when none that day. */
  readonly hours: string | null;
  /** For leave groups: the resource is away that day under this group. */
  readonly away: boolean;
  readonly day: DayCellView;
};

export type DayProjectRow = {
  readonly row: DayViewRow;
  readonly cells: ReadonlyArray<DayProjectCell>;
};

export type DayProjectGroup = {
  /** A project id, or «away» for the one group of leave the viewer may not name (AC-05). */
  readonly key: string;
  readonly name: string;
  readonly type: ProjectType | null;
  readonly leave: boolean;
  readonly rows: ReadonlyArray<DayProjectRow>;
  /** Hours per day (leave excluded: leave groups count the people away). */
  readonly totals: ReadonlyArray<string>;
};

const AWAY_KEY = 'away';

const isLeaveDay = (allocation: BoardAllocation, date: string) =>
  allocation.segments.some((s) => s.startsAtMinute === null && covers(s, date));

/**
 * The same day-view response regrouped by project (AC-01b): work projects by type then name, leave
 * after them. Rows arrive redacted, so leave the viewer may not name (`project: null`) all falls
 * into one «Away» group with no leave type (AC-05). A view of the data, not another query.
 */
export function groupDaysByProject(data: DayGridData): ReadonlyArray<DayProjectGroup> {
  type Acc = {
    key: string;
    name: string;
    type: ProjectType | null;
    leave: boolean;
    byRow: Map<DayViewRow, BoardAllocation[]>;
  };
  const groups = new Map<string, Acc>();
  for (const row of data.rows) {
    for (const allocation of row.allocations) {
      const key = allocation.project?.id ?? AWAY_KEY;
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          name: allocationName(allocation),
          type: allocation.project?.type ?? null,
          leave: allocation.away,
          byRow: new Map(),
        };
        groups.set(key, group);
      }
      group.byRow.set(row, [...(group.byRow.get(row) ?? []), allocation]);
    }
  }

  const rank = (g: Acc) => (g.type === null ? TYPE_ORDER.length : TYPE_ORDER.indexOf(g.type));
  return [...groups.values()]
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en'))
    .map((group) => {
      const perRow = [...group.byRow.entries()]
        .sort(([a], [b]) => a.employee.fullName.localeCompare(b.employee.fullName, 'en'))
        .map(([row, allocations]) => {
          const minutes = data.days.map(() => 0);
          for (const allocation of allocations) {
            minutesPerDay(allocation, row, data.days).forEach((m, i) => {
              minutes[i] = (minutes[i] ?? 0) + m;
            });
          }
          const cells = data.days.map((date, i): DayProjectCell => {
            const cell = row.days[i];
            const day = dayCellView(cell ?? emptyDay(date));
            const m = minutes[i] ?? 0;
            return {
              hours: !group.leave && m > 0 ? halfHours(m) : null,
              away:
                group.leave &&
                (cell?.away ?? false) &&
                allocations.some((a) => isLeaveDay(a, date)),
              day,
            };
          });
          return { row, cells, minutes };
        });
      const totals = data.days.map((_, i) => {
        if (group.leave) {
          const away = perRow.filter((r) => r.cells[i]?.away).length;
          return away > 0 ? `${away} away` : '';
        }
        const sum = perRow.reduce((s, r) => s + (r.minutes[i] ?? 0), 0);
        return sum > 0 ? halfHours(sum) : '';
      });
      return {
        key: group.key,
        name: group.name,
        type: group.type,
        leave: group.leave,
        rows: perRow.map(({ row, cells }) => ({ row, cells })),
        totals,
      };
    });
}

const emptyDay = (date: string): DayCell => ({
  date,
  state: 'non-working',
  allocatedMinutes: 0,
  capacityMinutes: 0,
  away: false,
  timeOverlap: false,
});
