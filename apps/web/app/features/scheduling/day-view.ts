import type { ProjectType } from '@arv/contracts/projects';
import type {
  AllocationSegment,
  BoardAllocation,
  DayCell,
  DayView,
  DayViewRow,
} from '@arv/contracts/scheduling';
import {
  addDays,
  allocationName,
  type CellKind,
  dayMonth,
  isoWeek,
  mondayOf,
  NO_TEAM,
  STATE_LABEL,
  type StateKind,
  TYPE_ORDER,
} from './board';

// The day view (schedule-daily-view AC-01, AC-01b, AC-05): the server sends one cell per
// resource-day, the same week figures as the board and the allocations; this module only shapes
// them for display. Figures are exact minutes and are rounded here, to the half hour.

/** The rows and days a day grid draws: a `DayView`, or the own `MyDayView` with its one row. */
export type DayGridData = Pick<DayView, 'from' | 'to' | 'days' | 'rows'>;

// ---------- dates ----------

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** 0 = Monday … 6 = Sunday. */
export const weekdayIndex = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;

/** «Mon». */
export const weekdayShort = (iso: string) => WEEKDAYS[weekdayIndex(iso)] ?? '';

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
  ];
  return {
    kind,
    label,
    figure,
    note,
    away: cell.away,
    fill,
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
 * One work allocation's minutes on each day of the window (AC-01b): a day rate on every working
 * day it covers; a week rate as that week's minutes (`minutesPerWeek`, the server's figure) spread
 * over the working days its week segments cover, which is the rate's daily share. Leave has none.
 */
export function minutesPerDay(
  allocation: BoardAllocation,
  row: Pick<DayViewRow, 'days'>,
  days: ReadonlyArray<string>,
): ReadonlyArray<number> {
  if (allocation.away) return days.map(() => 0);
  const cellOf = new Map(row.days.map((c) => [c.date, c]));
  const working = (date: string) => isWorkingDay(cellOf.get(date), date);
  const dayRate = (date: string) =>
    allocation.segments.find((s) => s.ratePeriod === 'day' && covers(s, date) && working(date))
      ?.rateMinutes ?? 0;
  const weekShare = new Map<string, number>();
  for (const date of days) {
    const monday = mondayOf(date);
    if (weekShare.has(monday)) continue;
    const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    const weekMinutes = allocation.minutesPerWeek.find((w) => w.weekStart === monday)?.minutes ?? 0;
    const byDay = week.reduce((sum, d) => sum + dayRate(d), 0);
    const weekDays = week.filter(
      (d) => working(d) && allocation.segments.some((s) => s.ratePeriod === 'week' && covers(s, d)),
    ).length;
    weekShare.set(monday, weekDays > 0 ? Math.max(0, weekMinutes - byDay) / weekDays : 0);
  }
  return days.map((date) => {
    const inWeekRate =
      working(date) && allocation.segments.some((s) => s.ratePeriod === 'week' && covers(s, date));
    return dayRate(date) + (inWeekRate ? (weekShare.get(mondayOf(date)) ?? 0) : 0);
  });
}

// ---------- bars ----------

/** An allocation drawn as one bar across the days it covers, clipped to the window (AC-01). */
export type DayBarModel = {
  readonly allocation: BoardAllocation;
  readonly from: string;
  readonly to: string;
  /** Index of `from` in the window's days, and the number of days the bar spans. */
  readonly start: number;
  readonly span: number;
  /** The project, the leave type, or «Away» when the viewer may not see it (AC-05). */
  readonly name: string;
  /** «4h/day», «20h/wk» (several rates in the window joined), or null for leave. */
  readonly rate: string | null;
  readonly leave: boolean;
};

const rateLabel = (segment: AllocationSegment) =>
  segment.ratePeriod === 'full-day' || segment.rateMinutes === null
    ? null
    : `${halfHours(segment.rateMinutes)}h/${segment.ratePeriod === 'day' ? 'day' : 'wk'}`;

/** The bars of a row, earliest first; allocations with no day in the window are left out. */
export function barsOf(
  row: Pick<DayViewRow, 'allocations'>,
  data: Pick<DayGridData, 'from' | 'to' | 'days'>,
): ReadonlyArray<DayBarModel> {
  const bars: DayBarModel[] = [];
  for (const allocation of row.allocations) {
    const inWindow = allocation.segments.filter(
      (s) => s.startsOn <= data.to && s.endsOn >= data.from,
    );
    if (inWindow.length === 0) continue;
    const first = inWindow.reduce((m, s) => (s.startsOn < m ? s.startsOn : m), data.to);
    const last = inWindow.reduce((m, s) => (s.endsOn > m ? s.endsOn : m), data.from);
    const from = first < data.from ? data.from : first;
    const to = last > data.to ? data.to : last;
    const start = data.days.indexOf(from);
    const end = data.days.indexOf(to);
    if (start < 0 || end < start) continue;
    const rates = [...new Set(inWindow.map(rateLabel).filter((r): r is string => r !== null))];
    bars.push({
      allocation,
      from,
      to,
      start,
      span: end - start + 1,
      name: allocationName(allocation),
      rate: allocation.away || rates.length === 0 ? null : rates.join(' → '),
      leave: allocation.away,
    });
  }
  return bars.sort((a, b) => a.start - b.start || b.span - a.span);
}

/** Bars stacked into lanes: a bar takes the first lane free on all its days (overlaps stack). */
export function lanesOf(
  bars: ReadonlyArray<DayBarModel>,
): ReadonlyArray<ReadonlyArray<DayBarModel>> {
  const lanes: DayBarModel[][] = [];
  for (const bar of bars) {
    const lane = lanes.find((l) => {
      const lastBar = l[l.length - 1];
      return lastBar !== undefined && lastBar.start + lastBar.span <= bar.start;
    });
    if (lane) lane.push(bar);
    else lanes.push([bar]);
  }
  return lanes;
}

/** A lane as table pieces: a bar spanning its days, or one empty day. */
export type LanePiece =
  | { readonly kind: 'bar'; readonly bar: DayBarModel }
  | { readonly kind: 'gap'; readonly index: number };

export function lanePieces(
  lane: ReadonlyArray<DayBarModel>,
  dayCount: number,
): ReadonlyArray<LanePiece> {
  const pieces: LanePiece[] = [];
  let i = 0;
  for (const bar of lane) {
    for (; i < bar.start; i++) pieces.push({ kind: 'gap', index: i });
    pieces.push({ kind: 'bar', bar });
    i = bar.start + bar.span;
  }
  for (; i < dayCount; i++) pieces.push({ kind: 'gap', index: i });
  return pieces;
}

// ---------- by people (AC-01) ----------

/** A team's total on one day: «12/24», and how many people are overbooked. */
export type DayGroupTotal = {
  readonly figure: string;
  readonly over: number;
  readonly title: string;
};

export type DayTeamGroup = {
  readonly name: string;
  readonly rows: ReadonlyArray<DayViewRow>;
  readonly totals: ReadonlyArray<DayGroupTotal>;
};

/** Rows by team, teams by name, «No team» last, as the weekly board groups them. */
export function groupDaysByTeam(data: DayGridData): ReadonlyArray<DayTeamGroup> {
  const byTeam = new Map<string, DayViewRow[]>();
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
  allocation.segments.some((s) => s.ratePeriod === 'full-day' && covers(s, date));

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
